const { app, BrowserWindow, ipcMain, dialog, shell, Menu } = require('electron');
const path = require('path');
const fs = require('fs');
const Database = require('better-sqlite3');
const XLSX = require('xlsx');
const { autoUpdater } = require('electron-updater');
const { initSchema } = require('./db-schema');
const loc = require('./db-location');
const svc = require('./po-service');

let db, win;
const userDataDir = app.getPath('userData');
// DB 파일 위치는 config.json 설정을 따릅니다. 설정이 없으면 기존처럼 userData 폴더를 사용합니다.
let dbPath = loc.resolveDbPath(userDataDir);
// 자동 백업은 OneDrive 동기화와 분리하기 위해 항상 이 컴퓨터(userData)에 보관합니다.
const backupDir = path.join(userDataDir, 'auto-backups');
let lockTimer = null;

// 로컬 시각 기준 타임스탬프 (예: 2026-12-12T21-30-05)
function localStamp(d = new Date()) {
  const p = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}-${p(d.getMinutes())}-${p(d.getSeconds())}`;
}
function localDate(d = new Date()) { return localStamp(d).slice(0, 10); }

function initDB() {
  db = new Database(dbPath);
  // OneDrive 같은 동기화 폴더에서는 WAL 모드의 -wal/-shm 파일이 따로 동기화되어 DB가 손상될 수 있습니다.
  // 그래서 변경 내용이 항상 본 파일에 바로 기록되는 DELETE 모드를 사용합니다.
  db.pragma('journal_mode = DELETE');
  db.pragma('synchronous = FULL');
  db.pragma('cache_size = -64000');
  db.pragma('temp_store = MEMORY');
  db.pragma('foreign_keys = ON');
  initSchema(db);
}

function removeSidecars(p) {
  for (const suf of ['-wal', '-shm']) { try { if (fs.existsSync(p + suf)) fs.unlinkSync(p + suf); } catch (_) { } }
}

// Auto-backup: keep last 5 backups
function autoBackup() {
  try {
    if (!db) return;
    if (!fs.existsSync(backupDir)) fs.mkdirSync(backupDir, { recursive: true });
    const dest = path.join(backupDir, `auto_${localStamp()}.sqlite`);
    db.backup(dest).then(() => {
      const files = fs.readdirSync(backupDir).filter(f => f.startsWith('auto_')).sort().reverse();
      files.slice(5).forEach(f => { try { fs.unlinkSync(path.join(backupDir, f)); } catch (e) { } });
    }).catch(() => {
      try { fs.copyFileSync(dbPath, dest); } catch (e) { }
    });
  } catch (e) { console.error('Auto-backup failed:', e); }
}

// ============================================================
// DB 위치 (OneDrive) 관리
// ============================================================
function startLock() {
  stopLock();
  loc.writeLock(dbPath);
  lockTimer = setInterval(() => loc.writeLock(dbPath), 2 * 60 * 1000);
}
function stopLock() {
  if (lockTimer) { clearInterval(lockTimer); lockTimer = null; }
}

// 다른 컴퓨터가 같은 DB를 사용 중이면 경고합니다. 계속 열지 여부를 반환합니다.
async function confirmIfLockedElsewhere(targetPath, parent) {
  const other = loc.otherActiveLock(targetPath);
  if (!other) return true;
  const when = new Date(other.heartbeat).toLocaleString('ko-KR');
  const r = await dialog.showMessageBox(parent || null, {
    type: 'warning',
    title: '다른 컴퓨터에서 사용 중',
    message: `이 DB는 다른 컴퓨터(${other.host})에서 열려 있는 것으로 보입니다.`,
    detail: `마지막 확인 시각: ${when}\n\n두 컴퓨터에서 동시에 입력하면 OneDrive가 충돌 사본을 만들고, 한쪽 입력 내용이 다른 파일로 갈라질 수 있습니다.\n가능하면 다른 컴퓨터에서 앱을 먼저 종료한 뒤 OneDrive 동기화가 끝나면 여세요.`,
    buttons: ['그래도 열기', '종료'], defaultId: 1, cancelId: 1
  });
  return r.response === 0;
}

// 열려 있는 DB(또는 닫힌 파일)를 target 경로로 복사합니다. WAL 내용까지 포함하도록 backup API를 사용합니다.
async function copyDbTo(srcPath, targetPath) {
  if (db) { await db.backup(targetPath); return; }
  const tmp = new Database(srcPath);
  try { await tmp.backup(targetPath); } finally { tmp.close(); }
}

// DB 위치를 targetDir로 바꿉니다. 결과: { ok, path } 또는 { ok:false, error }
async function moveDbTo(targetDir, parent) {
  const targetPath = path.join(targetDir, loc.DB_FILE);
  if (path.resolve(targetPath) === path.resolve(dbPath)) return { ok: true, path: dbPath, unchanged: true };
  fs.mkdirSync(targetDir, { recursive: true });

  let copyDocs = true;
  if (fs.existsSync(targetPath)) {
    const r = await dialog.showMessageBox(parent || null, {
      type: 'question',
      title: 'DB 파일이 이미 있습니다',
      message: '선택한 폴더에 이미 경영박사 DB 파일이 있습니다.',
      detail: '다른 컴퓨터에서 쓰던 데이터라면 "그 파일 사용"을 선택하세요.\n"현재 데이터로 덮어쓰기"를 선택하면 기존 파일은 이 컴퓨터의 자동 백업 폴더에 먼저 보관됩니다.',
      buttons: ['그 파일 사용', '현재 데이터로 덮어쓰기', '취소'], defaultId: 0, cancelId: 2
    });
    if (r.response === 2) return { ok: false, error: 'Cancelled' };
    copyDocs = r.response === 1;
    if (!(await confirmIfLockedElsewhere(targetPath, parent))) return { ok: false, error: 'Cancelled' };
    if (r.response === 1) {
      fs.mkdirSync(backupDir, { recursive: true });
      fs.copyFileSync(targetPath, path.join(backupDir, `replaced_${localStamp()}.sqlite`));
      const tmpTarget = targetPath + '.tmp';
      await copyDbTo(dbPath, tmpTarget);
      fs.renameSync(tmpTarget, targetPath);
    }
  } else if (fs.existsSync(dbPath)) {
    const tmpTarget = targetPath + '.tmp';
    await copyDbTo(dbPath, tmpTarget);
    fs.renameSync(tmpTarget, targetPath);
  }

  // 영수증과 발행 문서 폴더도 새 위치로 복사합니다. 같은 이름의 파일이 이미 있으면 건드리지 않습니다.
  if (copyDocs) {
    for (const sub of ['지출영수증', '발행문서', '영수증_받은편지함']) {
      const src = path.join(path.dirname(dbPath), sub);
      if (fs.existsSync(src)) fs.cpSync(src, path.join(targetDir, sub), { recursive: true, force: false, errorOnExist: false });
    }
  }

  // 이전 위치의 DB를 닫고 새 위치에서 엽니다. 이전 파일은 지우지 않고 그대로 둡니다.
  stopLock();
  if (db) { loc.releaseLock(dbPath); try { db.close(); } catch (_) { } db = null; }
  const cfg = loc.readConfig(userDataDir);
  cfg.dbDir = path.resolve(targetDir) === path.resolve(userDataDir) ? undefined : targetDir;
  loc.writeConfig(userDataDir, cfg);
  dbPath = targetPath;
  removeSidecars(dbPath);
  initDB();
  startLock();
  return { ok: true, path: dbPath };
}

// 처음 실행할 때 한 번만 OneDrive 사용 여부를 묻습니다.
async function askInitialLocation() {
  const cfg = loc.readConfig(userDataDir);
  if (cfg.dbDir || cfg.locationAsked) return;
  const od = loc.detectOneDrive();
  if (!od) return;
  const suggested = path.join(od, loc.ONEDRIVE_SUBFOLDER);
  const r = await dialog.showMessageBox({
    type: 'question',
    title: 'DB 저장 위치',
    message: 'OneDrive 폴더에 데이터를 저장할까요?',
    detail: `OneDrive에 저장하면 다른 컴퓨터에서도 같은 데이터를 사용할 수 있고, 클라우드에도 보관됩니다.\n\n권장 위치: ${suggested}\n\n이 설정은 나중에 "백업 / 복원" 화면에서 바꿀 수 있습니다.`,
    buttons: ['OneDrive에 저장 (권장)', '다른 폴더 선택', '이 컴퓨터에만 저장'], defaultId: 0, cancelId: 2
  });
  cfg.locationAsked = true;
  loc.writeConfig(userDataDir, cfg);
  let dir = null;
  if (r.response === 0) dir = suggested;
  else if (r.response === 1) {
    const f = await dialog.showOpenDialog({ defaultPath: od, properties: ['openDirectory', 'createDirectory'] });
    if (!f.canceled && f.filePaths.length) dir = f.filePaths[0];
  }
  if (dir) {
    try { await moveDbTo(dir, null); }
    catch (e) { dialog.showErrorBox('DB 위치 설정 실패', e.message); }
  }
}

function openDatabaseWithRecovery() {
  try {
    initDB();
    db.prepare("SELECT count(*) FROM sqlite_master").get();
  } catch (e) {
    console.error('DB init error:', e.message);
    try { if (db) db.close(); } catch (_) { }
    db = null;

    // Try removing leftover WAL/SHM files
    try {
      removeSidecars(dbPath);
      initDB();
      db.prepare("SELECT count(*) FROM sqlite_master").get();
      console.log('DB recovered by removing WAL/SHM files');
    } catch (e2) {
      console.error('DB corrupted, attempting recovery from backup...');
      try { if (db) db.close(); } catch (_) { }
      db = null;
      // 손상된 파일은 지우지 않고 이름을 바꿔 보관합니다.
      try { if (fs.existsSync(dbPath)) fs.renameSync(dbPath, `${dbPath}.broken-${localStamp()}`); } catch (_) { }
      // 이름을 바꾸지 못했다면(파일이 잠겨 있거나 OneDrive에서 아직 내려받지 못한 경우) 덮어쓰지 않고 멈춥니다.
      if (fs.existsSync(dbPath)) throw new Error(`DB 파일을 열 수 없습니다: ${dbPath}\n${e2.message}\n\nOneDrive 동기화가 끝났는지, 다른 프로그램이 파일을 사용 중인지 확인한 뒤 다시 실행하세요.`);
      if (fs.existsSync(backupDir)) {
        const backups = fs.readdirSync(backupDir).filter(f => f.startsWith('auto_')).sort().reverse();
        for (const bf of backups) {
          try {
            const testDb = new Database(path.join(backupDir, bf), { readonly: true });
            testDb.prepare("SELECT count(*) FROM sqlite_master").get();
            testDb.close();
            fs.copyFileSync(path.join(backupDir, bf), dbPath);
            removeSidecars(dbPath);
            initDB();
            console.log('DB recovered from backup:', bf);
            break;
          } catch (e3) { continue; }
        }
      }
      // If still no db, create fresh
      if (!db) {
        console.log('Creating fresh database...');
        removeSidecars(dbPath);
        initDB();
      }
    }
  }
}

app.whenReady().then(async () => {
  await askInitialLocation();
  if (!db) {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    if (!(await confirmIfLockedElsewhere(dbPath, null))) { app.quit(); return; }
    try { openDatabaseWithRecovery(); }
    catch (e) { dialog.showErrorBox('DB 열기 실패', e.message); app.quit(); return; }
    startLock();
  }

  win = new BrowserWindow({
    width: 1400, height: 900,
    title: '나만의 경영박사',
    icon: path.join(__dirname, '../src/icon.ico'),
    webPreferences: { preload: path.join(__dirname, 'preload.js') }
  });
  win.loadFile(path.join(__dirname, '../src/index.html'));

  // ---- Menu Bar ----
  const menuTemplate = [
    {
      label: '파일 (File)',
      submenu: [
        { label: '💾 백업', click: () => { win.webContents.send('menu-action', 'backup'); } },
        { label: '📂 복원', click: () => { win.webContents.send('menu-action', 'restore'); } },
        { type: 'separator' },
        { label: '종료', accelerator: 'CmdOrCtrl+Q', click: () => app.quit() }
      ]
    },
    {
      label: '편집 (Edit)',
      submenu: [
        { label: '실행 취소', accelerator: 'CmdOrCtrl+Z', role: 'undo' },
        { label: '다시 실행', accelerator: 'CmdOrCtrl+Shift+Z', role: 'redo' },
        { type: 'separator' },
        { label: '잘라내기', accelerator: 'CmdOrCtrl+X', role: 'cut' },
        { label: '복사', accelerator: 'CmdOrCtrl+C', role: 'copy' },
        { label: '붙여넣기', accelerator: 'CmdOrCtrl+V', role: 'paste' },
        { label: '전체 선택', accelerator: 'CmdOrCtrl+A', role: 'selectAll' }
      ]
    },
    {
      label: '도움말 (Help)',
      submenu: [
        { label: '🔄 업데이트 확인', click: () => checkForUpdates(true) },
        {
          label: '📖 사용 가이드',
          click: () => { win.webContents.send('menu-action', 'guide'); }
        },
        { type: 'separator' },
        {
          label: '📞 Contact Us',
          click: () => {
            dialog.showMessageBox(win, {
              type: 'info',
              title: 'Contact Us',
              message: '나만의 경영박사 — 고객 지원',
              detail: [
                '이메일: your-email@example.com',
                '전화: 000-000-0000',
                '웹사이트: www.example.com',
                '',
                '문의사항이나 버그 리포트는',
                '위 연락처로 보내주세요.'
              ].join('\n'),
              buttons: ['확인']
            });
          }
        },
        { type: 'separator' },
        {
          label: 'ℹ️ About',
          click: () => {
            dialog.showMessageBox(win, {
              type: 'info',
              title: 'About',
              message: `나만의 경영박사 v${app.getVersion()}`,
              detail: '중소기업 맞춤 경영 관리 솔루션\n© 2026 All rights reserved.',
              buttons: ['확인']
            });
          }
        }
      ]
    }
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(menuTemplate));

  autoBackup();
  setInterval(autoBackup, 30 * 60 * 1000);

  // ---- Auto-Updater ----
  // GitHub Release(공개된 것)에 새 버전이 있으면 화면 위쪽에 알림을 띄웁니다.
  autoUpdater.autoDownload = false;
  autoUpdater.autoInstallOnAppQuit = true;

  autoUpdater.on('update-available', (info) => {
    updState = 'available';
    sendUpdate({ state: 'available', version: info.version, manual: updManual });
  });
  autoUpdater.on('update-not-available', (info) => {
    updState = 'idle';
    if (updManual) sendUpdate({ state: 'latest', version: app.getVersion() });
  });
  autoUpdater.on('download-progress', (p) => {
    sendUpdate({ state: 'downloading', percent: Math.round(p.percent), transferred: p.transferred, total: p.total });
  });
  autoUpdater.on('update-downloaded', (info) => {
    updState = 'downloaded';
    sendUpdate({ state: 'downloaded', version: info.version });
  });
  autoUpdater.on('error', (err) => {
    console.log('Auto-updater error:', err.message);
    const wasDownloading = updState === 'downloading';
    updState = 'idle';
    // 자동 확인 중 오류(인터넷 없음 등)는 조용히 넘기고, 직접 확인했거나 다운로드 중이었을 때만 알립니다.
    if (updManual || wasDownloading) sendUpdate({ state: 'error', message: err.message, duringDownload: wasDownloading });
  });

  // 시작 5초 뒤에 한 번, 그 뒤로 4시간마다 확인합니다. (하루 종일 켜 두는 경우 대비)
  setTimeout(() => checkForUpdates(false), 5000);
  setInterval(() => checkForUpdates(false), 4 * 60 * 60 * 1000);
});

// DB query/run
ipcMain.handle('db-query', (e, sql, p = []) => {
  try { return { ok: true, data: db.prepare(sql).all(...p) }; }
  catch (err) { return { ok: false, error: err.message, data: [] }; }
});

ipcMain.handle('db-run', (e, sql, p = []) => {
  try {
    const info = db.prepare(sql).run(...p);
    return { ok: true, changes: info.changes, lastInsertRowid: Number(info.lastInsertRowid) };
  } catch (err) { return { ok: false, error: err.message }; }
});

// 여러 단계 저장 작업 (트랜잭션). 오류는 { ok:false, error }로 돌려줍니다.
const svcCall = fn => { try { return fn(); } catch (err) { return { ok: false, error: err.message }; } };
ipcMain.handle('po-save', (e, data) => svcCall(() => svc.savePO(db, data)));
ipcMain.handle('po-delete', (e, id) => svcCall(() => svc.deletePO(db, id)));
ipcMain.handle('payment-add', (e, poId, amount, date, note) => svcCall(() => svc.addPayment(db, poId, amount, date, note)));
ipcMain.handle('payment-delete', (e, poId, logId) => svcCall(() => svc.deletePayment(db, poId, logId)));
ipcMain.handle('customer-peek-id', (e, type) => svcCall(() => ({ ok: true, custId: svc.peekCustId(db, type) })));
ipcMain.handle('customer-add', (e, data) => svcCall(() => svc.addCustomer(db, data)));
ipcMain.handle('material-adjust', (e, id, type, qty) => svcCall(() => svc.adjustMaterial(db, id, type, qty)));

// Backup/Restore
ipcMain.handle('backup-db', async () => {
  const ts = localStamp();
  const r = await dialog.showSaveDialog({ defaultPath: `경영박사_백업_${ts}.sqlite`, filters: [{ name: 'SQLite', extensions: ['sqlite', 'db'] }] });
  if (!r.canceled && r.filePath) {
    try { await db.backup(r.filePath); return { ok: true, path: r.filePath }; }
    catch (e) { try { fs.copyFileSync(dbPath, r.filePath); return { ok: true, path: r.filePath }; } catch (e2) { return { ok: false, error: e2.message }; } }
  }
  return { ok: false };
});

ipcMain.handle('restore-db', async () => {
  const r = await dialog.showOpenDialog({ filters: [{ name: 'SQLite', extensions: ['sqlite', 'db'] }], properties: ['openFile'] });
  if (!r.canceled && r.filePaths.length > 0) {
    try {
      const t = new Database(r.filePaths[0], { readonly: true }); t.prepare("SELECT count(*) FROM sqlite_master").get(); t.close();
      autoBackup();
      db.close(); db = null; fs.copyFileSync(r.filePaths[0], dbPath); removeSidecars(dbPath); initDB();
      return { ok: true };
    } catch (err) { try { initDB(); } catch (e) { } return { ok: false, error: 'Invalid file: ' + err.message }; }
  }
  return { ok: false };
});

// DB Info
ipcMain.handle('db-info', () => {
  try {
    const s = fs.statSync(dbPath);
    const cats = db.prepare("SELECT COUNT(*) as c FROM catalog").get().c;
    const custs = db.prepare("SELECT COUNT(*) as c FROM customers").get().c;
    const pos = db.prepare("SELECT COUNT(*) as c FROM purchase_orders").get().c;
    const mats = db.prepare("SELECT COUNT(*) as c FROM materials").get().c;
    const exps = db.prepare("SELECT COUNT(*) as c FROM expenses").get().c;
    let bkCount = 0, bkLatest = '-';
    if (fs.existsSync(backupDir)) {
      const bks = fs.readdirSync(backupDir).filter(f => f.startsWith('auto_')).sort().reverse();
      bkCount = bks.length;
      if (bks.length > 0) {
        const m = bks[0].match(/^auto_(\d{4}-\d{2}-\d{2})T(\d{2})-(\d{2})/);
        bkLatest = m ? `${m[1]} ${m[2]}:${m[3]}` : bks[0];
      }
    }
    return { ok: true, fileSize: s.size, path: dbPath, counts: { catalog: cats, customers: custs, orders: pos, materials: mats, expenses: exps }, backup: { count: bkCount, latest: bkLatest, dir: backupDir } };
  } catch (err) { return { ok: false, error: err.message }; }
});

// ============================================================
// 파일 보관 폴더 (DB와 같은 폴더 아래에 두므로 OneDrive에 함께 동기화됩니다)
// ============================================================
const DOC_DIRS = { receipts: '지출영수증', issued: '발행문서', inbox: '영수증_받은편지함' };
function docsDir(kind) {
  const dir = path.join(path.dirname(dbPath), DOC_DIRS[kind]);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}
// DB 폴더 기준 상대 경로를 실제 경로로 바꿉니다. DB 폴더 밖을 가리키는 경로는 거부합니다.
function resolveInDbDir(rel) {
  const base = path.resolve(path.dirname(dbPath));
  const full = path.resolve(base, String(rel || ''));
  if (full !== base && !full.startsWith(base + path.sep)) throw new Error('Invalid path');
  return full;
}

function safeFilePart(name, fallback) {
  return (name || fallback).replace(/[^a-zA-Z0-9가-힣ㄱ-ㅎㅏ-ㅣ\s_-]/g, '').replace(/\s+/g, '_').slice(0, 50) || fallback;
}
// folder 안에서 겹치지 않는 파일 경로를 만듭니다. (이름이 같으면 (2), (3)...)
function uniqueDest(folder, base, ext) {
  let dest = path.join(folder, base + ext), num = 1;
  while (fs.existsSync(dest)) { num++; dest = path.join(folder, `${base}(${num})${ext}`); }
  return dest;
}
// 파일 이동 (다른 드라이브여도 동작하도록 실패하면 복사 후 삭제)
function moveFile(src, dest) {
  try { fs.renameSync(src, dest); }
  catch (e) { fs.copyFileSync(src, dest); fs.unlinkSync(src); }
}

// 지출 영수증 파일을 DB 폴더의 '지출영수증'에 복사하고, 상대 경로를 돌려줍니다.
ipcMain.handle('upload-receipt', async (e, expName, expDate) => {
  const r = await dialog.showOpenDialog(win, { filters: [{ name: 'Images/PDF', extensions: ['jpg', 'jpeg', 'png', 'gif', 'bmp', 'pdf', 'heic'] }], properties: ['openFile', 'multiSelections'] });
  if (r.canceled || !r.filePaths.length) return { ok: false };
  try {
    const destFolder = docsDir('receipts');
    const safeName = safeFilePart(expName, 'receipt');
    const dateStr = (expDate || localDate()).replace(/-/g, '');
    const results = [];
    for (const src of r.filePaths) {
      const ext = path.extname(src).toLowerCase();
      const dest = uniqueDest(destFolder, `${dateStr}_${safeName}`, ext);
      fs.copyFileSync(src, dest);
      results.push({ path: `${DOC_DIRS.receipts}/${path.basename(dest)}`, filename: path.basename(dest) });
    }
    return { ok: true, files: results };
  } catch (err) { return { ok: false, error: err.message }; }
});

// 지출 영수증 열기 (상대 경로)
ipcMain.handle('open-receipt', async (e, rel) => {
  try {
    const full = resolveInDbDir(rel);
    if (!fs.existsSync(full)) return { ok: false, error: `파일을 찾을 수 없습니다: ${rel}\nOneDrive 동기화가 끝났는지 확인하세요.` };
    const err = await shell.openPath(full);
    return err ? { ok: false, error: err } : { ok: true };
  } catch (err) { return { ok: false, error: err.message }; }
});

// 보관 폴더 열기: kind = 'receipts' | 'issued' | 'inbox'
ipcMain.handle('open-docs-folder', async (e, kind) => {
  try {
    if (!DOC_DIRS[kind]) return { ok: false, error: 'Unknown folder' };
    const err = await shell.openPath(docsDir(kind));
    return err ? { ok: false, error: err } : { ok: true };
  } catch (err) { return { ok: false, error: err.message }; }
});

ipcMain.handle('docs-folders', () => {
  const base = path.dirname(dbPath);
  return { ok: true, receipts: path.join(base, DOC_DIRS.receipts), issued: path.join(base, DOC_DIRS.issued), inbox: path.join(base, DOC_DIRS.inbox) };
});

// HTML을 숨겨진 창에서 그린 뒤 Letter 용지 PDF로 만듭니다. (인보이스)
async function renderHtmlToPdf(htmlContent) {
  const pdfWin = new BrowserWindow({ show: false, width: 800, height: 1100 });
  const tmpHtml = path.join(app.getPath('temp'), `doc_${Date.now()}.html`);
  fs.writeFileSync(tmpHtml, htmlContent, 'utf8');
  try {
    await pdfWin.loadFile(tmpHtml);
    await new Promise(r => setTimeout(r, 300));
    return await pdfWin.webContents.printToPDF({
      printBackground: true, pageSize: 'Letter',
      margins: { top: 0.4, bottom: 0.4, left: 0.4, right: 0.4 }
    });
  } finally {
    pdfWin.close();
    try { fs.unlinkSync(tmpHtml); } catch (e) { }
  }
}

async function savePdf(pdfData, defaultName) {
  // 기본 저장 위치는 DB 폴더의 '발행문서'입니다. (인보이스) (OneDrive에 함께 동기화)
  const r = await dialog.showSaveDialog(win, { defaultPath: path.join(docsDir('issued'), defaultName), filters: [{ name: 'PDF', extensions: ['pdf'] }] });
  if (r.canceled || !r.filePath) return { ok: false };
  fs.writeFileSync(r.filePath, pdfData);
  shell.openPath(r.filePath);
  return { ok: true, path: r.filePath };
}

// Generate Invoice PDF
ipcMain.handle('generate-invoice-pdf', async (e, htmlContent) => {
  try { return await savePdf(await renderHtmlToPdf(htmlContent), `Invoice_${localDate()}.pdf`); }
  catch (err) { return { ok: false, error: err.message }; }
});

// IPC: Export Tax Report to XLSX
ipcMain.handle('export-tax-xlsx', async (e, data) => {
  const r = await dialog.showSaveDialog({ title: 'Export Tax Report', defaultPath: `Tax_Report_${data.year}.xlsx`, filters: [{ name: 'Excel', extensions: ['xlsx'] }] });
  if (r.canceled) return { ok: false };
  try {
    const wb = XLSX.utils.book_new();

    // Sheet 1: Annual Summary
    const sumRows = [
      ['Tax Report — ' + data.year, '', '', ''],
      ['', '', '', ''],
      ['REVENUE (Before Tax)', '', '', ''],
      ['', 'CASH', 'E-Transfer', 'Total'],
      ['Subtotal', data.rev.cashSub, data.rev.etSub, data.rev.totalSub],
      ['GST', data.rev.cashGST, data.rev.etGST, data.rev.totalGST],
      ['PST', data.rev.cashPST, data.rev.etPST, data.rev.totalPST],
      ['HST', data.rev.cashHST, data.rev.etHST, data.rev.totalHST],
      ['Total Tax', data.rev.cashTax, data.rev.etTax, data.rev.totalTax],
      ['Revenue (After Tax)', data.rev.cashTotal, data.rev.etTotal, data.rev.grandTotal],
      ['', '', '', ''],
      ['EXPENSES (Before Tax)', '', '', ''],
      ['', '', '', 'Total'],
      ['Subtotal', '', '', data.exp.totalSub],
      ['GST', '', '', data.exp.totalGST],
      ['PST', '', '', data.exp.totalPST],
      ['HST', '', '', data.exp.totalHST],
      ['Total Tax', '', '', data.exp.totalTax],
      ['Expenses (After Tax)', '', '', data.exp.grandTotal],
      ['', '', '', ''],
      ['NET INCOME', '', '', ''],
      ['Revenue (After Tax) − Expenses (After Tax)', '', '', data.netIncome],
      ['', '', '', ''],
      ['TAX BALANCE', '', '', ''],
      ['HST Collected − HST Paid', '', '', data.taxBalance || (data.rev.totalHST - data.exp.totalHST)],
      ['', '', '', data.taxBalance >= 0 ? 'CRA에 납부' : 'CRA에서 환급'],
    ];
    const ws1 = XLSX.utils.aoa_to_sheet(sumRows);
    ws1['!cols'] = [{ wch: 38 }, { wch: 18 }, { wch: 18 }, { wch: 18 }];
    XLSX.utils.book_append_sheet(wb, ws1, 'Annual Summary');

    // Sheet 2: HST Breakdown
    const hstRows = [['HST Breakdown — ' + data.year], [''], ['Rate', 'GST %', 'PST %', 'HST %', 'Revenue Tax', 'Expense Tax']];
    for (const r of data.hstBreakdown) hstRows.push([r.label, r.gstRate, r.pstRate, r.hstRate, r.revTax, r.expTax]);
    const ws2 = XLSX.utils.aoa_to_sheet(hstRows);
    ws2['!cols'] = [{ wch: 20 }, { wch: 12 }, { wch: 12 }, { wch: 12 }, { wch: 16 }, { wch: 16 }];
    XLSX.utils.book_append_sheet(wb, ws2, 'HST Breakdown');

    // Sheet 3: Monthly Summary
    const moHead = ['Month', 'Rev (CASH)', 'Rev (E-Transfer)', 'Rev Subtotal', 'Rev GST', 'Rev PST', 'Rev HST', 'Rev Total', 'Orders', 'Exp Subtotal', 'Exp GST', 'Exp PST', 'Exp HST', 'Exp Total', 'Exp Count', 'Net Income'];
    const moRows = [['Monthly Summary — ' + data.year], [''], moHead];
    for (const m of data.monthly) moRows.push([m.month, m.revCash, m.revET, m.revSub, m.revGST, m.revPST, m.revHST, m.revTotal, m.orders, m.expSub, m.expGST, m.expPST, m.expHST, m.expTotal, m.expCnt, m.net]);
    moRows.push(['TOTAL', data.moTotal.revCash, data.moTotal.revET, data.moTotal.revSub, data.moTotal.revGST, data.moTotal.revPST, data.moTotal.revHST, data.moTotal.revTotal, data.moTotal.orders, data.moTotal.expSub, data.moTotal.expGST, data.moTotal.expPST, data.moTotal.expHST, data.moTotal.expTotal, data.moTotal.expCnt, data.moTotal.net]);
    const ws3 = XLSX.utils.aoa_to_sheet(moRows);
    ws3['!cols'] = moHead.map(() => ({ wch: 16 }));
    XLSX.utils.book_append_sheet(wb, ws3, 'Monthly Detail');

    // Sheet 4: Expense by Category
    const catRows = [['Expense by Category (T2125) — ' + data.year], [''], ['Category', 'Subtotal', 'GST', 'PST', 'HST', 'Total (incl. Tax)', 'Count']];
    for (const c of data.expCats) catRows.push([c.cat, c.sub, c.gst, c.pst, c.hst, c.total, c.cnt]);
    catRows.push(['TOTAL', data.exp.totalSub, data.exp.totalGST, data.exp.totalPST, data.exp.totalHST, data.exp.grandTotal, data.exp.totalCnt]);
    const ws4 = XLSX.utils.aoa_to_sheet(catRows);
    ws4['!cols'] = [{ wch: 30 }, { wch: 16 }, { wch: 12 }, { wch: 12 }, { wch: 12 }, { wch: 18 }, { wch: 8 }];
    XLSX.utils.book_append_sheet(wb, ws4, 'Expense by Category');

    XLSX.writeFile(wb, r.filePath);
    await shell.openPath(r.filePath);
    return { ok: true, path: r.filePath };
  } catch (err) { return { ok: false, error: err.message }; }
});

// ============================================================
// 영수증 자동 인식 (Azure Document Intelligence) → Expense 초안
// ============================================================
const crypto = require('crypto');
const { nativeImage } = require('electron');
const rai = require('./receipt-ai');
const IMG_EXT = ['.jpg', '.jpeg', '.png', '.bmp', '.tif', '.tiff', '.heic', '.heif', '.pdf'];
const PENDING_SUB = '대기중';

function getSetting(k, d = '') { const r = db.prepare('SELECT value FROM settings WHERE key=?').get(k); return r ? r.value : d; }
function setSetting(k, v) { db.prepare('INSERT INTO settings (key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(k, String(v)); }
const usageKey = () => `azure_di_usage_${localDate().slice(0, 7)}`;
function aiUsage() { return { month: localDate().slice(0, 7), count: Number(getSetting(usageKey(), '0')) || 0, limit: rai.FREE_MONTHLY_LIMIT }; }

ipcMain.handle('ai-settings-get', () => svcCall(() => ({
  ok: true, endpoint: getSetting('azure_di_endpoint'), hasKey: !!getSetting('azure_di_key'), usage: aiUsage()
})));
ipcMain.handle('ai-settings-save', (e, endpoint, key) => svcCall(() => {
  setSetting('azure_di_endpoint', endpoint ? rai.normalizeEndpoint(endpoint) : '');
  if (key) setSetting('azure_di_key', String(key).trim());
  return { ok: true };
}));
ipcMain.handle('ai-test', async (e, endpoint, key) => {
  try {
    return await rai.testConnection(net.fetch, endpoint || getSetting('azure_di_endpoint'), (key || getSetting('azure_di_key')).trim());
  } catch (err) { return { ok: false, error: err.message }; }
});

// Azure로 보낼 이미지 준비: 4MB를 넘거나 너무 크면 줄여서 JPEG로 보냅니다. (원본 파일은 그대로 보관)
function prepareUpload(buf, ext) {
  if (ext === '.pdf' || ext === '.heic' || ext === '.heif' || ext === '.tif' || ext === '.tiff') return buf;
  const img = nativeImage.createFromBuffer(buf);
  if (img.isEmpty()) return buf;
  const { width, height } = img.getSize();
  const maxDim = Math.max(width, height);
  if (buf.length <= 3.5 * 1024 * 1024 && maxDim <= 3000) return buf;
  const scale = Math.min(1, 2400 / maxDim);
  let out = img.resize({ width: Math.round(width * scale), height: Math.round(height * scale), quality: 'best' }).toJPEG(85);
  if (out.length > rai.MAX_UPLOAD_BYTES) out = img.resize({ width: Math.round(width * scale * 0.7), quality: 'good' }).toJPEG(75);
  return out;
}

function sendProgress(p) { if (win && !win.isDestroyed()) win.webContents.send('ai-progress', p); }

// 이전에 같은 가맹점으로 저장한 지출 이름을 찾아 기본값으로 씁니다. (예: H-Mart → 식자재)
function suggestName(merchant) {
  if (!merchant) return '';
  const r = db.prepare("SELECT name FROM expenses WHERE note LIKE ? ORDER BY id DESC LIMIT 1").get(`%가맹점: ${merchant}%`);
  return r ? r.name : merchant;
}

// 파일 하나 처리: 대기 폴더로 옮기고, Azure로 인식하고, 초안을 만듭니다.
async function processReceiptFile(src, moveOriginal) {
  const ext = path.extname(src).toLowerCase();
  const buf = fs.readFileSync(src);
  const hash = crypto.createHash('sha1').update(buf).digest('hex');
  // 예전에 '제외'한 사진을 다시 올리면 새로 인식합니다. (저장했거나 확인 대기 중인 사진만 중복으로 봅니다)
  db.prepare("DELETE FROM expense_drafts WHERE file_hash=? AND status='discarded'").run(hash);
  if (db.prepare('SELECT id FROM expense_drafts WHERE file_hash=?').get(hash)) {
    if (moveOriginal) { const dup = path.join(docsDir('inbox'), '처리됨'); fs.mkdirSync(dup, { recursive: true }); moveFile(src, uniqueDest(dup, path.basename(src, ext), ext)); }
    return { skipped: 'duplicate' };
  }
  const pendingDir = path.join(docsDir('receipts'), PENDING_SUB);
  fs.mkdirSync(pendingDir, { recursive: true });
  const dest = uniqueDest(pendingDir, `${localStamp()}_${safeFilePart(path.basename(src, ext), 'receipt')}`, ext);
  if (moveOriginal) moveFile(src, dest); else fs.copyFileSync(src, dest);
  const rel = `${DOC_DIRS.receipts}/${PENDING_SUB}/${path.basename(dest)}`;
  const draftId = Number(db.prepare('INSERT INTO expense_drafts (file_rel,file_hash,source_name,date) VALUES (?,?,?,?)')
    .run(rel, hash, path.basename(src), localDate()).lastInsertRowid);
  try {
    const u = aiUsage();
    if (u.count >= u.limit) throw new Error(`이번 달 무료 한도(${u.limit}장)를 모두 사용했습니다. 다음 달에 다시 시도하거나 직접 입력하세요.`);
    const upload = prepareUpload(buf, ext);
    setSetting(usageKey(), u.count + 1);
    const result = await rai.analyzeReceipt(net.fetch, getSetting('azure_di_endpoint'), getSetting('azure_di_key'), upload);
    const p = rai.parseReceiptResult(result, localDate());
    db.prepare('UPDATE expense_drafts SET merchant=?,name=?,date=?,subtotal=?,tax=?,total=?,hst_rate=?,warnings=?,items_json=? WHERE id=?')
      .run(p.merchant, suggestName(p.merchant), p.date, p.subtotal, p.tax, p.total, p.hstRate, p.warnings.join('\n'), JSON.stringify(p.items || []), draftId);
    return { draftId };
  } catch (err) {
    db.prepare('UPDATE expense_drafts SET error=? WHERE id=?').run(err.message, draftId);
    return { draftId, error: err.message };
  }
}

async function processReceiptFiles(files, moveOriginal) {
  if (!getSetting('azure_di_endpoint') || !getSetting('azure_di_key')) throw new Error('Company Info에서 Azure 엔드포인트와 키를 먼저 저장하세요.');
  const res = { processed: 0, duplicates: 0, errors: 0 };
  for (let i = 0; i < files.length; i++) {
    sendProgress({ done: i, total: files.length, current: path.basename(files[i]) });
    const r = await processReceiptFile(files[i], moveOriginal);
    if (r.skipped) res.duplicates++; else if (r.error) { res.errors++; res.processed++; } else res.processed++;
  }
  sendProgress({ done: files.length, total: files.length, current: '' });
  return { ok: true, ...res };
}

ipcMain.handle('ai-import-files', async () => {
  try {
    const r = await dialog.showOpenDialog(win, { filters: [{ name: 'Receipts', extensions: IMG_EXT.map(x => x.slice(1)) }], properties: ['openFile', 'multiSelections'] });
    if (r.canceled || !r.filePaths.length) return { ok: false, error: 'Cancelled' };
    return await processReceiptFiles(r.filePaths, false);
  } catch (err) { return { ok: false, error: err.message }; }
});

// 받은편지함 폴더(휴대폰 OneDrive 스캔 저장 위치)의 새 파일을 처리합니다. 처리한 파일은 '지출영수증/대기중'으로 옮깁니다.
ipcMain.handle('ai-import-inbox', async () => {
  try {
    const inbox = docsDir('inbox');
    const files = fs.readdirSync(inbox).map(f => path.join(inbox, f))
      .filter(f => fs.statSync(f).isFile() && IMG_EXT.includes(path.extname(f).toLowerCase()));
    if (!files.length) return { ok: true, processed: 0, duplicates: 0, errors: 0, empty: true };
    return await processReceiptFiles(files, true);
  } catch (err) { return { ok: false, error: err.message }; }
});

ipcMain.handle('ai-inbox-count', () => svcCall(() => {
  const inbox = docsDir('inbox');
  const n = fs.readdirSync(inbox).filter(f => IMG_EXT.includes(path.extname(f).toLowerCase()) && fs.statSync(path.join(inbox, f)).isFile()).length;
  const pending = db.prepare("SELECT COUNT(*) c FROM expense_drafts WHERE status='pending'").get().c;
  return { ok: true, inbox: n, pending };
}));

ipcMain.handle('ai-drafts-list', () => svcCall(() => {
  const rows = db.prepare("SELECT * FROM expense_drafts WHERE status='pending' ORDER BY id").all();
  for (const r of rows) {
    r.thumb = '';
    try {
      const full = resolveInDbDir(r.file_rel);
      const img = nativeImage.createFromPath(full);
      if (!img.isEmpty()) r.thumb = img.resize({ width: 220 }).toDataURL();
    } catch (e) { }
  }
  return { ok: true, drafts: rows };
}));

// 초안 저장 → Expense 생성. 영수증 파일은 '지출영수증/날짜_이름.확장자'로 옮겨 연결합니다.
ipcMain.handle('ai-draft-save', (e, id, d) => svcCall(() => {
  const dr = db.prepare("SELECT * FROM expense_drafts WHERE id=? AND status='pending'").get(id);
  if (!dr) throw new Error('이미 처리된 항목입니다.');
  const name = String(d.name || '').trim();
  if (!name) throw new Error('Expense Name을 입력하세요.');
  if (!d.date) throw new Error('날짜를 입력하세요.');
  const amount = Math.round((Number(d.amount) || 0) * 100) / 100;
  const rate = Number(d.hstRate) || 0;
  const tax = Math.round((Number(d.tax) || 0) * 100) / 100;
  // 품목 라인: 화면에서 고친 값을 받아 HST를 과세 라인 비율로 다시 나눕니다. (합계가 영수증 HST와 같아지도록)
  const lines = rai.allocateTax((Array.isArray(d.items) ? d.items : [])
    .map(i => ({ description: String(i.description || '').trim().slice(0, 200), qty: Number(i.qty) || 1, unitPrice: Number(i.unitPrice) || 0, amount: Math.round((Number(i.amount) || 0) * 100) / 100, taxable: !!i.taxable }))
    .filter(i => i.description || i.amount), tax);
  const src = resolveInDbDir(dr.file_rel);
  const ext = path.extname(src).toLowerCase();
  const dest = uniqueDest(docsDir('receipts'), `${String(d.date).replace(/-/g, '')}_${safeFilePart(name, 'receipt')}`, ext);
  const rel = `${DOC_DIRS.receipts}/${path.basename(dest)}`;
  let expenseId;
  db.transaction(() => {
    expenseId = Number(db.prepare("INSERT INTO expenses (name,amount,date,note,receipt_path,tax_gst,tax_pst,tax_hst,tax_gst_rate,tax_pst_rate,tax_hst_rate) VALUES (?,?,?,?,?,0,0,?,0,0,?)")
      .run(name, amount, d.date, d.note || '', rel, tax, rate).lastInsertRowid);
    const insItem = db.prepare('INSERT INTO expense_items (expense_id,line_no,description,qty,unit_price,amount,taxable,hst) VALUES (?,?,?,?,?,?,?,?)');
    lines.forEach((l, i) => insItem.run(expenseId, i + 1, l.description, l.qty, l.unitPrice, l.amount, l.taxable ? 1 : 0, l.hst));
    db.prepare("UPDATE expense_drafts SET status='saved',expense_id=?,file_rel=? WHERE id=?").run(expenseId, rel, id);
    if (fs.existsSync(src)) moveFile(src, dest); // 파일 이동이 실패하면 트랜잭션 전체가 취소됩니다.
  })();
  return { ok: true, expenseId };
}));

// Expense의 품목 라인 조회
ipcMain.handle('expense-items', (e, expenseId) => svcCall(() => ({
  ok: true, items: db.prepare('SELECT * FROM expense_items WHERE expense_id=? ORDER BY line_no,id').all(expenseId)
})));

// 초안 제외: 파일은 지우지 않고 받은편지함의 '제외됨' 폴더로 옮깁니다.
ipcMain.handle('ai-draft-discard', (e, id) => svcCall(() => {
  const dr = db.prepare("SELECT * FROM expense_drafts WHERE id=? AND status='pending'").get(id);
  if (!dr) return { ok: true };
  const src = resolveInDbDir(dr.file_rel);
  const dir = path.join(docsDir('inbox'), '제외됨'); fs.mkdirSync(dir, { recursive: true });
  const ext = path.extname(src);
  const dest = uniqueDest(dir, path.basename(src, ext), ext);
  if (fs.existsSync(src)) moveFile(src, dest);
  db.prepare("UPDATE expense_drafts SET status='discarded',file_rel=? WHERE id=?").run(`${DOC_DIRS.inbox}/제외됨/${path.basename(dest)}`, id);
  return { ok: true };
}));

ipcMain.handle('ai-draft-open', async (e, id) => {
  try {
    const dr = db.prepare('SELECT file_rel FROM expense_drafts WHERE id=?').get(id);
    if (!dr) return { ok: false, error: 'Not found' };
    const err = await shell.openPath(resolveInDbDir(dr.file_rel));
    return err ? { ok: false, error: err } : { ok: true };
  } catch (err) { return { ok: false, error: err.message }; }
});

// ============================================================
// GOOGLE MAPS API (Geocoding + Directions)
// ============================================================
const { net } = require('electron');
ipcMain.handle('gmap-geocode', async (e, address) => {
  const ci = db.prepare("SELECT gmap_api_key FROM company_info WHERE id=1").get();
  if (!ci || !ci.gmap_api_key) return { ok: false, error: 'No Google Maps API key' };
  return new Promise((resolve) => {
    const url = `https://maps.googleapis.com/maps/api/geocode/json?address=${encodeURIComponent(address)}&key=${ci.gmap_api_key}`;
    const request = net.request(url);
    let body = '';
    request.on('response', (response) => {
      response.on('data', (chunk) => { body += chunk.toString(); });
      response.on('end', () => {
        try {
          const data = JSON.parse(body);
          if (data.status === 'OK' && data.results.length > 0) {
            const loc = data.results[0].geometry.location;
            resolve({ ok: true, lat: loc.lat, lng: loc.lng, formatted: data.results[0].formatted_address });
          } else {
            resolve({ ok: false, error: data.status + ': ' + (data.error_message || 'No results') });
          }
        } catch (err) { resolve({ ok: false, error: err.message }); }
      });
    });
    request.on('error', (err) => { resolve({ ok: false, error: err.message }); });
    request.end();
  });
});

