/**
 * 나만의 경영박사 v5.3 — Test Suite
 *
 * Usage:
 *   npm test
 *
 * Supabase(PostgreSQL) 대신 PGlite(브라우저/Node용 PostgreSQL)로 supabase/setup.sql을 실행해서 검사합니다.
 * 오프라인 보기용 SQLite 사본도 함께 검사합니다.
 */

const path = require('path');
const fs = require('fs');
const os = require('os');
const { PGlite } = require('@electric-sql/pglite');
const { wrapPglite, openSqliteReadonly, toPgParams } = require('../electron/db');
const svc = require('../electron/po-service');
const sync = require('../electron/sync');
const rai = require('../electron/receipt-ai');

const ROOT = path.join(__dirname, '..');
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
const SETUP = read('supabase/setup.sql');
const CORE_SQL = SETUP.split('-- ===== SUPABASE ONLY BELOW =====')[0];
const APP = read('src/app.js');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'gb-test-'));
process.on('exit', () => { try { fs.rmSync(TMP, { recursive: true, force: true }); } catch (e) { } });

// ============================================================
// TEST FRAMEWORK (minimal, no dependencies)
// ============================================================
let _passed = 0, _failed = 0;
const _errors = [];
function section(name) {
  console.log(`\n${'='.repeat(50)}\n  ${name}\n${'='.repeat(50)}`);
}
async function it(name, fn) {
  try { await fn(); _passed++; console.log(`  ✅ ${name}`); }
  catch (e) { _failed++; _errors.push({ test: name, error: e.message }); console.log(`  ❌ ${name}\n     → ${e.message}`); }
}
function assert(c, msg) { if (!c) throw new Error(msg || 'Assertion failed'); }
function assertEqual(a, b, msg) { if (a !== b) throw new Error(`${msg || 'Not equal'}: expected ${JSON.stringify(b)}, got ${JSON.stringify(a)}`); }
function assertClose(a, b, tol, msg) { if (Math.abs(a - b) > tol) throw new Error(`${msg || 'Not close'}: expected ~${b}, got ${a}`); }
async function assertRejects(p, re, msg) {
  let err = null;
  try { await p; } catch (e) { err = e; }
  assert(err, (msg || 'should fail') + ' (no error)');
  if (re) assert(re.test(err.message), `${msg || 'error'}: ${err.message}`);
}

