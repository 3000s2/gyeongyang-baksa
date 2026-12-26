// Supabase ↔ 로컬 파일 작업 (Electron에 의존하지 않으므로 tests에서 PGlite로 검사합니다)
// 1) backupToSqlite : 클라우드 DB 전체를 로컬 SQLite 파일 하나로 복사 (자동 백업 + 오프라인 보기용)
// 2) importFromSqlite: 예전 버전의 로컬 DB 파일(또는 백업 파일)을 클라우드 DB로 올리기 (처음 이전할 때 / 복원할 때)
const fs = require('fs');
const path = require('path');

// 외래 키 순서대로 (부모 테이블 먼저)
const TABLES = ['company_info', 'settings', 'id_counters', 'material_db', 'materials', 'customers', 'catalog',
  'purchase_orders', 'po_items', 'payment_log', 'expenses', 'expense_items', 'expense_drafts', 'stock_moves', 'audit_log'];
// id가 자동 번호(identity)인 테이블
const IDENTITY_TABLES = ['material_db', 'materials', 'customers', 'catalog', 'purchase_orders', 'po_items',
  'payment_log', 'expenses', 'expense_items', 'expense_drafts', 'stock_moves'];
// 주요 데이터 테이블 (이 테이블들이 모두 비어 있어야 가져오기를 허용합니다)
const DATA_TABLES = ['customers', 'catalog', 'materials', 'purchase_orders', 'expenses'];

const sqliteType = t => /int/.test(t) ? 'INTEGER' : /double|real|numeric|float/.test(t) ? 'REAL' : 'TEXT';

async function tableColumns(db, table) {
  return db.query("SELECT column_name AS name, data_type AS type FROM information_schema.columns WHERE table_schema='public' AND table_name=? ORDER BY ordinal_position", [table]);
}

// 클라우드 DB 전체를 SQLite 파일로 저장합니다. 임시 파일에 먼저 쓰고 마지막에 바꿔치기해서, 도중에 실패해도 이전 백업은 남습니다.
async function backupToSqlite(db, file) {
  const Database = require('better-sqlite3');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = file + '.tmp';
  try { fs.unlinkSync(tmp); } catch (_) { }
  const out = new Database(tmp);
  const counts = {};
  try {
    out.pragma('journal_mode = DELETE');
    for (const t of TABLES) {
      const cols = await tableColumns(db, t);
      if (!cols.length) continue;
      const defs = cols.map(c => `"${c.name}" ${c.name === 'id' && sqliteType(c.type) === 'INTEGER' ? 'INTEGER PRIMARY KEY' : sqliteType(c.type)}`);
      out.exec(`CREATE TABLE "${t}" (${defs.join(', ')})`);
      const rows = await db.query(`SELECT * FROM ${t}`);
      const ins = out.prepare(`INSERT INTO "${t}" (${cols.map(c => `"${c.name}"`).join(',')}) VALUES (${cols.map(() => '?').join(',')})`);
      out.transaction(() => {
        for (const r of rows) ins.run(...cols.map(c => {
          const v = r[c.name];
          return v == null ? null : typeof v === 'object' ? JSON.stringify(v) : typeof v === 'boolean' ? (v ? 1 : 0) : v;
        }));
      })();
      counts[t] = rows.length;
    }
    out.exec('CREATE TABLE "_backup_meta" (key TEXT PRIMARY KEY, value TEXT)');
    out.prepare('INSERT INTO "_backup_meta" VALUES (?,?)').run('created_at', new Date().toISOString());
    out.close();
  } catch (e) {
    try { out.close(); } catch (_) { }
    try { fs.unlinkSync(tmp); } catch (_) { }
    throw e;
  }
  fs.renameSync(tmp, file);
  return counts;
}

// 하루에 한 번, 날짜가 붙은 사본을 history 폴더에 남기고 오래된 것은 지웁니다. (기본 14개 보관)
function keepDailyCopy(file, keep = 14, today = new Date()) {
  const dir = path.join(path.dirname(file), 'history');
  fs.mkdirSync(dir, { recursive: true });
  const p = n => String(n).padStart(2, '0');
  const name = `backup-${today.getFullYear()}-${p(today.getMonth() + 1)}-${p(today.getDate())}.sqlite`;
  const dest = path.join(dir, name);
  if (!fs.existsSync(dest)) fs.copyFileSync(file, dest);
  const all = fs.readdirSync(dir).filter(f => /^backup-\d{4}-\d{2}-\d{2}\.sqlite$/.test(f)).sort().reverse();
  for (const f of all.slice(keep)) { try { fs.unlinkSync(path.join(dir, f)); } catch (_) { } }
  return dest;
}