ipcMain.handle('gmap-directions', async (e, origin, destination, waypoints) => {
  const ci = db.prepare("SELECT gmap_api_key FROM company_info WHERE id=1").get();
  if (!ci || !ci.gmap_api_key) return { ok: false, error: 'No Google Maps API key' };
  return new Promise((resolve) => {
    let url = `https://maps.googleapis.com/maps/api/directions/json?origin=${encodeURIComponent(origin)}&destination=${encodeURIComponent(destination)}&key=${ci.gmap_api_key}`;
    if (waypoints && waypoints.length > 0) {
      url += `&waypoints=optimize:true|${waypoints.map(w => encodeURIComponent(w)).join('|')}`;
    }
    const request = net.request(url);
    let body = '';
    request.on('response', (response) => {
      response.on('data', (chunk) => { body += chunk.toString(); });
      response.on('end', () => {
        try {
          const data = JSON.parse(body);
          if (data.status === 'OK' && data.routes.length > 0) {
            const route = data.routes[0];
            const legs = route.legs;
            let totalDist = 0, totalTime = 0;
            for (const leg of legs) { totalDist += leg.distance.value; totalTime += leg.duration.value; }
            resolve({
              ok: true,
              totalDistance: totalDist,
              totalDistanceText: (totalDist / 1000).toFixed(1) + ' km',
              totalDuration: totalTime,
              totalDurationText: Math.ceil(totalTime / 60) + ' min',
              waypointOrder: route.waypoint_order || [],
              legs: legs.map(l => ({ distance: l.distance.text, duration: l.duration.text, start: l.start_address, end: l.end_address }))
            });
          } else {
            resolve({ ok: false, error: data.status + ': ' + (data.error_message || 'No route') });
          }
        } catch (err) { resolve({ ok: false, error: err.message }); }
      });
    });
    request.on('error', (err) => { resolve({ ok: false, error: err.message }); });
    request.end();
  });
});