// ============================================================
// DB: PGlite 하나를 만들고, 테스트 묶음마다 스키마를 새로 만듭니다.
// ============================================================
let pg, db;
async function freshDb() {
  if (!pg) { pg = new PGlite(); db = wrapPglite(pg); }
  await pg.exec('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await pg.exec(CORE_SQL);
  return db;
}
const count = async (t, where = '1=1', p = []) => Number((await db.one(`SELECT COUNT(*) AS c FROM ${t} WHERE ${where}`, p)).c);

(async () => {

  // ----------------------------------------------------------
  section('Supabase 설정 SQL (supabase/setup.sql)');
  await freshDb();
  await it('필요한 테이블이 모두 생성됨', async () => {
    const t = (await db.query("SELECT table_name FROM information_schema.tables WHERE table_schema='public'")).map(r => r.table_name);
    for (const n of sync.TABLES) assert(t.includes(n), 'missing ' + n);
  });
  await it('company_info 1행', async () => assertEqual(await count('company_info'), 1, 'rows'));
  await it('두 번 실행해도 오류 없음 (기존 데이터 유지)', async () => {
    await db.run("INSERT INTO catalog (name,price) VALUES ('x',1)");
    await pg.exec(CORE_SQL);
    assertEqual(await count('catalog'), 1, 'kept'); assertEqual(await count('company_info'), 1, 'still 1 row');
  });
  await it('외래 키 강제 (없는 고객으로 PO 거부)', async () => {
    await assertRejects(db.run("INSERT INTO purchase_orders (customer_id,order_date) VALUES (999,'2026-01-01')"), /foreign key/i);
  });
  await it('Supabase 전용 부분: app_desktop 계정, RLS, 영수증 버킷', () => {
    const sb = SETUP.split('-- ===== SUPABASE ONLY BELOW =====')[1];
    assert(/CREATE ROLE app_desktop/.test(sb) || /ROLE app_desktop/.test(sb), 'role');
    for (const t of sync.TABLES) assert(new RegExp(`${t}[^;]*ENABLE ROW LEVEL SECURITY|ENABLE ROW LEVEL SECURITY[^;]*${t}`).test(sb) || sb.includes(`'${t}'`), 'rls ' + t);
    assert(/'receipts'/.test(sb) && /public\s*[,)]?\s*.*false/i.test(sb.replace(/\n/g, ' ')), 'private bucket');
  });
  await it('앱이 설정 SQL의 기본 비밀번호를 거부', () => {
    const m = SETUP.match(/LOGIN PASSWORD '([^']+)'/);
    assert(m, 'placeholder'); assert(read('electron/cloud.js').includes(m[1]), 'cloud.js refuses ' + m[1]);
  });

  // ----------------------------------------------------------
  section('DB 어댑터 (electron/db.js)');
  await it("'?' → $1, $2 (문자열 안의 ?는 그대로)", () => {
    assertEqual(toPgParams("SELECT * FROM t WHERE a=? AND b='?' AND c=?"), "SELECT * FROM t WHERE a=$1 AND b='?' AND c=$2", 'converted');
  });
  await it('숫자 열(bigint/count)이 숫자로 돌아옴', async () => {
    const r = await db.one('SELECT COUNT(*) AS c, SUM(id) AS s FROM catalog');
    assertEqual(typeof r.c, 'number', 'count'); assertEqual(typeof r.s, 'number', 'sum bigint');
  });
  await it('트랜잭션 오류 시 전부 취소', async () => {
    const before = await count('customers');
    await assertRejects(db.tx(async t => {
      await t.run("INSERT INTO customers (cust_id,type,name) VALUES ('C-77','individual','A')");
      await t.run("INSERT INTO customers (cust_id,type,name) VALUES ('C-77','individual','B')");
    }), /duplicate|unique/i);
    assertEqual(await count('customers'), before, 'rolled back');
  });

  // ----------------------------------------------------------
  section('기본 데이터 (고객, 제품, 재고, 지출)');
  await freshDb();
  await it('고객 등록과 중복 cust_id 거부', async () => {
    await db.run("INSERT INTO customers (cust_id,type,name,phone,address) VALUES (?,?,?,?,?)", ['C-01', 'individual', '김민수', '416-555-1001', '120 Bloor St W']);
    await db.run("INSERT INTO customers (cust_id,type,name,discount_rate) VALUES ('I-01','business','KCC',10)");
    assertEqual((await db.one("SELECT discount_rate FROM customers WHERE cust_id='I-01'")).discount_rate, 10, 'discount');
    await assertRejects(db.run("INSERT INTO customers (cust_id,type,name) VALUES ('C-01','individual','dup')"), /duplicate|unique/i);
  });
  await it('빈 값 기본값, 특수 문자와 유니코드 보존', async () => {
    await db.run("INSERT INTO customers (cust_id,type,name,address) VALUES ('C-88','individual','한국어テスト',?)", ['🏠 123 "Main" St & <Suite>']);
    const c = await db.one("SELECT * FROM customers WHERE cust_id='C-88'");
    assertEqual(c.phone, '', 'empty default'); assertEqual(c.address, '🏠 123 "Main" St & <Suite>', 'preserved');
  });
  await it('GPS 좌표 (실수)', async () => {
    await db.run("UPDATE customers SET lat=43.6706, lng=-79.3929 WHERE cust_id='C-01'");
    const c = await db.one("SELECT lat,lng FROM customers WHERE cust_id='C-01'");
    assertClose(c.lat, 43.6706, 1e-4, 'lat'); assertClose(c.lng, -79.3929, 1e-4, 'lng');
  });
  await it('제품 가격 저장과 수정', async () => {
    await db.run("INSERT INTO catalog (name,price) VALUES ('불고기 정식',18.99)");
    await db.run("UPDATE catalog SET price=19.99 WHERE name='불고기 정식'");
    assertEqual((await db.one("SELECT price FROM catalog WHERE name='불고기 정식'")).price, 19.99, 'price');
  });
  await it('저재고 알림 조회', async () => {
    await db.run("INSERT INTO material_db (name) VALUES ('쌀')");
    await db.run("INSERT INTO materials (material_db_id,name,quantity,uom,alert_qty) VALUES (1,'쌀',5,'Kg',10)");
    assertEqual((await db.query('SELECT * FROM materials WHERE quantity<=alert_qty AND alert_qty>0')).length, 1, 'alert');
  });
  await it('Expense 삭제 시 품목 라인도 삭제', async () => {
    const eid = (await db.one("INSERT INTO expenses (name,amount,date) VALUES ('식자재',15,'2026-12-01') RETURNING id")).id;
    await db.run("INSERT INTO expense_items (expense_id,line_no,description,amount) VALUES (?,1,'A',10),(?,2,'B',5)", [eid, eid]);
    await db.run('DELETE FROM expenses WHERE id=?', [eid]);
    assertEqual(await count('expense_items'), 0, 'cascade');
  });
  await it('월별 집계는 SUBSTR로 (PostgreSQL에서 동작)', async () => {
    await db.run("INSERT INTO purchase_orders (customer_id,order_date,total,tax_hst) VALUES (1,'2026-01-08',113,13),(1,'2026-01-10',226,26),(1,'2026-02-01',50,0)");
    const m = await db.query("SELECT SUBSTR(order_date,6,2) AS m, SUM(total) AS t FROM purchase_orders GROUP BY SUBSTR(order_date,6,2) ORDER BY m");
    assertEqual(m.length, 2, 'months'); assertEqual(m[0].m, '01', 'jan'); assertEqual(m[0].t, 339, 'jan total');
  });

  // ----------------------------------------------------------
  section('PO 저장 트랜잭션 (electron/po-service.js)');
  await freshDb();
  await db.run("INSERT INTO customers (cust_id,type,name) VALUES ('C-01','individual','김민수')");
  await db.run("INSERT INTO catalog (name,price) VALUES ('불고기',18.99),('비빔밥',15.99)");
  const base = { customerId: 1, orderDate: '2026-12-12', discount: 10, discountType: '%', hstRate: 13, paymentMethod: 'CASH',
    items: [{ catId: 1, name: '불고기', qty: 2, price: 18.99 }, { catId: 2, name: '비빔밥', qty: 1, price: 15.99 }] };
  let poId;
  await it('금액을 main에서 다시 계산', async () => {
    poId = (await svc.savePO(db, base)).id;
    const po = await db.one('SELECT * FROM purchase_orders WHERE id=?', [poId]);
    assertClose(po.subtotal, 53.97, 0.001, 'subtotal'); assertClose(po.tax_hst, 6.31, 0.001, 'hst'); assertClose(po.total, 54.88, 0.001, 'total');
    assertEqual(await count('po_items', 'po_id=?', [poId]), 2, 'items'); assertEqual(po.payment_status, 'Unpaid', 'status');
  });
  await it('품목 저장 중 오류가 나면 PO 전체가 취소됨', async () => {
    const before = await count('purchase_orders');
    await assertRejects(svc.savePO(db, { ...base, items: [{ catId: 999, name: 'x', qty: 1, price: 1 }] }));
    assertEqual(await count('purchase_orders'), before, 'no partial PO');
  });
  await it('수정 실패 시 기존 품목이 그대로 남음', async () => {
    await assertRejects(svc.savePO(db, { ...base, id: poId, items: [{ catId: 999, name: 'x', qty: 1, price: 1 }] }));
    assertEqual(await count('po_items', 'po_id=?', [poId]), 2, 'items kept');
  });
  await it('결제 추가 → Partial → Paid', async () => {
    assertEqual((await svc.addPayment(db, poId, 20, '2026-12-12', '')).status, 'Partial', 'partial');
    assertEqual((await svc.addPayment(db, poId, 34.88, '2026-12-12', '')).status, 'Paid', 'paid');
  });
  await it('PO 금액을 올리면 결제 상태가 Partial로 다시 계산됨', async () => {
    await svc.savePO(db, { ...base, id: poId, items: [...base.items, { catId: 2, name: '비빔밥', qty: 1, price: 15.99 }] });
    const po = await db.one('SELECT payment_status,paid_amount FROM purchase_orders WHERE id=?', [poId]);
    assertEqual(po.payment_status, 'Partial', 'recalc'); assertClose(po.paid_amount, 54.88, 0.001, 'paid kept');
  });
  await it('결제 기록 삭제 시 재계산', async () => {
    const logId = (await db.one('SELECT id FROM payment_log WHERE po_id=? ORDER BY id DESC LIMIT 1', [poId])).id;
    const r = await svc.deletePayment(db, poId, logId);
    assertClose(r.paid, 20, 0.001, 'paid'); assertEqual(r.status, 'Partial', 'status');
  });
  await it('취소 지정과 해제', async () => {
    const st = async () => (await db.one('SELECT payment_status FROM purchase_orders WHERE id=?', [poId])).payment_status;
    await svc.savePO(db, { ...base, id: poId, cancelled: true }); assertEqual(await st(), 'Cancelled', 'cancelled');
    await svc.addPayment(db, poId, 1, '2026-12-12', ''); assertEqual(await st(), 'Cancelled', 'stays');
    await svc.savePO(db, { ...base, id: poId, cancelled: false }); assertEqual(await st(), 'Partial', 'recalculated');
  });
  await it('할인이 합계보다 크면 거부', async () => {
    await assertRejects(svc.savePO(db, { ...base, discount: 999, discountType: '$' }), /Discount/);
  });
  await it('PO 삭제 시 품목과 결제 기록도 삭제', async () => {
    await svc.deletePO(db, poId);
    assertEqual(await count('po_items', 'po_id=?', [poId]), 0, 'items'); assertEqual(await count('payment_log', 'po_id=?', [poId]), 0, 'payments');
  });
  await it('재고: 가진 것보다 많이 사용하면 변경 없음', async () => {
    const mid = (await db.one("INSERT INTO materials (name,quantity) VALUES ('쌀',10) RETURNING id")).id;
    assertClose((await svc.adjustMaterial(db, mid, 'add', 5)).quantity, 15, 0.001, 'add');
    await assertRejects(svc.adjustMaterial(db, mid, 'use', 20), /Not enough stock/);
    assertClose((await db.one('SELECT quantity FROM materials WHERE id=?', [mid])).quantity, 15, 0.001, 'unchanged');
    assertClose((await svc.adjustMaterial(db, mid, 'use', 15)).quantity, 0, 0.001, 'use all');
  });

  // ----------------------------------------------------------
  section('Expense 저장 + 품목 수정 (po-service.saveExpense)');
  await freshDb();
  let expId;
  await it('새 Expense와 품목 라인을 함께 저장 (빈 줄은 빠짐)', async () => {
    const r = await svc.saveExpense(db, { name: ' Galleria ', amount: '24.68', date: '2026-12-16', hstRate: 13, hst: '0.37', note: 'n', receiptPath: '2026/12/a.jpg',
      items: [{ description: 'TOFU', qty: 2, unit_price: 1.99, amount: 3.98 }, { description: '', amount: 0 }, { description: 'SOAP', qty: 1, unitPrice: 2.99, amount: 2.99 }] });
    expId = r.id;
    const e = await db.one('SELECT * FROM expenses WHERE id=?', [expId]);
    assertEqual(e.name, 'Galleria', 'trim'); assertClose(e.tax_hst, 0.37, 1e-9, 'hst amount kept as entered'); assertEqual(e.receipt_path, '2026/12/a.jpg', 'receipt');
    const it2 = await db.query('SELECT line_no,description,unit_price FROM expense_items WHERE expense_id=? ORDER BY line_no', [expId]);
    assertEqual(it2.length, 2, 'lines'); assertEqual(it2[1].line_no, 2, 'renumbered'); assertClose(it2[1].unit_price, 2.99, 1e-9, 'unitPrice alias');
  });
  await it('수정하면 품목을 화면의 목록으로 바꿈 (고치기, 지우기, 추가)', async () => {
    await svc.saveExpense(db, { id: expId, name: 'Galleria', amount: 30, date: '2026-12-16', hst: 0.37,
      items: [{ description: 'TOFU x3', qty: 3, unit_price: 1.99, amount: 5.97 }, { description: 'KIMCHI', qty: 1, unit_price: 9.99, amount: 9.99 }, { description: 'RICE', qty: 1, unit_price: 14.04, amount: 14.04 }] });
    const it2 = await db.query('SELECT description FROM expense_items WHERE expense_id=? ORDER BY line_no', [expId]);
    assertEqual(it2.map(i => i.description).join(','), 'TOFU x3,KIMCHI,RICE', 'replaced');
    assertEqual((await db.one('SELECT amount FROM expenses WHERE id=?', [expId])).amount, 30, 'amount');
    await svc.saveExpense(db, { id: expId, name: 'Galleria', amount: 30, date: '2026-12-16', hst: 0.37, items: [] });
    assertEqual(await count('expense_items', 'expense_id=?', [expId]), 0, 'all removed');
  });
  await it('잘못된 값이면 저장하지 않고 기존 품목도 그대로', async () => {
    await svc.saveExpense(db, { id: expId, name: 'G', amount: 1, date: '2026-12-16', hst: 0, items: [{ description: 'A', amount: 1 }] });
    await assertRejects(svc.saveExpense(db, { id: expId, name: ' ', amount: 1, date: '2026-12-16', items: [] }), /이름/);
    await assertRejects(svc.saveExpense(db, { id: expId, name: 'G', amount: 1, date: '', items: [] }), /날짜/);
    await assertRejects(svc.saveExpense(db, { id: expId, name: 'G', amount: -1, date: '2026-12-16', items: [] }), /금액/);
    await assertRejects(svc.saveExpense(db, { id: 99999, name: 'G', amount: 1, date: '2026-12-16', items: [{ description: 'B', amount: 1 }] }), /찾지 못했습니다/);
    assertEqual(await count('expense_items', 'expense_id=?', [expId]), 1, 'kept'); assertEqual(await count('expense_items'), 1, 'nothing for missing expense');
  });
  await it('화면은 Expense를 saveExpense로 저장 (SQL 직접 실행 안 함)', () => {
    assert(/api\.saveExpense\(/.test(APP) && !/INSERT INTO expenses|UPDATE expenses SET/.test(APP), 'app.js');
    assert(/window\.editExpense=id=>openExpenseModal\(id\)/.test(APP), 'edit opens modal with items');
  });

  // ----------------------------------------------------------
  section('고객 ID 채번 (삭제한 번호 재사용 안 함)');
  await freshDb();
  await it('첫 번호와 접두사', async () => {
    assertEqual(await svc.peekCustId(db, 'individual'), 'C-01', 'C'); assertEqual(await svc.peekCustId(db, 'business'), 'I-01', 'I');
  });
  await it('연속 등록', async () => {
    assertEqual((await svc.addCustomer(db, { type: 'individual', name: 'A' })).custId, 'C-01', '1');
    assertEqual((await svc.addCustomer(db, { type: 'individual', name: 'B' })).custId, 'C-02', '2');
    assertEqual((await svc.addCustomer(db, { type: 'business', name: 'Biz' })).custId, 'I-01', 'biz');
  });
  await it('마지막 고객을 지워도 같은 ID가 다시 생기지 않음', async () => {
    await db.run("DELETE FROM customers WHERE cust_id='C-02'");
    assertEqual(await svc.peekCustId(db, 'individual'), 'C-03', 'peek');
    assertEqual((await svc.addCustomer(db, { type: 'individual', name: 'C' })).custId, 'C-03', 'no reuse');
  });
  await it('직접 넣은 큰 번호 다음 번호, 100번 이후도 숫자 순서', async () => {
    await db.run("INSERT INTO customers (cust_id,type,name) VALUES ('C-15','individual','seed')");
    assertEqual((await svc.addCustomer(db, { type: 'individual', name: 'D' })).custId, 'C-16', 'after seed');
    await db.run("INSERT INTO customers (cust_id,type,name) VALUES ('C-99','individual','x')");
    assertEqual((await svc.addCustomer(db, { type: 'individual', name: 'E' })).custId, 'C-100', '100');
    assertEqual((await svc.addCustomer(db, { type: 'individual', name: 'F' })).custId, 'C-101', '101');
  });
  await it('두 컴퓨터에서 동시에 등록해도 번호가 겹치지 않음', async () => {
    const r = await Promise.all([1, 2, 3, 4].map(i => svc.addCustomer(db, { type: 'business', name: 'P' + i })));
    assertEqual(new Set(r.map(x => x.custId)).size, 4, 'unique');
  });
  await it('이름이 없으면 거부하고 번호도 소모하지 않음', async () => {
    await assertRejects(svc.addCustomer(db, { type: 'individual', name: ' ' }));
    assertEqual(await svc.peekCustId(db, 'individual'), 'C-102', 'not consumed');
  });

  // ----------------------------------------------------------
  section('세금 보고서 집계 (app.js의 ACT_PO 사용)');
  await freshDb();
  const ACT_PO = eval(APP.split('\n').find(l => l.startsWith('const ACT_PO=')).replace(/^const ACT_PO=/, '').replace(/;$/, ''));
  const ACT_PO_A = eval(APP.split('\n').find(l => l.startsWith('const ACT_PO_A=')).replace(/^const ACT_PO_A=/, '').replace(/;$/, ''));
  for (const r of [['2026-03-01', 10, '%', 100, 11.7, 101.7, 'Paid', ''], ['2026-03-02', 0, '$', 50, 6.5, 56.5, 'Cancelled', ''],
    ['2026-03-03', 0, '$', 40, 5.2, 45.2, 'Unpaid', 'canceled'], ['2026-03-04', 0, '$', 20, 2.6, 22.6, 'Unpaid', '']]) {
    await db.run('INSERT INTO purchase_orders (order_date,discount,discount_type,subtotal,tax_hst,total,payment_status,order_status) VALUES (?,?,?,?,?,?,?,?)', r);
  }
  const q = await db.one(`SELECT COALESCE(SUM(total-tax_hst),0) AS sub, COALESCE(SUM(tax_hst),0) AS hst, COUNT(*) AS cnt FROM purchase_orders WHERE ${ACT_PO} AND order_date>=? AND order_date<=?`, ['2026-01-01', '2026-12-31']);
  await it('세전 매출은 할인 후 금액', () => assertClose(q.sub, 110, 0.001, 'net revenue'));
  await it('취소 주문 제외', () => { assertEqual(q.cnt, 2, 'count'); assertClose(q.hst, 14.3, 0.001, 'hst'); });
  await it('세금 보고서 쿼리가 모두 ACT_PO를 사용', () => {
    const lines = APP.slice(APP.indexOf('window.refreshTaxReport'), APP.indexOf('window.exportTaxXlsx')).split('\n').filter(l => l.includes('FROM purchase_orders'));
    assert(lines.length >= 5, 'found queries');
    for (const l of lines) { assert(l.includes('ACT_PO'), 'missing filter: ' + l.slice(0, 80)); assert(!l.includes('SUM(subtotal)'), 'pre-discount sum'); }
  });

  // ----------------------------------------------------------
  section('화면(app.js)의 SQL이 PostgreSQL과 오프라인 사본에서 모두 실행됨');
  // app.js의 api.query/api.run SQL을 모두 꺼내서, 샘플 데이터가 든 DB에 실제로 실행합니다.
  const extractSql = () => {
    const re = /\bapi(?:\.(query|run)|(Run|Query))\(\s*(["'`])/g; let m; const out = [];
    while ((m = re.exec(APP))) {
      const qch = m[3]; m[1] = m[1] || (m[2] === 'Query' ? 'query' : 'run'); let i = re.lastIndex, depth = 0, s = '';
      for (; i < APP.length; i++) {
        const c = APP[i];
        if (qch === '`' && c === '$' && APP[i + 1] === '{') { depth++; s += c; continue; }
        if (depth && c === '}') { depth--; s += c; continue; }
        if (!depth && c === '\\') { s += APP[i + 1]; i++; continue; }
        if (!depth && c === qch) {
          // "..."+ACT_PO+"..." 처럼 이어 붙인 문자열도 하나로 합칩니다.
          const rest = APP.slice(i + 1).match(/^\s*\+\s*(ACT_PO_A|ACT_PO)\s*\+\s*(["'])/);
          if (rest) { s += '${' + rest[1] + '}'; i += rest[0].length; continue; }
          break;
        }
        s += c;
      }
      out.push({ kind: m[1], line: APP.slice(0, m.index).split('\n').length, sql: s });
    }
    return out;
  };
  const sortMap = eval('(' + APP.match(/const sortMap=(\{[^\n]*\});/)[1] + ')');
  const expand = (sql) => {
    const variants = sql.includes('${orderBy}') ? Object.values(sortMap) : [null];
    return variants.map(ob => sql.replace(/\$\{ACT_PO_A\}/g, ACT_PO_A).replace(/\$\{ACT_PO\}/g, ACT_PO).replace(/\$\{w\}/g, '1=1').replace(/\$\{df\}/g, ACT_PO_A)
      .replace(/\$\{PG\}/g, '50').replace(/\$\{off\}/g, '0').replace(/\$\{poIds\.join\(','\)\}/g, '1,2').replace(/\$\{orderBy\}/g, ob || ''));
  };
  const nParams = sql => { let n = 0, inStr = false; for (const c of sql) { if (c === "'") inStr = !inStr; else if (c === '?' && !inStr) n++; } return n; };
  const stmts = extractSql();
  await freshDb();
  await pg.exec(read('seed-data.sql'));
  await it('샘플 데이터(seed-data.sql)가 PostgreSQL에 들어감', async () => {
    assert(await count('purchase_orders') >= 20, 'orders'); assert(await count('customers') >= 10, 'customers');
    const n = (await db.one("INSERT INTO purchase_orders (order_date) VALUES ('2026-12-15') RETURNING id")).id;
    assert(n > 30, 'sequence moved past seeded ids: ' + n);
    await db.run('DELETE FROM purchase_orders WHERE id=?', [n]);
  });
  await it(`app.js에서 SQL ${stmts.length}개를 찾음`, () => assert(stmts.length >= 80, 'found ' + stmts.length));
  const pgFail = [];
  for (const st of stmts) {
    for (const sql of expand(st.sql)) {
      const params = Array(nParams(sql)).fill('1');
      try {
        await pg.exec('BEGIN');
        await db.query(sql, params);
      } catch (e) { pgFail.push(`${st.line}: ${e.message} :: ${sql.slice(0, 70)}`); }
      finally { await pg.exec('ROLLBACK'); }
    }
  }
  await it('모든 SQL이 PostgreSQL에서 오류 없이 실행됨', () => assert(pgFail.length === 0, pgFail.slice(0, 4).join(' | ')));
  const mirror = path.join(TMP, 'mirror', 'gyeongyang-backup.sqlite');
  await sync.backupToSqlite(db, mirror);
  const ro = openSqliteReadonly(mirror);
  const liteFail = [];
  for (const st of stmts.filter(s => s.kind === 'query')) {
    for (const sql of expand(st.sql)) {
      try { await ro.query(sql, Array(nParams(sql)).fill('1')); } catch (e) { liteFail.push(`${st.line}: ${e.message}`); }
    }
  }
  await it('조회 SQL이 오프라인 사본(SQLite)에서도 실행됨', () => assert(liteFail.length === 0, liteFail.slice(0, 4).join(' | ')));
  await it('오프라인 사본에서는 저장이 거부됨', async () => {
    await assertRejects(ro.run("UPDATE catalog SET price=1"), /오프라인/);
    await assertRejects(svc.addPayment(ro, 1, 1, '2026-01-01', ''), /오프라인/);
  });
  await it('PostgreSQL과 오프라인 사본의 집계 결과가 같음', async () => {
    const sql = `SELECT SUBSTR(order_date,1,7) AS m, COUNT(*) AS c, ROUND(SUM(total-tax_hst)*100)/100 AS s FROM purchase_orders WHERE ${ACT_PO} GROUP BY SUBSTR(order_date,1,7) ORDER BY m`;
    const a = await db.query(sql), b = await ro.query(sql);
    assertEqual(JSON.stringify(b), JSON.stringify(a), 'same result');
  });
  await it('app.js에 SQLite 전용 문법이 없음', () => {
    const bad = stmts.filter(s => /strftime|IFNULL|GROUP_CONCAT|AUTOINCREMENT|INSERT OR|julianday|datetime\(/i.test(s.sql));
    assert(bad.length === 0, bad.map(s => s.line).join(','));
  });
  ro.close();

  // ----------------------------------------------------------
  section('로컬 백업과 기존 데이터 가져오기 (electron/sync.js)');
  await it('백업 파일에 모든 테이블과 행이 들어감', async () => {
    const r = openSqliteReadonly(mirror);
    for (const t of sync.TABLES) assertEqual(Number((await r.one(`SELECT COUNT(*) AS c FROM ${t}`)).c), await count(t), t);
    r.close();
  });
  await it('날짜별 사본은 하루 하나, 오래된 것은 지움', () => {
    for (let i = 0; i < 16; i++) sync.keepDailyCopy(mirror, 14, new Date(2026, 0, 1 + i));
    sync.keepDailyCopy(mirror, 14, new Date(2026, 0, 16));
    const files = fs.readdirSync(path.join(path.dirname(mirror), 'history'));
    assertEqual(files.length, 14, 'kept 14'); assert(!files.includes('backup-2026-01-01.sqlite'), 'oldest removed');
  });
  await it('백업 실패 시 기존 백업이 남음', async () => {
    const before = fs.statSync(mirror).size;
    const broken = { query: async () => { throw new Error('boom'); } };
    await assertRejects(sync.backupToSqlite(broken, mirror), /boom/);
    assertEqual(fs.statSync(mirror).size, before, 'kept'); assert(!fs.existsSync(mirror + '.tmp'), 'tmp removed');
  });
  await it('백업할 영수증 사진 목록 (여러 장, 확인 대기 포함)', async () => {
    await db.run("UPDATE expenses SET receipt_path='2026/01/a.jpg|2026/01/b.jpg' WHERE id=1");
    await db.run("INSERT INTO expense_drafts (file_rel,file_hash) VALUES ('2026/01/c.jpg','h1')");
    const p = await sync.receiptPaths(db);
    for (const x of ['2026/01/a.jpg', '2026/01/b.jpg', '2026/01/c.jpg']) assert(p.includes(x), x);
  });
  // 예전 버전(4.x)의 로컬 DB 파일 만들기: 백업 사본(SQLite)에 예전 상대 경로의 영수증을 넣어서 씁니다.
  const oldDir = path.join(TMP, 'old'); fs.mkdirSync(path.join(oldDir, '지출영수증'), { recursive: true });
  fs.writeFileSync(path.join(oldDir, '지출영수증', '20260105_식자재.jpg'), 'img');
  const oldFile = path.join(oldDir, 'inventory.sqlite');
  {
    const Database = require('better-sqlite3');
    fs.copyFileSync(mirror, oldFile);
    const d = new Database(oldFile);
    d.prepare("UPDATE expenses SET receipt_path='지출영수증/20260105_식자재.jpg|지출영수증/없는파일.jpg' WHERE id=1").run();
    d.prepare("ALTER TABLE customers ADD COLUMN old_unused TEXT").run(); // 예전에만 있던 열은 건너뜀
    d.close();
  }
  const oldCounts = {};
  for (const t of ['customers', 'catalog', 'purchase_orders', 'po_items', 'payment_log', 'expenses']) oldCounts[t] = await count(t);
  await it('Supabase에 데이터가 있으면 가져오기 거부', async () => {
    await assertRejects(sync.importFromSqlite(db, oldFile, {}), /이미 데이터/);
  });
  await freshDb();
  let imp;
  const uploaded = [];
  await it('비어 있는 DB로 가져오기 (id 유지, 영수증 사진 업로드)', async () => {
    imp = await sync.importFromSqlite(db, oldFile, { oldBaseDir: oldDir, uploadReceipt: async f => { uploaded.push(f); return '2026/01/new_' + path.basename(f); } });
    for (const t in oldCounts) assertEqual(await count(t), oldCounts[t], t);
    assertEqual(imp.receipts.uploaded, 1, 'uploaded'); assertEqual(imp.receipts.missing, 1, 'missing');
    assertEqual((await db.one('SELECT receipt_path FROM expenses WHERE id=1')).receipt_path, '2026/01/new_20260105_식자재.jpg', 'path rewritten');
  });
  await it('가져온 뒤 새 id가 겹치지 않음', async () => {
    const maxPo = Number((await db.one('SELECT MAX(id) AS m FROM purchase_orders')).m);
    const n = (await db.one("INSERT INTO purchase_orders (order_date) VALUES ('2026-12-15') RETURNING id")).id;
    assert(n > maxPo, `${n} > ${maxPo}`);
    const c = await svc.addCustomer(db, { type: 'individual', name: '새 고객' });
    assert(c.ok, 'customer after import');
  });
  await it('확인 대기 영수증은 가져오지 않음', async () => assertEqual(await count('expense_drafts'), 0, 'drafts'));
  await it('경영박사 DB가 아닌 파일은 거부', async () => {
    const Database = require('better-sqlite3');
    const f = path.join(TMP, 'other.sqlite'); const d = new Database(f); d.exec('CREATE TABLE foo (id INTEGER)'); d.close();
    await assertRejects(sync.importFromSqlite(db, f, {}), /경영박사 DB 파일이 아닙니다/);
  });

  // ----------------------------------------------------------
  section('영수증 초안 저장 (DB 함수 save_receipt_draft)');
  await freshDb();
  const draftId = (await db.one("INSERT INTO expense_drafts (file_rel,file_hash,source_name) VALUES ('2026/12/x.jpg','hash1','x.jpg') RETURNING id")).id;
  const items = JSON.stringify([{ description: 'MILK', qty: 1, unit_price: 5.49, amount: 5.49, taxable: 0, hst: 0 }, { description: 'TOWEL', qty: 1, unit_price: 12.99, amount: 12.99, taxable: 1, hst: 1.69 }]);
  const saveSql = 'SELECT save_receipt_draft(?,?,?,?,?,?,?,CAST(? AS JSONB)) AS expense_id'; // main.js와 같은 호출
  await it('main.js와 같은 호출로 Expense와 품목 라인이 만들어짐', async () => {
    assert(read('electron/main.js').includes(saveSql), 'main.js uses the same SQL');
    const r = await db.one(saveSql, [draftId, '식자재', '2026-12-10', 18.48, 13, 1.69, '가맹점: H Mart', items]);
    const e = await db.one('SELECT * FROM expenses WHERE id=?', [r.expense_id]);
    assertEqual(e.receipt_path, '2026/12/x.jpg', 'photo linked'); assertClose(e.tax_hst, 1.69, 0.001, 'hst');
    assertEqual(await count('expense_items', 'expense_id=?', [r.expense_id]), 2, 'items');
    assertEqual((await db.one('SELECT status FROM expense_drafts WHERE id=?', [draftId])).status, 'saved', 'draft saved');
  });
  await it('같은 초안을 두 번 저장하면 거부 (두 컴퓨터에서 동시에 저장)', async () => {
    await assertRejects(db.one(saveSql, [draftId, '식자재', '2026-12-10', 18.48, 13, 1.69, '', '[]']), /이미 처리된 항목/);
    assertEqual(await count('expenses'), 1, 'one expense');
  });
  await it('이름이나 날짜가 없으면 거부', async () => {
    const d2 = (await db.one("INSERT INTO expense_drafts (file_rel,file_hash) VALUES ('2026/12/y.jpg','hash2') RETURNING id")).id;
    await assertRejects(db.one(saveSql, [d2, ' ', '2026-12-10', 1, 0, 0, '', '[]']));
    await assertRejects(db.one(saveSql, [d2, 'A', '', 1, 0, 0, '', '[]']));
    assertEqual((await db.one('SELECT status FROM expense_drafts WHERE id=?', [d2])).status, 'pending', 'still pending');
  });
  await it('같은 사진(해시)은 초안을 두 번 만들 수 없음', async () => {
    await assertRejects(db.run("INSERT INTO expense_drafts (file_rel,file_hash) VALUES ('z','hash1')"), /duplicate|unique/i);
  });
  await it('Azure 사용량을 DB 함수(bump_ai_usage)로 1씩 올림', async () => {
    assertEqual((await db.one("SELECT bump_ai_usage('azure_di_usage_2026-12') AS v")).v, 1, 'first');
    assertEqual((await db.one("SELECT bump_ai_usage(?) AS v", ['azure_di_usage_2026-12'])).v, 2, 'second');
    assertEqual((await db.one("SELECT value FROM settings WHERE key='azure_di_usage_2026-12'")).value, '2', 'stored');
    await assertRejects(db.one("SELECT bump_ai_usage('company_name') AS v"), /잘못된 사용량 키/);
  });
  await it('설정 SQL을 다시 실행하면 DB에 남은 Azure 키를 지움', async () => {
    await db.run("INSERT INTO settings (key,value) VALUES ('azure_di_key','secret'),('azure_di_endpoint','https://x')");
    await pg.exec(CORE_SQL);
    assertEqual(await count('settings', "key IN ('azure_di_key','azure_di_endpoint')"), 0, 'removed');
    assertEqual(await count('settings', "key='azure_di_usage_2026-12'"), 1, 'usage kept');
  });

  // ----------------------------------------------------------
  section('Supabase 사용량 함수 (app_usage)');
  await it('DB 크기와 사진 용량·장수를 계산', async () => {
    await freshDb();
    const fnSql = SETUP.match(/CREATE OR REPLACE FUNCTION app_usage\(\)[\s\S]*?\$\$;/)[0];
    await pg.exec(`CREATE SCHEMA IF NOT EXISTS storage; CREATE TABLE IF NOT EXISTS storage.objects (bucket_id TEXT, name TEXT, metadata JSONB);
      DELETE FROM storage.objects;
      INSERT INTO storage.objects VALUES ('receipts','a','{"size":150000}'),('receipts','b','{"size":250000}'),('other','c','{"size":1000}'),('receipts','d',NULL);`);
    await pg.exec(fnSql);
    const r = await db.one('SELECT app_usage() AS u');
    const u = typeof r.u === 'string' ? JSON.parse(r.u) : r.u;
    assertEqual(Number(u.receipt_bytes), 400000, 'receipt bytes'); assertEqual(Number(u.storage_bytes), 401000, 'all buckets');
    assertEqual(Number(u.storage_count), 3, 'count'); assert(Number(u.db_bytes) > 0, 'db size');
    assert(/SECURITY DEFINER/.test(fnSql) && /GRANT EXECUTE ON FUNCTION app_usage\(\) TO app_desktop, authenticated/.test(SETUP), 'grant');
  });

  // ----------------------------------------------------------
  section('Supabase 연결 설정 (electron/cloud.js의 주소 해석)');
  {
    // cloud.js는 electron을 불러오므로, 주소 해석 함수만 꺼내서 검사합니다.
    const src = read('electron/cloud.js');
    const fnSrc = src.slice(src.indexOf('function parsePoolerUri'), src.indexOf('function getConfig'));
    const ctx = {}; new Function('ctx', 'URL', 'DEFAULT_APP_PASSWORD', fnSrc + '; ctx.parsePoolerUri=parsePoolerUri; ctx.buildConfig=buildConfig;')(ctx, URL, 'CHANGE-ME-앱비밀번호');
    const uri = 'postgresql://postgres.abcdefghij:[YOUR-PASSWORD]@aws-1-ca-central-1.pooler.supabase.com:5432/postgres';
    await it('Session pooler 주소에서 프로젝트 ID와 서버 주소를 꺼냄', () => {
      const p = ctx.parsePoolerUri(uri);
      assertEqual(p.ref, 'abcdefghij', 'ref'); assertEqual(p.host, 'aws-1-ca-central-1.pooler.supabase.com', 'host');
    });
    await it('app_desktop 계정 주소를 만들고 비밀번호의 특수 문자를 인코딩', () => {
      const c = ctx.buildConfig({ poolerUri: uri, appPassword: 'p@ss:w/rd#1', publishableKey: 'sb_publishable_abc' });
      assertEqual(c.supabaseUrl, 'https://abcdefghij.supabase.co', 'url');
      assertEqual(c.dbUri, 'postgresql://app_desktop.abcdefghij:p%40ss%3Aw%2Frd%231@aws-1-ca-central-1.pooler.supabase.com:5432/postgres', 'dbUri');
      assertEqual(decodeURIComponent(new URL(c.dbUri.replace('postgresql:', 'http:')).password), 'p@ss:w/rd#1', 'roundtrip');
    });
    await it('잘못된 입력 거부 (직접 연결 주소, 기본 비밀번호, 키 누락)', () => {
      const bad = [
        { poolerUri: 'postgresql://postgres:pw@db.abc.supabase.co:5432/postgres', appPassword: 'x', publishableKey: 'sb_publishable_a' },
        { poolerUri: uri, appPassword: 'CHANGE-ME-앱비밀번호', publishableKey: 'sb_publishable_a' },
        { poolerUri: uri, appPassword: 'x', publishableKey: 'sb_secret_abc' }
      ];
      for (const b of bad) { let f = false; try { ctx.buildConfig(b); } catch (e) { f = true; } assert(f, JSON.stringify(b).slice(0, 60)); }
    });
    await it('WebSocket이 없는 Node(Electron 28)에서도 Supabase 클라이언트가 만들어짐', () => {
      const fnSrc2 = src.slice(src.indexOf('function clientOptions'), src.indexOf('function client()'));
      const clientOptions = new Function('require', fnSrc2 + '; return clientOptions;')(require);
      const saved = globalThis.WebSocket; delete globalThis.WebSocket;
      try {
        const { createClient } = require('@supabase/supabase-js');
        const c = createClient('https://abcdefghij.supabase.co', 'sb_publishable_x', clientOptions({ getItem: () => null, setItem() { }, removeItem() { } }, fetch));
        assert(typeof c.auth.signInWithPassword === 'function' && c.storage, 'client');
      } finally { if (saved) globalThis.WebSocket = saved; }
    });
    await it('비밀 키(secret/service_role)는 앱 코드 어디에도 쓰지 않음', () => {
      for (const f of ['electron/main.js', 'electron/cloud.js', 'electron/preload.js', 'src/app.js', 'docs/app.js', 'docs/core.js', 'supabase/functions/analyze-receipt/index.ts']) assert(!/service_role|sb_secret_[A-Za-z0-9]/.test(read(f)), f);
    });
  }

  // ----------------------------------------------------------
  section('서버 함수(Edge Function)와 휴대폰 앱');
  {
    const EDGE = read('supabase/functions/analyze-receipt/index.ts');
    const RAI = read('electron/receipt-ai.js');
    const sharedPart = t => { const a = t.indexOf('// ===== SHARED PARSE START ====='), b = t.indexOf('// ===== SHARED PARSE END ====='); assert(a >= 0 && b > a, 'markers'); return t.slice(a, b); };
    await it('영수증 해석 코드가 컴퓨터 앱(receipt-ai.js)과 서버 함수에서 똑같음', () => assert(sharedPart(EDGE) === sharedPart(RAI), '두 파일의 SHARED PARSE 부분이 다릅니다'));
    await it('서버 함수는 사용자 토큰으로 접근하고 secret 키를 쓰지 않음', () => {
      assert(/Authorization: auth/.test(EDGE) && /auth\.getUser/.test(EDGE), 'user client');
      assert(!/SECRET_KEY|SERVICE_ROLE/.test(EDGE), 'no secret key');
      assert(/AZURE_DI_ENDPOINT/.test(EDGE) && /AZURE_DI_KEY/.test(EDGE), 'azure from secrets');
      assert(/bump_ai_usage/.test(EDGE) && /'Access-Control-Allow-Origin'/.test(EDGE), 'usage + CORS');
    });
    await it('라인별 HST 나누기를 쓰지 않음 (세금은 영수증 HST 총액)', () => {
      const M = read('electron/main.js');
      assert(!/allocateTax/.test(M) && !/allocateTax|aiAllocate/.test(APP) && !/allocateTax/.test(read('docs/app.js')), 'no allocation');
      assert(/taxable: 0, hst: 0/.test(M), 'desktop saves lines without tax');
    });
    await it('Azure 키를 앱이나 DB에 저장하지 않음', () => {
      for (const f of ['electron/main.js', 'src/app.js', 'electron/preload.js', 'docs/app.js']) assert(!/azure_di_key|ai-settings-save|aiSettingsSave/.test(read(f)), f);
    });
    const core = await import(require('url').pathToFileURL(path.join(ROOT, 'docs/core.js')).href);
    const imgu = require('../electron/image-util');
    await it('사진 크기 규칙이 컴퓨터 앱과 휴대폰 앱에서 같음 (짧은 변 1200px, 긴 변 10000px)', () => {
      const cases = [[4032, 3024], [3024, 4032], [1000, 2000], [1000, 12000], [800, 600], [50, 20000]];
      for (const [w, h] of cases) assertEqual(JSON.stringify(core.fitSize(w, h)), JSON.stringify(imgu.fitSize(w, h)), `${w}x${h}`);
      assertEqual(JSON.stringify(imgu.fitSize(3024, 4032)), JSON.stringify({ width: 1200, height: 1600 }), 'phone photo');
      assertEqual(JSON.stringify(imgu.fitSize(4032, 3024)), JSON.stringify({ width: 1600, height: 1200 }), 'sideways photo keeps text size');
      assertEqual(JSON.stringify(imgu.fitSize(1000, 12000)), JSON.stringify({ width: 833, height: 10000 }), 'azure max');
      assertEqual(JSON.stringify(imgu.fitSize(800, 600)), JSON.stringify({ width: 800, height: 600 }), 'small kept');
    });
    await it('긴 영수증 이어 붙이기 배치가 컴퓨터 앱과 휴대폰 앱에서 같음', () => {
      const cases = [[{ width: 900, height: 1300 }, { width: 900, height: 1300 }], [{ width: 3024, height: 4032 }, { width: 3024, height: 4032 }, { width: 2000, height: 1000 }],
        Array(8).fill({ width: 3024, height: 4032 }), [{ width: 600, height: 400 }]];
      for (const c of cases) assertEqual(JSON.stringify(core.stitchLayout(c)), JSON.stringify(imgu.stitchLayout(c)), 'same layout');
      const a = imgu.stitchLayout([{ width: 3024, height: 4032 }, { width: 3024, height: 4032 }, { width: 2000, height: 1000 }]);
      assertEqual(a.width, 1200, 'width 1200'); assertEqual(JSON.stringify(a.rects), JSON.stringify([{ y: 0, height: 1600 }, { y: 1600, height: 1600 }, { y: 3200, height: 600 }]), 'rects');
      const b = imgu.stitchLayout(Array(8).fill({ width: 3024, height: 4032 }));
      assert(b.height <= 10000 && b.width < 1200, 'scaled under 10000px: ' + b.width + 'x' + b.height);
      assertEqual(b.rects[7].y + b.rects[7].height, b.height, 'no gaps');
      let f = false; try { imgu.stitchLayout([]); } catch (e) { f = true; } assert(f, 'empty');
    });
    await it('HST %를 바꾸면 세전 금액 × 세율', () => {
      assertClose(core.taxFromRate(48.47, 13), 6.3, 1e-9, 'rate'); assertEqual(core.taxFromRate('', 13), 0, 'empty');
      assert(/aiT'\+id\)\.value=\(Math\.round\(a\*r\)\/100\)/.test(APP), 'desktop uses subtotal × rate');
    });
    await it('휴대폰 앱이 저장하는 값이 save_receipt_draft에서 그대로 동작', async () => {
      await freshDb();
      const id = (await db.one("INSERT INTO expense_drafts (file_rel,file_hash) VALUES ('2026/12/p.jpg','ph') RETURNING id")).id;
      const p = core.buildSaveParams(id, { name: ' 식자재 ', date: '2026-12-14', amount: '48.47', hstRate: '13', tax: '3.06', note: '가맹점: H Mart',
        items: [{ description: 'CABBAGE', qty: 2, unitPrice: 4.99, amount: 9.98, taxable: false }, { description: 'SOAP', qty: 1, unitPrice: 4.51, amount: 4.51, taxable: true }, { description: '', amount: 0 }] });
      assertEqual(p.p_name, '식자재', 'trim'); assertEqual(p.p_items.length, 2, 'empty line dropped'); assertClose(p.p_tax, 3.06, 1e-9, 'receipt hst');
      assert(p.p_items.every(i => i.hst === 0 && i.taxable === 0), 'no per-line tax');
      const keys = Object.keys(p);
      assertEqual(keys.join(','), 'p_draft_id,p_name,p_date,p_amount,p_hst_rate,p_tax,p_note,p_items', 'param names');
      const sqlNames = SETUP.match(/FUNCTION save_receipt_draft\(([\s\S]*?)\)/)[1].match(/p_\w+/g).join(',');
      assertEqual(sqlNames, keys.join(','), 'same as SQL function');
      const r = await db.one('SELECT save_receipt_draft(?,?,?,?,?,?,?,CAST(? AS JSONB)) AS e', [p.p_draft_id, p.p_name, p.p_date, p.p_amount, p.p_hst_rate, p.p_tax, p.p_note, JSON.stringify(p.p_items)]);
      const items = await db.query('SELECT description,taxable,hst FROM expense_items WHERE expense_id=? ORDER BY line_no', [r.e]);
      assertEqual(items.length, 2, 'items'); assertEqual(items[1].hst, 0, 'no line hst');
      assertClose((await db.one('SELECT tax_hst FROM expenses WHERE id=?', [r.e])).tax_hst, 3.06, 1e-9, 'expense hst');
    });
    await it('QR 코드 주소의 설정 값을 휴대폰 앱이 읽음 (secret 키는 거부)', () => {
      const enc = o => Buffer.from(JSON.stringify(o), 'utf8').toString('base64url'); // electron/main.js의 mobile-qr과 같은 방식
      assert(/toString\('base64url'\)/.test(read('electron/main.js')), 'main.js uses base64url');
      const c = core.parseConfigHash('#cfg=' + enc({ u: 'https://abcdefghij.supabase.co/', k: 'sb_publishable_abc' }));
      assertEqual(JSON.stringify(c), JSON.stringify({ url: 'https://abcdefghij.supabase.co', key: 'sb_publishable_abc' }), 'parsed');
      assertEqual(core.parseConfigHash('#cfg=' + enc({ u: 'https://abcdefghij.supabase.co', k: 'sb_secret_abc' })), null, 'secret rejected');
      assertEqual(core.parseConfigHash('#cfg=' + enc({ u: 'https://evil.example.com', k: 'sb_publishable_abc' })), null, 'other host rejected');
      assertEqual(core.parseConfigHash('#nothing'), null, 'no cfg');
    });
    await it('사진 경로 형식이 컴퓨터 앱과 같음', () => {
      const src = read('electron/cloud.js');
      const fn = new Function(src.slice(src.indexOf('function storagePathFor'), src.indexOf('async function uploadBuffer')) + '; return storagePathFor;')();
      const re = /^2026\/12\/20261214_[a-zA-Z0-9가-힣_-]+_[a-z0-9]{1,6}\.jpg$/;
      assert(re.test(fn('H Mart #1', '.JPG', '2026-12-14')), 'desktop ' + fn('H Mart #1', '.JPG', '2026-12-14'));
      assertEqual(core.storagePathFor('H Mart #1', '.JPG', '2026-12-14', 'ab12cd'), '2026/12/20261214_H_Mart_1_ab12cd.jpg', 'phone');
    });
    await it('휴대폰 앱 화면에 넣는 값은 esc()를 거침', () => {
      const A = read('docs/app.js'); const bad = [];
      for (const m of A.matchAll(/\$\{([^}`]*\b(?:d|it|p|user)\.(?:name|merchant|source_name|created_by|description|file_rel|warnings|error|note|email|p_name)\b[^}`]*)\}/g))
        // esc(...) 안에 있는 부분을 빼고도 데이터 필드가 남으면 이스케이프하지 않은 것입니다.
        if (/\b(?:d|it|p|user)\.(?:name|merchant|source_name|created_by|description|file_rel|warnings|error|note|email|p_name)\b/.test(m[1].replace(/esc\([^()]*(?:\([^()]*\)[^()]*)*\)/g, '').replace(/[\w.]+\s*\?(?!\.)/g, ''))) bad.push(m[1]);
      assert(bad.length === 0, bad.join(' | '));
      assert(core.esc('<b>"x"</b>') === '&lt;b&gt;&quot;x&quot;&lt;/b&gt;', 'esc');
    });
    await it('PWA 파일 구성 (manifest, 아이콘, 서비스 워커)', () => {
      const m = JSON.parse(read('docs/manifest.webmanifest'));
      for (const i of m.icons) assert(fs.existsSync(path.join(ROOT, 'docs', i.src)), i.src);
      const sw = read('docs/sw.js');
      for (const f of ['index.html', 'app.js', 'core.js']) assert(sw.includes(f) && fs.existsSync(path.join(ROOT, 'docs', f)), f);
      const ver = require('../package.json').dependencies['@supabase/supabase-js'].replace(/^\^/, '');
      assert(read('docs/app.js').includes(`supabase-js@${ver}/+esm`), 'pinned supabase-js version ' + ver);
    });
  }

  // ----------------------------------------------------------
  section('제거된 기능 확인');
  await it('OneDrive 저장, DB 잠금, 스캔 폴더(받은편지함) 코드가 없음', () => {
    assert(!fs.existsSync(path.join(ROOT, 'electron/db-location.js')), 'db-location.js');
    assert(!fs.existsSync(path.join(ROOT, 'electron/db-schema.js')), 'db-schema.js');
    for (const f of ['electron/main.js', 'electron/preload.js', 'src/app.js']) {
      const s = read(f);
      assert(!/OneDrive|onedrive|받은편지함|ai-import-inbox|aiImportInbox|openDocsFolder|docs-folders|db-location|\.lock\b|restore-db|ai-draft-discard/.test(s), f);
    }
  });
  await it('GloriaFood, 입출고 이력, material_log, PO 영수증 코드가 없음 (인보이스는 유지)', () => {
    for (const f of ['electron/main.js', 'electron/preload.js', 'src/app.js', 'src/index.html']) assert(!/glf|gloria/i.test(read(f)), f);
    assert(!/loadStockHistory|refreshSH|입출고 이력/.test(APP + read('src/index.html')), 'stock history');
    assert(!(APP + read('seed-data.sql') + SETUP).includes('material_log'), 'material_log');
    assert(!/openReceiptDialog|buildReceiptHTML|genReceipt|receiptNo/.test(APP), 'po receipt');
    assert(/window\.genInvoice=/.test(APP) && /generate-invoice-pdf/.test(read('electron/main.js')), 'invoice kept');
  });
  await it('preload의 기능이 모두 main.js에 연결됨', () => {
    const main = read('electron/main.js');
    const ch = [...read('electron/preload.js').matchAll(/ipcRenderer\.(?:invoke|sendSync|on)\('([^']+)'/g)].map(m => m[1]);
    const sent = ['ai-progress', 'update-status', 'menu-action', 'backup-status'];
    for (const c of ch) assert(main.includes(`'${c}'`) || sent.includes(c), 'not handled: ' + c);
  });
  await it('app.js가 쓰는 api 함수가 모두 preload에 있음', () => {
    const pre = read('electron/preload.js');
    const used = new Set([...APP.matchAll(/\bapi\.([a-zA-Z]+)\(/g)].map(m => m[1]));
    for (const u of used) assert(new RegExp(`\\b${u}:`).test(pre), 'missing in preload: ' + u);
  });

  // ----------------------------------------------------------
  section('화면 코드 (app.js)');
  {
    const pick = name => APP.split('\n').find(l => l.startsWith(`const ${name}=`));
    const ymd = eval('(' + pick('ymd').replace(/^const ymd=/, '').replace(/;$/, '') + ')');
    await it('로컬 날짜: 저녁 9시(토론토)에도 오늘 날짜', () => {
      assertEqual(ymd(new Date(2026, 11, 12, 21, 30)), '2026-12-12', 'evening'); assertEqual(ymd(new Date(2026, 0, 1, 0, 5)), '2026-01-01', 'midnight');
      assert(!/toISOString/.test(pick('today')) && !/toISOString/.test(pick('monthAgo')), 'no toISOString');
    });
    const esc = eval(pick('esc').replace(/^const esc=/, '').replace(/;$/, ''));
    await it('esc()가 특수 문자를 바꿈', () => {
      assertEqual(esc(`<img src=x onerror="a('b')">&`), '&lt;img src=x onerror=&quot;a(&#39;b&#39;)&quot;&gt;&amp;', 'escaped');
      assertEqual(esc(null), '', 'null'); assertEqual(esc(12.5), '12.5', 'number');
    });
    await it('사용자 데이터 필드가 모두 esc()를 거쳐 출력됨', () => {
      const fields = /\.(description|name|note|notes|cn|ccid|cph|caddr|phone|address|contact|product_name|pname|cust_id|display|delivery_address|order_date|payment_method|payment_status|date|uom|cat|receipt_path|email)\b/;
      const bad = []; let i = 0;
      while ((i = APP.indexOf('${', i)) >= 0) {
        let d = 0, j = i + 1;
        for (; j < APP.length; j++) { if (APP[j] === '{') d++; else if (APP[j] === '}') { d--; if (d === 0) break; } }
        const expr = APP.slice(i + 2, j).trim();
        if (!expr.includes('`') && fields.test(expr) && !/^(esc|fC|fN|encodeURIComponent)\(/.test(expr) && !(/^row\(/.test(expr) && expr.includes('esc(')) && !/===|\?.*:/.test(expr))
          bad.push(`${APP.slice(0, i).split('\n').length}: ${expr}`);
        i += 2;
      }
      assert(bad.length === 0, 'unescaped: ' + bad.slice(0, 5).join(' | '));
    });
    const dash = APP.slice(APP.indexOf('// === OVERALL VIEW ==='), APP.indexOf('// COMPANY INFO'));
    await it('대시보드 Net Profit은 세전 기준', () => {
      const revLines = dash.split('\n').filter(l => l.includes('FROM purchase_orders') && /SUM\(total/.test(l));
      assert(revLines.length >= 2, 'found');
      for (const l of revLines) assert(l.includes('SUM(total-tax_hst)'), 'pre-tax: ' + l.slice(0, 70));
      assert(/SUM\(amount\),0\) as e FROM expenses/.test(dash), 'expense pre-tax');
    });
    const html = read('src/index.html');
    await it('차트 라이브러리 내장 (CDN 없음)', () => {
      assert(!/<script[^>]+src="https?:/.test(html), 'no CDN');
      const m = html.match(/<script src="(\.\.\/node_modules\/chart\.js\/[^"]+)"/);
      assert(m && fs.existsSync(path.join(ROOT, 'src', m[1])), 'file'); assert(require('../package.json').dependencies['chart.js'], 'dep');
    });
    await it('시작할 때 연결 상태를 확인한 뒤 화면을 엶 (startApp)', () => {
      assert(/\nstartApp\(\);/.test(APP) && !/\nload\('dash'\);/.test(APP), 'startApp');
    });
  }

  // ----------------------------------------------------------
  section('버전 올리기 (scripts/bump-version.js)');
  {
    const { bump } = require('../scripts/bump-version');
    await it('patch / minor / major', () => {
      assertEqual(bump('4.7.0', 'patch'), '4.7.1', 'patch'); assertEqual(bump('4.7.3', 'minor'), '4.8.0', 'minor'); assertEqual(bump('4.7.3', 'major'), '5.0.0', 'major');
    });
    await it('버전 표기가 모든 파일에서 일치', () => {
      const v = require('../package.json').version; const short = v.split('.').slice(0, 2).join('.');
      assert(read('src/index.html').includes(`v${v} |`), 'index.html');
      assert(APP.startsWith(`// 나만의 경영박사 v${short}`), 'app.js');
      assert(read('build.bat').includes(`v${short}`) && read('setup.bat').includes(`v${short}`), 'bat');
      assertEqual(JSON.parse(read('package-lock.json')).version, v, 'lock');
    });
  }

  // ----------------------------------------------------------
  section('영수증 인식 결과 해석 (electron/receipt-ai.js)');
  {
    const mk = fields => ({ status: 'succeeded', analyzeResult: { documents: [{ docType: 'receipt.retailMeal', confidence: 0.98, fields }] } });
    const cur = n => ({ type: 'currency', valueCurrency: { amount: n, currencyCode: 'CAD' } });
    await it('상호, 날짜, 세전, HST, 합계', () => {
      const p = rai.parseReceiptResult(mk({ MerchantName: { valueString: 'H Mart' }, TransactionDate: { valueDate: '2026-12-10' }, Subtotal: cur(100), TotalTax: cur(13), Total: cur(113) }), '2026-12-12');
      assertEqual(p.merchant, 'H Mart', 'merchant'); assertEqual(p.date, '2026-12-10', 'date'); assertEqual(p.subtotal, 100, 'sub'); assertEqual(p.tax, 13, 'tax'); assertEqual(p.hstRate, 13, 'rate'); assertEqual(p.warnings.length, 0, 'warn');
    });
    await it('Subtotal이 없으면 Total - Tax', () => {
      const p = rai.parseReceiptResult(mk({ Total: cur(56.5), TotalTax: cur(6.5), TransactionDate: { valueDate: '2026-12-01' }, MerchantName: { valueString: 'Costco' } }));
      assertClose(p.subtotal, 50, 0.001, 'sub'); assertEqual(p.hstRate, 13, 'rate');
    });
    await it('세금이 TaxDetails에만 있는 경우 합산', () => {
      const p = rai.parseReceiptResult(mk({ Total: cur(105), Subtotal: cur(100), MerchantName: { valueString: 'X' }, TransactionDate: { valueDate: '2026-12-01' }, TaxDetails: { valueArray: [{ valueObject: { Amount: cur(5) } }] } }));
      assertEqual(p.tax, 5, 'tax'); assertEqual(p.hstRate, 5, 'GST 5%');
    });
    await it('세금 정보가 없거나 금액이 맞지 않으면 경고', () => {
      const p = rai.parseReceiptResult(mk({ Total: cur(20), MerchantName: { valueString: 'Y' } }), '2026-12-12');
      assertEqual(p.subtotal, 20, 'total as sub'); assertEqual(p.date, '2026-12-12', 'fallback date'); assert(p.warnings.length >= 2, 'warnings');
      const q2 = rai.parseReceiptResult(mk({ Subtotal: cur(100), TotalTax: cur(13), Total: cur(120), MerchantName: { valueString: 'Z' }, TransactionDate: { valueDate: '2026-12-01' } }));
      assert(q2.warnings.some(w => w.includes('맞지 않습니다')), 'mismatch');
    });
    await it('영수증이 아니면 오류, 엔드포인트 검사', () => {
      let f = false; try { rai.parseReceiptResult({ analyzeResult: { documents: [] } }); } catch (e) { f = true; } assert(f, 'throws');
      assertEqual(rai.normalizeEndpoint('https://abc.cognitiveservices.azure.com/'), 'https://abc.cognitiveservices.azure.com', 'trim');
      f = false; try { rai.normalizeEndpoint('abc.com'); } catch (e) { f = true; } assert(f, 'reject');
    });
    const c2 = n => ({ valueCurrency: { amount: n } });
    const line = (content, desc, total, qty, price) => ({ content, valueObject: { Description: { valueString: desc }, TotalPrice: total != null ? c2(total) : undefined, Quantity: qty != null ? { valueNumber: qty } : undefined, Price: price != null ? c2(price) : undefined } });
    await it('과세 표시(H)가 있으면 표시된 줄만 과세, 없으면 모두 과세', () => {
      const a = rai.parseItems({ valueArray: [line('MILK 5.49', 'MILK', 5.49), line('TOWEL 12.99 H', 'TOWEL', 12.99)] }, true);
      assertEqual(a[0].taxable, false, 'milk'); assertEqual(a[1].taxable, true, 'towel');
      assert(rai.parseItems({ valueArray: [line('A 10.00', 'A', 10), line('B 5.00', 'B', 5)] }, true).every(i => i.taxable), 'all');
      assert(rai.parseItems({ valueArray: [line('A', 'A', 10)] }, false).every(i => !i.taxable), 'no-tax receipt');
    });
    await it('TotalPrice가 없으면 단가 × 수량', () => {
      const a = rai.parseItems({ valueArray: [line('SOAP', 'SOAP', null, 2, 1.5)] }, true);
      assertEqual(a[0].amount, 3, 'amount'); assertEqual(a[0].unitPrice, 1.5, 'unit');
    });
    await it('HST를 과세 줄 금액 비율로 나누고 합계를 맞춤', () => {
      const al = rai.allocateTax([{ amount: 5.49, taxable: false }, { amount: 12.99, taxable: true }, { amount: 3, taxable: true }], 2.79);
      assertEqual(al[0].hst, 0, 'exempt'); assertClose(al[1].hst + al[2].hst, 2.79, 1e-4, 'sum'); assertClose(al[1].hst, 2.27, 0.001, 'prop');
      assertClose(rai.allocateTax([{ amount: 1, taxable: true }, { amount: 1, taxable: true }, { amount: 1, taxable: true }], 1).reduce((s, i) => s + i.hst, 0), 1, 1e-4, 'rounding');
    });
    await it('면세 줄이 섞이면 세율을 과세 라인 기준으로 계산', () => {
      const r = { analyzeResult: { documents: [{ fields: { MerchantName: { valueString: 'X' }, TransactionDate: { valueDate: '2026-12-01' }, Subtotal: c2(30), TotalTax: c2(1.3), Total: c2(31.3), Items: { valueArray: [line('MILK 20.00', 'MILK', 20), line('SOAP 10.00 H', 'SOAP', 10)] } } }] } };
      assertEqual(rai.parseReceiptResult(r).hstRate, 13, '13%');
    });
  }

  // ============================================================
  console.log(`\n${'='.repeat(50)}\n  RESULTS: ${_passed} passed, ${_failed} failed\n${'='.repeat(50)}`);
  if (_errors.length) { console.log('\nFailed tests:'); for (const e of _errors) console.log(`  ❌ ${e.test}: ${e.error}`); }
  if (pg) await pg.close();
  process.exit(_failed > 0 ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