// 백업할 영수증 사진 경로 목록 (Storage 경로)
async function receiptPaths(db) {
  const set = new Set();
  for (const r of await db.query("SELECT receipt_path FROM expenses WHERE receipt_path IS NOT NULL AND receipt_path<>''")) {
    String(r.receipt_path).split('|').filter(Boolean).forEach(p => set.add(p));
  }
  for (const r of await db.query("SELECT file_rel FROM expense_drafts WHERE status='pending'")) if (r.file_rel) set.add(r.file_rel);
  return [...set];
}

// 클라우드의 주요 데이터 테이블이 모두 비어 있는지
async function isCloudEmpty(db) {
  for (const t of DATA_TABLES) if (Number((await db.one(`SELECT COUNT(*) AS c FROM ${t}`)).c) > 0) return false;
  return true;
}

// 예전 로컬 DB(또는 백업 파일)를 클라우드로 올립니다.
// opts.uploadReceipt(localFilePath) → Storage 경로 (영수증 사진 올리기, 없으면 사진은 건너뜀)
// opts.oldBaseDir: 예전 DB가 있던 폴더 (영수증 상대 경로의 기준)
// opts.backupReceiptsDir: 백업 파일에서 복원할 때, 백업 폴더의 receipts 폴더
async function importFromSqlite(db, oldFile, opts = {}) {
  const Database = require('better-sqlite3');
  const old = new Database(oldFile, { readonly: true, fileMustExist: true });
  const result = { tables: {}, receipts: { uploaded: 0, missing: 0 } };
  try {
    const oldTables = new Set(old.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map(r => r.name));
    if (!oldTables.has('purchase_orders') || !oldTables.has('customers')) throw new Error('경영박사 DB 파일이 아닙니다.');
    if (!(await isCloudEmpty(db))) throw new Error('Supabase에 이미 데이터가 있습니다. 가져오기는 비어 있는 DB에만 할 수 있습니다.');

    // 1) 영수증 사진을 먼저 올리고, 예전 경로 → 새 Storage 경로 표를 만듭니다.
    const pathMap = new Map();
    const findLocal = (p) => {
      const cands = [];
      if (path.isAbsolute(p)) cands.push(p);
      if (opts.backupReceiptsDir) cands.push(path.join(opts.backupReceiptsDir, p));
      if (opts.oldBaseDir) cands.push(path.join(opts.oldBaseDir, p));
      return cands.find(c => { try { return fs.statSync(c).isFile(); } catch (_) { return false; } });
    };
    if (oldTables.has('expenses') && opts.uploadReceipt) {
      for (const r of old.prepare("SELECT receipt_path FROM expenses WHERE receipt_path IS NOT NULL AND receipt_path<>''").all()) {
        for (const p of String(r.receipt_path).split('|').filter(Boolean)) {
          if (pathMap.has(p)) continue;
          const local = findLocal(p);
          if (!local) { pathMap.set(p, ''); result.receipts.missing++; continue; }
          pathMap.set(p, await opts.uploadReceipt(local));
          result.receipts.uploaded++;
        }
      }
    }

    // 2) 표 단위로 복사합니다. (한 트랜잭션: 중간에 실패하면 아무것도 들어가지 않습니다)
    await db.tx(async (t) => {
      for (const table of TABLES) {
        if (!oldTables.has(table)) continue;
        if (table === 'expense_drafts' || table === 'audit_log') continue; // 확인 대기 영수증과 변경 기록은 옮기지 않습니다.
        const newCols = new Set((await tableColumns(t, table)).map(c => c.name));
        const oldCols = old.prepare(`PRAGMA table_info("${table}")`).all().map(c => c.name);
        const cols = oldCols.filter(c => newCols.has(c) && c !== 'created_at');
        if (!cols.length) continue;
        if (['company_info', 'settings', 'id_counters'].includes(table)) await t.run(`DELETE FROM ${table}`);
        const rows = old.prepare(`SELECT ${cols.map(c => `"${c}"`).join(',')} FROM "${table}"`).all();
        const sql = `INSERT INTO ${table} (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`;
        for (const r of rows) {
          if (table === 'expenses' && r.receipt_path) {
            r.receipt_path = String(r.receipt_path).split('|').filter(Boolean).map(p => pathMap.has(p) ? pathMap.get(p) : '').filter(Boolean).join('|');
          }
          await t.run(sql, cols.map(c => r[c]));
        }
        result.tables[table] = rows.length;
      }
      await t.query('SELECT backfill_customer_names() AS r'); // 예전 DB에 같은 이름이 있으면 A, B, C를 붙입니다.
      // 자동 번호를 가져온 데이터의 가장 큰 id 다음으로 맞춥니다.
      for (const table of IDENTITY_TABLES) {
        await t.query(`SELECT setval(pg_get_serial_sequence('${table}','id'), COALESCE((SELECT MAX(id) FROM ${table}),0)+1, false)`);
      }
    });
  } finally { old.close(); }
  return result;
}

module.exports = { TABLES, DATA_TABLES, backupToSqlite, keepDailyCopy, receiptPaths, isCloudEmpty, importFromSqlite };