// ---- Auto-Update ----
let updState = 'idle';   // idle | checking | available | downloading | downloaded
let updManual = false;   // 사용자가 직접 '업데이트 확인'을 눌렀는지
function sendUpdate(payload) { if (win && !win.isDestroyed()) win.webContents.send('update-status', payload); }
function checkForUpdates(manual) {
  updManual = !!manual;
  // npm start로 실행한 개발 모드에서는 업데이트를 확인할 수 없습니다. (설치본에서만 동작)
  if (!app.isPackaged) { if (manual) sendUpdate({ state: 'dev', version: app.getVersion() }); return; }
  if (updState === 'downloading' || updState === 'downloaded') {
    if (manual && updState === 'downloaded') sendUpdate({ state: 'downloaded' });
    return;
  }
  updState = 'checking';
  if (manual) sendUpdate({ state: 'checking' });
  autoUpdater.checkForUpdates().catch(() => { /* error 이벤트에서 처리 */ });
}

ipcMain.handle('update-check', () => { checkForUpdates(true); return { ok: true }; });
ipcMain.handle('update-download', () => {
  if (updState === 'downloading' || updState === 'downloaded') return { ok: true };
  updState = 'downloading';
  sendUpdate({ state: 'downloading', percent: 0 });
  autoUpdater.downloadUpdate().catch(() => { /* error 이벤트에서 처리 */ });
  return { ok: true };
});
ipcMain.handle('update-install', () => {
  // 설치 전에 DB를 닫고 lock을 해제합니다. (will-quit에서도 처리하지만 먼저 정리)
  try { autoBackup(); } catch (e) { }
  setTimeout(() => autoUpdater.quitAndInstall(false, true), 300);
  return { ok: true };
});
ipcMain.handle('update-open-notes', (e, version) => {
  const v = String(version || '').replace(/[^0-9.]/g, '');
  shell.openExternal(`https://github.com/3000s2/gyeongyang-baksa/releases${v ? '/tag/v' + v : ''}`);
  return { ok: true };
});

