const { app, BrowserWindow, ipcMain, dialog, shell, Menu, net, nativeImage } = require('electron');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const XLSX = require('xlsx');
const { autoUpdater } = require('electron-updater');
const cloud = require('./cloud');
const sync = require('./sync');
const svc = require('./po-service');
const rai = require('./receipt-ai');

let win;
const userDataDir = app.getPath('userData');
const CACHE_DIR = path.join(userDataDir, 'receipt-cache'); // 내려받은 영수증 사진 (열어 보기용 임시 보관)

// 로컬 시간 기준 날짜/시각 (toISOString은 UTC라서 토론토 저녁에는 날짜가 하루 밀립니다)
function localStamp(d = new Date()) {
  const p = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}-${p(d.getMinutes())}-${p(d.getSeconds())}`;
}
function localDate(d = new Date()) { return localStamp(d).slice(0, 10); }
const withTimeout = (p, ms) => Promise.race([Promise.resolve(p).catch(() => { }), new Promise(r => setTimeout(r, ms))]);

// 로그인 전에는 DB가 없습니다. DB가 필요한 요청은 여기서 확인합니다.
function needDb() {
  const d = cloud.getDb();
  if (!d) throw new Error('로그인이 필요합니다.');
  return d;
}
function needOnline() {
  if (cloud.getMode() !== 'online') throw new Error('오프라인 보기 전용입니다. 인터넷이 연결되면 다시 시도하세요.');
  return needDb();
}
// 오류를 { ok:false, error }로 바꿔서 화면에 돌려줍니다.
const svcCall = async fn => { try { return await fn(); } catch (err) { return { ok: false, error: friendlyError(err) }; } };
function friendlyError(err) {
  const m = String((err && err.message) || err);
  if (cloud.isNetworkError(err) || /Connection terminated|connect ETIMEDOUT|ECONNRESET/i.test(m)) return '인터넷 연결이 끊겼거나 Supabase에 접속할 수 없습니다. 연결을 확인한 뒤 다시 시도하세요.\n(' + m + ')';
  return m;
}

app.whenReady().then(async () => {
  win = new BrowserWindow({
    width: 1400, height: 900,
    title: '나만의 경영박사',
    icon: path.join(__dirname, '../src/icon.ico'),
    webPreferences: { preload: path.join(__dirname, 'preload.js') }
  });
  win.loadFile(path.join(__dirname, '../src/index.html'));
  // Windows에서 파일 선택 창 같은 대화상자가 닫힌 뒤 입력칸에 글자가 안 들어가는 문제를 막기 위해,
  // 창이 다시 활성화될 때마다 화면(webContents)에 키보드 포커스를 돌려줍니다.
  win.on('focus', () => { if (!win.isDestroyed()) win.webContents.focus(); });
  // 창을 닫을 때 마지막 백업을 한 번 합니다. (최대 20초)
  win.on('close', (e) => {
    if (closingAfterBackup || cloud.getMode() !== 'online') return;
    e.preventDefault();
    closingAfterBackup = true;
    sendBackupStatus({ state: 'closing' });
    withTimeout(backupNow('quit'), 20000).finally(() => { if (!win.isDestroyed()) win.close(); });
  });

  // ---- Menu Bar ----
  const menuTemplate = [
    {
      label: '파일 (File)',
      submenu: [
        { label: '💾 지금 백업', click: () => { win.webContents.send('menu-action', 'backup'); } },
        { label: '🗂 백업 · 연결 설정', click: () => { win.webContents.send('menu-action', 'settings'); } },
        { type: 'separator' },
        { label: '로그아웃', click: () => { win.webContents.send('menu-action', 'logout'); } },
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

  // 30분마다 로컬 백업 (온라인일 때만)
  setInterval(() => { backupNow('auto').catch(() => { }); }, 30 * 60 * 1000);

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

// ============================================================
// 화면의 SQL 실행 (app.js). 로그인 전이거나 오프라인이면 오류를 돌려줍니다.
// ============================================================
ipcMain.handle('db-query', async (e, sql, p = []) => {
  try { return { ok: true, data: await needDb().query(sql, p) }; }
  catch (err) { return { ok: false, error: friendlyError(err), data: [] }; }
});

ipcMain.handle('db-run', async (e, sql, p = []) => {
  try {
    const r = await needDb().run(sql, p);
    return { ok: true, changes: r.changes, rows: r.rows };
  } catch (err) { return { ok: false, error: friendlyError(err) }; }
});

// 여러 단계 저장 작업 (트랜잭션). 오류는 { ok:false, error }로 돌려줍니다.
ipcMain.handle('po-save', (e, data) => svcCall(() => svc.savePO(needDb(), data)));
ipcMain.handle('po-delete', (e, id) => svcCall(() => svc.deletePO(needDb(), id)));
ipcMain.handle('payment-add', (e, poId, amount, date, note) => svcCall(() => svc.addPayment(needDb(), poId, amount, date, note)));
ipcMain.handle('payment-delete', (e, poId, logId) => svcCall(() => svc.deletePayment(needDb(), poId, logId)));
ipcMain.handle('customer-peek-id', (e, type) => svcCall(async () => ({ ok: true, custId: await svc.peekCustId(needDb(), type) })));
ipcMain.handle('customer-add', (e, data) => svcCall(() => svc.addCustomer(needDb(), data)));
ipcMain.handle('material-adjust', (e, id, type, qty) => svcCall(() => svc.adjustMaterial(needDb(), id, type, qty)));


// ============================================================
// 영수증 사진 (Supabase Storage)
// DB에는 Storage 경로(예: 2026/12/20261215_식자재_ab12cd.jpg)를 저장합니다. 여러 장이면 '|'로 이어 붙입니다.
// ============================================================
const IMG_EXT = ['.jpg', '.jpeg', '.png', '.gif', '.bmp', '.tif', '.tiff', '.heic', '.heif', '.pdf'];

// Storage 경로가 우리 형식인지 확인합니다. (폴더 밖을 가리키는 경로 거부)
function checkStoragePath(p) {
  const s = String(p || '');
  if (!s || s.includes('..') || s.startsWith('/') || s.includes('\\')) throw new Error('잘못된 영수증 경로입니다.');
  return s;
}
const cachePath = p => path.join(CACHE_DIR, ...checkStoragePath(p).split('/'));
const backupPhotoPath = p => path.join(cloud.backupDir(), 'receipts', ...checkStoragePath(p).split('/'));

// 사진이 크면 줄여서 JPEG로 바꿉니다. (Storage 용량 1GB 절약 + Azure 4MB 제한)
// PDF, HEIC, TIFF는 그대로 둡니다.
function shrinkImage(buf, ext) {
  if (['.pdf', '.heic', '.heif', '.tif', '.tiff', '.gif'].includes(ext)) return { buf, ext };
  const img = nativeImage.createFromBuffer(buf);
  if (img.isEmpty()) return { buf, ext };
  const { width, height } = img.getSize();
  const maxDim = Math.max(width, height);
  if (buf.length <= 1.5 * 1024 * 1024 && maxDim <= 2400) return { buf, ext };
  const scale = Math.min(1, 2400 / maxDim);
  let out = img.resize({ width: Math.round(width * scale), height: Math.round(height * scale), quality: 'best' }).toJPEG(85);
  if (out.length > rai.MAX_UPLOAD_BYTES) out = img.resize({ width: Math.round(width * scale * 0.7), quality: 'good' }).toJPEG(75);
  return { buf: out, ext: '.jpg' };
}

// 파일 하나를 줄여서 Storage에 올리고, 열어 보기용 캐시에도 저장합니다.
async function uploadReceiptFile(src, name, date) {
  const { buf, ext } = shrinkImage(fs.readFileSync(src), path.extname(src).toLowerCase());
  const sp = cloud.storagePathFor(name, ext, date);
  await cloud.uploadBuffer(sp, buf, ext);
  try { fs.mkdirSync(path.dirname(cachePath(sp)), { recursive: true }); fs.writeFileSync(cachePath(sp), buf); } catch (_) { }
  return { path: sp, buf, ext };
}

// Expense에 영수증 첨부: 파일을 골라 바로 올립니다.
ipcMain.handle('upload-receipt', async (e, expName, expDate) => {
  try { needOnline(); } catch (err) { return { ok: false, error: err.message }; }
  const r = await dialog.showOpenDialog(win, { filters: [{ name: 'Images/PDF', extensions: IMG_EXT.map(x => x.slice(1)) }], properties: ['openFile', 'multiSelections'] });
  if (r.canceled || !r.filePaths.length) return { ok: false };
  try {
    const files = [];
    for (const src of r.filePaths) {
      const u = await uploadReceiptFile(src, expName, expDate || localDate());
      files.push({ path: u.path, filename: path.basename(src) });
    }
    return { ok: true, files };
  } catch (err) { return { ok: false, error: friendlyError(err) }; }
});

// 영수증 사진의 로컬 파일 위치를 찾습니다: 캐시 → 백업 폴더 → (온라인이면) 내려받기
async function localReceipt(p) {
  for (const f of [cachePath(p), backupPhotoPath(p)]) { try { if (fs.statSync(f).isFile()) return f; } catch (_) { } }
  if (cloud.getMode() !== 'online') throw new Error('이 사진은 로컬 백업에 없습니다. 인터넷이 연결되면 다시 시도하세요.');
  return cloud.downloadToFile(p, cachePath(p));
}

ipcMain.handle('open-receipt', async (e, p) => {
  try {
    const f = await localReceipt(p);
    const err = await shell.openPath(f);
    return err ? { ok: false, error: err } : { ok: true };
  } catch (err) { return { ok: false, error: friendlyError(err) }; }
});

// ============================================================
// 영수증 자동 인식 (Azure Document Intelligence) → Expense 초안
// 초안(expense_drafts)과 사진은 Supabase에 저장되므로 다른 컴퓨터에서도 이어서 확인할 수 있습니다.
// ============================================================
async function getSetting(k, d = '') { const r = await needDb().one('SELECT value FROM settings WHERE key=?', [k]); return r ? r.value : d; }
async function setSetting(k, v) { await needOnline().run('INSERT INTO settings (key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value', [k, String(v)]); }
const usageKey = () => `azure_di_usage_${localDate().slice(0, 7)}`;
async function aiUsage() { return { month: localDate().slice(0, 7), count: Number(await getSetting(usageKey(), '0')) || 0, limit: rai.FREE_MONTHLY_LIMIT }; }
// 사용량은 여러 컴퓨터에서 동시에 늘 수 있으므로 DB 안에서 1을 더합니다.
async function bumpUsage() {
  await needOnline().run("INSERT INTO settings (key,value) VALUES (?, '1') ON CONFLICT(key) DO UPDATE SET value=CAST(CAST(settings.value AS INTEGER)+1 AS TEXT)", [usageKey()]);
}

ipcMain.handle('ai-settings-get', () => svcCall(async () => ({
  ok: true, endpoint: await getSetting('azure_di_endpoint'), hasKey: !!(await getSetting('azure_di_key')), usage: await aiUsage()
})));
ipcMain.handle('ai-settings-save', (e, endpoint, key) => svcCall(async () => {
  await setSetting('azure_di_endpoint', endpoint ? rai.normalizeEndpoint(endpoint) : '');
  if (key) await setSetting('azure_di_key', String(key).trim());
  return { ok: true };
}));
ipcMain.handle('ai-test', async (e, endpoint, key) => {
  try {
    return await rai.testConnection(net.fetch, endpoint || await getSetting('azure_di_endpoint'), (key || await getSetting('azure_di_key')).trim());
  } catch (err) { return { ok: false, error: friendlyError(err) }; }
});

function sendProgress(p) { if (win && !win.isDestroyed()) win.webContents.send('ai-progress', p); }

// 이전에 같은 가맹점으로 저장한 지출 이름을 찾아 기본값으로 씁니다. (예: H-Mart → 식자재)
async function suggestName(merchant) {
  if (!merchant) return '';
  const r = await needDb().one("SELECT name FROM expenses WHERE note LIKE ? ORDER BY id DESC LIMIT 1", [`%가맹점: ${merchant}%`]);
  return r ? r.name : merchant;
}

// 파일 하나 처리: Storage에 올리고, Azure로 인식하고, 초안을 만듭니다.
async function processReceiptFile(src) {
  const db = needOnline();
  const orig = fs.readFileSync(src);
  const hash = crypto.createHash('sha1').update(orig).digest('hex');
  if (await db.one('SELECT id FROM expense_drafts WHERE file_hash=?', [hash])) return { skipped: 'duplicate' };
  const u = await uploadReceiptFile(src, path.basename(src, path.extname(src)), localDate());
  let draftId;
  try {
    draftId = (await db.one('INSERT INTO expense_drafts (file_rel,file_hash,source_name,date,created_by) VALUES (?,?,?,?,?) RETURNING id',
      [u.path, hash, path.basename(src), localDate(), (cloud.getUser() || {}).email || ''])).id;
  } catch (err) {
    await cloud.removeObjects([u.path]).catch(() => { });
    if (/duplicate key|unique/i.test(err.message)) return { skipped: 'duplicate' }; // 다른 컴퓨터에서 같은 사진을 동시에 올린 경우
    throw err;
  }
  try {
    const usage = await aiUsage();
    if (usage.count >= usage.limit) throw new Error(`이번 달 무료 한도(${usage.limit}장)를 모두 사용했습니다. 다음 달에 다시 시도하거나 직접 입력하세요.`);
    await bumpUsage();
    const result = await rai.analyzeReceipt(net.fetch, await getSetting('azure_di_endpoint'), await getSetting('azure_di_key'), u.buf);
    const p = rai.parseReceiptResult(result, localDate());
    await db.run('UPDATE expense_drafts SET merchant=?,name=?,date=?,subtotal=?,tax=?,total=?,hst_rate=?,warnings=?,items_json=? WHERE id=?',
      [p.merchant, await suggestName(p.merchant), p.date, p.subtotal, p.tax, p.total, p.hstRate, p.warnings.join('\n'), JSON.stringify(p.items || []), draftId]);
    return { draftId };
  } catch (err) {
    await db.run('UPDATE expense_drafts SET error=? WHERE id=?', [friendlyError(err), draftId]).catch(() => { });
    return { draftId, error: err.message };
  }
}

ipcMain.handle('ai-import-files', async () => {
  try {
    needOnline();
    if (!(await getSetting('azure_di_endpoint')) || !(await getSetting('azure_di_key'))) throw new Error('Company Info에서 Azure 엔드포인트와 키를 먼저 저장하세요.');
    const r = await dialog.showOpenDialog(win, { filters: [{ name: 'Receipts', extensions: IMG_EXT.filter(x => x !== '.gif').map(x => x.slice(1)) }], properties: ['openFile', 'multiSelections'] });
    if (r.canceled || !r.filePaths.length) return { ok: false, error: 'Cancelled' };
    const res = { processed: 0, duplicates: 0, errors: 0 };
    for (let i = 0; i < r.filePaths.length; i++) {
      sendProgress({ done: i, total: r.filePaths.length, current: path.basename(r.filePaths[i]) });
      const x = await processReceiptFile(r.filePaths[i]);
      if (x.skipped) res.duplicates++; else { res.processed++; if (x.error) res.errors++; }
    }
    sendProgress({ done: r.filePaths.length, total: r.filePaths.length, current: '' });
    return { ok: true, ...res };
  } catch (err) { sendProgress({ done: 1, total: 1, current: '' }); return { ok: false, error: friendlyError(err) }; }
});

ipcMain.handle('ai-pending-count', () => svcCall(async () => ({
  ok: true, pending: Number((await needDb().one("SELECT COUNT(*) AS c FROM expense_drafts WHERE status='pending'")).c) || 0
})));

ipcMain.handle('ai-drafts-list', () => svcCall(async () => {
  const rows = await needDb().query("SELECT * FROM expense_drafts WHERE status='pending' ORDER BY id");
  for (const r of rows) {
    r.thumb = '';
    try {
      const img = nativeImage.createFromPath(await localReceipt(r.file_rel));
      if (!img.isEmpty()) r.thumb = img.resize({ width: 220 }).toDataURL();
    } catch (e) { }
  }
  return { ok: true, drafts: rows };
}));

// 초안 저장 → Expense 생성 (DB 함수 save_receipt_draft가 한 번에 처리합니다)
ipcMain.handle('ai-draft-save', (e, id, d) => svcCall(async () => {
  const tax = Math.round((Number(d.tax) || 0) * 100) / 100;
  // 품목 라인: 화면에서 고친 값을 받아 HST를 과세 라인 비율로 다시 나눕니다. (합계가 영수증 HST와 같아지도록)
  const lines = rai.allocateTax((Array.isArray(d.items) ? d.items : [])
    .map(i => ({ description: String(i.description || '').trim().slice(0, 200), qty: Number(i.qty) || 1, unitPrice: Number(i.unitPrice) || 0, amount: Math.round((Number(i.amount) || 0) * 100) / 100, taxable: !!i.taxable }))
    .filter(i => i.description || i.amount), tax);
  const items = lines.map(l => ({ description: l.description, qty: l.qty, unit_price: l.unitPrice, amount: l.amount, taxable: l.taxable ? 1 : 0, hst: l.hst }));
  const r = await needOnline().one('SELECT save_receipt_draft(?,?,?,?,?,?,?,CAST(? AS JSONB)) AS expense_id',
    [id, String(d.name || '').trim(), d.date || '', Math.round((Number(d.amount) || 0) * 100) / 100, Number(d.hstRate) || 0, tax, d.note || '', JSON.stringify(items)]);
  return { ok: true, expenseId: Number(r.expense_id) };
}));

// Expense의 품목 라인 조회
ipcMain.handle('expense-items', (e, expenseId) => svcCall(async () => ({
  ok: true, items: await needDb().query('SELECT * FROM expense_items WHERE expense_id=? ORDER BY line_no,id', [expenseId])
})));

// 가져오기 취소: 올린 사진과 초안을 지웁니다. 같은 사진을 나중에 다시 가져올 수 있습니다.
// (이미 사용한 Azure 무료 사용량은 돌아오지 않습니다)
async function cancelDraft(dr) {
  const db = needOnline();
  const del = await db.run("DELETE FROM expense_drafts WHERE id=? AND status='pending'", [dr.id]);
  if (del.changes) {
    try { await cloud.removeObjects([dr.file_rel]); } catch (_) { /* 사진이 남아도 목록에는 다시 나타나지 않습니다 */ }
    try { fs.unlinkSync(cachePath(dr.file_rel)); } catch (_) { }
  }
}
ipcMain.handle('ai-draft-cancel', (e, id) => svcCall(async () => {
  const dr = await needOnline().one("SELECT * FROM expense_drafts WHERE id=? AND status='pending'", [id]);
  if (dr) await cancelDraft(dr);
  return { ok: true };
}));
ipcMain.handle('ai-drafts-cancel-all', () => svcCall(async () => {
  const rows = await needOnline().query("SELECT * FROM expense_drafts WHERE status='pending'");
  const failed = [];
  for (const dr of rows) { try { await cancelDraft(dr); } catch (err) { failed.push(dr.source_name || dr.id); } }
  return { ok: true, cancelled: rows.length - failed.length, failed };
}));

ipcMain.handle('ai-draft-open', async (e, id) => {
  try {
    const dr = await needDb().one('SELECT file_rel FROM expense_drafts WHERE id=?', [id]);
    if (!dr) return { ok: false, error: 'Not found' };
    const err = await shell.openPath(await localReceipt(dr.file_rel));
    return err ? { ok: false, error: err } : { ok: true };
  } catch (err) { return { ok: false, error: friendlyError(err) }; }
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

let lastPdfDir = null;
async function savePdf(pdfData, defaultName) {
  // 기본 저장 위치는 '문서' 폴더이고, 마지막으로 저장한 폴더를 기억합니다.
  const r = await dialog.showSaveDialog(win, { defaultPath: path.join(lastPdfDir || app.getPath('documents'), defaultName), filters: [{ name: 'PDF', extensions: ['pdf'] }] });
  if (r.canceled || !r.filePath) return { ok: false };
  fs.writeFileSync(r.filePath, pdfData);
  lastPdfDir = path.dirname(r.filePath);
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
// GOOGLE MAPS API (Geocoding + Directions)
// ============================================================
async function gmapKey() {
  const ci = cloud.getDb() ? await cloud.getDb().one('SELECT gmap_api_key FROM company_info WHERE id=1') : null;
  return ci && ci.gmap_api_key ? ci.gmap_api_key : '';
}
ipcMain.handle('gmap-geocode', async (e, address) => {
  let key = '';
  try { key = await gmapKey(); } catch (_) { }
  if (!key) return { ok: false, error: 'No Google Maps API key' };
  return new Promise((resolve) => {
    const url = `https://maps.googleapis.com/maps/api/geocode/json?address=${encodeURIComponent(address)}&key=${encodeURIComponent(key)}`;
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
  let key = '';
  try { key = await gmapKey(); } catch (_) { }
  if (!key) return { ok: false, error: 'No Google Maps API key' };
  return new Promise((resolve) => {
    let url = `https://maps.googleapis.com/maps/api/directions/json?origin=${encodeURIComponent(origin)}&destination=${encodeURIComponent(destination)}&key=${encodeURIComponent(key)}`;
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

// ---- 확인/알림 창 ----
// 화면의 window.confirm / window.alert는 Windows에서 닫힌 뒤 입력칸이 먹통이 되는 Electron 문제가 있습니다.
// 그래서 같은 동작(동기식)을 Electron 대화상자로 대신 보여 줍니다.
ipcMain.on('dlg-confirm', (e, msg) => {
  const parent = BrowserWindow.fromWebContents(e.sender) || win;
  const r = dialog.showMessageBoxSync(parent, { type: 'question', buttons: ['확인', '취소'], defaultId: 0, cancelId: 1, title: '나만의 경영박사', message: String(msg ?? '') });
  e.returnValue = r === 0;
  if (parent && !parent.isDestroyed()) parent.webContents.focus();
});
ipcMain.on('dlg-alert', (e, msg) => {
  const parent = BrowserWindow.fromWebContents(e.sender) || win;
  dialog.showMessageBoxSync(parent, { type: 'info', buttons: ['확인'], title: '나만의 경영박사', message: String(msg ?? '') });
  e.returnValue = true;
  if (parent && !parent.isDestroyed()) parent.webContents.focus();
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
  // 설치 전에 로컬 백업을 한 번 하고(최대 15초 기다림) 다시 시작합니다.
  withTimeout(backupNow('update'), 15000).finally(() => { closingAfterBackup = true; autoUpdater.quitAndInstall(false, true); });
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

// ============================================================
// Supabase 연결 · 로그인 · 오프라인
// ============================================================
ipcMain.handle('app-state', async () => {
  // 처음 한 번은 저장된 로그인으로 자동 접속을 시도합니다.
  if (cloud.getMode() === 'none' && !resumedOnce) {
    resumedOnce = true;
    const s = await cloud.resume();
    if (s.mode === 'online') backupNow('login').catch(() => { });
    return s;
  }
  return cloud.state();
});
let resumedOnce = false;

ipcMain.handle('cloud-test', async (e, conf) => {
  try { await cloud.testConnection(conf); return { ok: true }; }
  catch (err) { return { ok: false, error: friendlyError(err) }; }
});
ipcMain.handle('cloud-save-config', async (e, conf) => {
  try {
    const c = await cloud.testConnection(conf);
    await cloud.logout();
    cloud.saveConfig(c);
    return { ok: true, ...cloud.state() };
  } catch (err) { return { ok: false, error: friendlyError(err) }; }
});
// 직원 컴퓨터용 연결 파일 만들기 / 불러오기
ipcMain.handle('cloud-export-config', async () => {
  try {
    if (!cloud.isConfigured()) throw new Error('연결 설정이 없습니다.');
    const r = await dialog.showSaveDialog(win, { defaultPath: path.join(app.getPath('documents'), '경영박사-연결설정.json'), filters: [{ name: 'JSON', extensions: ['json'] }] });
    if (r.canceled || !r.filePath) return { ok: false };
    fs.writeFileSync(r.filePath, JSON.stringify(cloud.exportConfigObject(), null, 2), 'utf8');
    return { ok: true, path: r.filePath };
  } catch (err) { return { ok: false, error: err.message }; }
});
ipcMain.handle('cloud-import-config', async () => {
  try {
    const r = await dialog.showOpenDialog(win, { filters: [{ name: 'JSON', extensions: ['json'] }], properties: ['openFile'] });
    if (r.canceled || !r.filePaths.length) return { ok: false };
    const o = JSON.parse(fs.readFileSync(r.filePaths[0], 'utf8'));
    await cloud.logout();
    cloud.importConfigObject(o);
    return { ok: true, path: r.filePaths[0], ...cloud.state() };
  } catch (err) { return { ok: false, error: err.message }; }
});

ipcMain.handle('cloud-login', async (e, email, password) => {
  const r = await cloud.login(email, password);
  if (r.ok) backupNow('login').catch(() => { });
  return r;
});
ipcMain.handle('cloud-logout', async () => {
  if (cloud.getMode() === 'online') await withTimeout(backupNow('logout'), 15000);
  return cloud.logout();
});
ipcMain.handle('cloud-offline', async () => {
  try { return { ok: true, ...(await cloud.goOffline()) }; } catch (err) { return { ok: false, error: err.message }; }
});
// 오프라인에서 다시 접속 시도 (저장된 로그인 사용)
ipcMain.handle('cloud-reconnect', async () => {
  resumedOnce = true;
  const s = await cloud.resume();
  if (s.mode === 'online') backupNow('login').catch(() => { });
  return s;
});

// ============================================================
// 로컬 자동 백업 (사용자가 고른 폴더)
// - gyeongyang-backup.sqlite : 가장 최근 사본 (인터넷이 없을 때 보기 전용으로 엽니다)
// - history/backup-날짜.sqlite : 하루 한 개, 14일치 보관
// - receipts/ : 영수증 사진 사본
// ============================================================
let backupRunning = null;
let closingAfterBackup = false;
function sendBackupStatus(p) { if (win && !win.isDestroyed()) win.webContents.send('backup-status', p); }

function backupNow(reason) {
  if (cloud.getMode() !== 'online') return Promise.resolve({ ok: false, error: '온라인일 때만 백업할 수 있습니다.' });
  if (backupRunning) return backupRunning;
  backupRunning = (async () => {
    sendBackupStatus({ state: 'running', reason });
    try {
      const db = needOnline();
      const file = cloud.backupFile();
      const counts = await sync.backupToSqlite(db, file);
      try { sync.keepDailyCopy(file); } catch (_) { }
      // 영수증 사진: 백업 폴더에 없는 것만 내려받습니다. (창을 닫을 때는 시간이 걸리므로 건너뜀)
      let photos = 0, photoErrors = 0;
      if (reason !== 'quit' && reason !== 'update') {
        for (const p of await sync.receiptPaths(db)) {
          let dest;
          try { dest = backupPhotoPath(p); } catch (_) { continue; }
          if (fs.existsSync(dest)) continue;
          try {
            const cached = cachePath(p);
            if (fs.existsSync(cached)) { fs.mkdirSync(path.dirname(dest), { recursive: true }); fs.copyFileSync(cached, dest); }
            else await cloud.downloadToFile(p, dest);
            photos++;
          } catch (_) { photoErrors++; }
        }
      }
      const res = { ok: true, at: new Date().toISOString(), file, counts, photos, photoErrors };
      sendBackupStatus({ state: 'done', ...res });
      return res;
    } catch (err) {
      const res = { ok: false, error: friendlyError(err) };
      sendBackupStatus({ state: 'error', ...res });
      return res;
    } finally { backupRunning = null; }
  })();
  return backupRunning;
}

ipcMain.handle('backup-now', () => backupNow('manual'));
ipcMain.handle('backup-choose-dir', async () => {
  const r = await dialog.showOpenDialog(win, { title: '자동 백업 폴더 선택', defaultPath: cloud.backupDir(), properties: ['openDirectory', 'createDirectory'] });
  if (r.canceled || !r.filePaths.length) return { ok: false };
  const dir = r.filePaths[0];
  try {
    fs.mkdirSync(dir, { recursive: true });
    const probe = path.join(dir, '.write-test');
    fs.writeFileSync(probe, 'ok'); fs.unlinkSync(probe);
  } catch (err) { return { ok: false, error: `이 폴더에는 저장할 수 없습니다: ${err.message}` }; }
  cloud.setBackupDir(dir);
  if (cloud.getMode() === 'online') backupNow('dir-changed').catch(() => { });
  return { ok: true, ...cloud.state() };
});
ipcMain.handle('backup-open-dir', async () => {
  fs.mkdirSync(cloud.backupDir(), { recursive: true });
  const err = await shell.openPath(cloud.backupDir());
  return err ? { ok: false, error: err } : { ok: true };
});

// 데이터 현황 (설정 화면)
ipcMain.handle('db-info', () => svcCall(async () => {
  const db = needDb();
  const counts = {};
  for (const [k, t] of [['catalog', 'catalog'], ['customers', 'customers'], ['orders', 'purchase_orders'], ['materials', 'materials'], ['expenses', 'expenses']]) {
    counts[k] = Number((await db.one(`SELECT COUNT(*) AS c FROM ${t}`)).c) || 0;
  }
  return { ok: true, counts, ...cloud.state() };
}));

// 예전 버전(로컬 DB 파일) 또는 백업 파일의 데이터를 Supabase로 가져옵니다. (Supabase가 비어 있을 때만)
ipcMain.handle('import-old-db', async () => {
  try {
    const db = needOnline();
    if (!(await sync.isCloudEmpty(db))) throw new Error('Supabase에 이미 데이터가 있습니다. 가져오기는 비어 있는 DB에만 할 수 있습니다.');
    // 예전 버전이 DB를 두던 위치를 기본값으로 보여 줍니다.
    let defaultPath = userDataDir;
    try {
      const old = JSON.parse(fs.readFileSync(path.join(userDataDir, 'config.json'), 'utf8'));
      if (old.dbDir) defaultPath = old.dbDir;
    } catch (_) { }
    const r = await dialog.showOpenDialog(win, { title: '가져올 DB 파일 선택 (inventory.sqlite 또는 백업 파일)', defaultPath, filters: [{ name: 'SQLite', extensions: ['sqlite', 'db'] }], properties: ['openFile'] });
    if (r.canceled || !r.filePaths.length) return { ok: false };
    const file = r.filePaths[0];
    const base = path.dirname(file);
    const opts = {
      oldBaseDir: base,
      backupReceiptsDir: path.join(base, 'receipts'),
      uploadReceipt: async (local) => {
        sendProgress({ done: 0, total: 1, current: path.basename(local) });
        const m = path.basename(local).match(/^(\d{4})(\d{2})(\d{2})_/);
        const date = m ? `${m[1]}-${m[2]}-${m[3]}` : localDate();
        // 백업에서 복원하는 경우 Storage 경로를 그대로 유지합니다.
        const rel = path.relative(opts.backupReceiptsDir, local);
        if (!rel.startsWith('..') && !path.isAbsolute(rel)) {
          const sp = rel.split(path.sep).join('/');
          const ext = path.extname(local).toLowerCase();
          try { await cloud.uploadBuffer(sp, fs.readFileSync(local), ext); return sp; }
          catch (e) { if (!/exists|Duplicate/i.test(e.message)) throw e; return sp; }
        }
        return (await uploadReceiptFile(local, path.basename(local, path.extname(local)).replace(/^\d{8}_/, ''), date)).path;
      }
    };
    const res = await sync.importFromSqlite(db, file, opts);
    sendProgress({ done: 1, total: 1, current: '' });
    backupNow('import').catch(() => { });
    return { ok: true, ...res };
  } catch (err) { sendProgress({ done: 1, total: 1, current: '' }); return { ok: false, error: friendlyError(err) }; }
});

app.on('window-all-closed', async () => {
  try { const d = cloud.getDb(); if (d) await d.close(); } catch (_) { }
  if (process.platform !== 'darwin') app.quit();
});