ipcMain.handle('get-app-version', () => {
  return { version: app.getVersion() };
});

// ---- DB 위치 (OneDrive) IPC ----
ipcMain.handle('db-location-info', () => {
  const od = loc.detectOneDrive();
  const dir = path.dirname(dbPath);
  return {
    ok: true,
    path: dbPath,
    dir,
    isDefault: path.resolve(dir) === path.resolve(userDataDir),
    inOneDrive: loc.isInsideOneDrive(dir),
    oneDrive: od,
    suggested: od ? path.join(od, loc.ONEDRIVE_SUBFOLDER) : null,
    conflicts: loc.findConflictCopies(dir)
  };
});

ipcMain.handle('db-change-location', async (e, mode) => {
  try {
    let dir = null;
    if (mode === 'local') dir = userDataDir;
    else if (mode === 'onedrive') {
      const od = loc.detectOneDrive();
      if (!od) return { ok: false, error: 'OneDrive 폴더를 찾을 수 없습니다.' };
      dir = path.join(od, loc.ONEDRIVE_SUBFOLDER);
    } else {
      const od = loc.detectOneDrive();
      const f = await dialog.showOpenDialog(win, { defaultPath: od || undefined, properties: ['openDirectory', 'createDirectory'] });
      if (f.canceled || !f.filePaths.length) return { ok: false, error: 'Cancelled' };
      dir = f.filePaths[0];
    }
    const r = await moveDbTo(dir, win);
    if (r.ok) autoBackup();
    return r;
  } catch (err) {
    // 실패하면 기존 위치의 DB를 다시 엽니다.
    if (!db) { try { initDB(); startLock(); } catch (_) { } }
    return { ok: false, error: err.message };
  }
});

// 창을 닫을 때와 메뉴의 종료(Ctrl+Q)로 끝낼 때 모두 lock을 해제하고 DB를 닫습니다.
function shutdownDB() {
  stopLock();
  loc.releaseLock(dbPath);
  if (db) { try { db.close(); } catch (_) { } db = null; }
}
app.on('will-quit', shutdownDB);
app.on('window-all-closed', () => {
  shutdownDB();
  if (process.platform !== 'darwin') app.quit();
});
