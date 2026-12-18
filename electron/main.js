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
const imgu = require('./image-util');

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
ipcMain.handle('expense-save', (e, data) => svcCall(() => svc.saveExpense(needDb(), data)));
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

// 사진을 줄여서 JPEG로 바꿉니다. (짧은 변 1200px 이하: Storage 용량 절약 + Azure 4MB 제한)
// PDF, HEIC, TIFF는 그대로 둡니다.
const NO_SHRINK = ['.pdf', '.heic', '.heif', '.tif', '.tiff', '.gif'];
function shrinkImage(buf, ext) {
  if (NO_SHRINK.includes(ext)) return { buf, ext };
  const img = nativeImage.createFromBuffer(buf);
  if (img.isEmpty()) return { buf, ext };
  const { width, height } = img.getSize();
  const t = imgu.fitSize(width, height);
  if (t.width === width && buf.length <= 600 * 1024 && /\.jpe?g$/.test(ext)) return { buf, ext };
  let out = (t.width === width ? img : img.resize({ width: t.width, height: t.height, quality: 'best' })).toJPEG(80);
  if (out.length > rai.MAX_UPLOAD_BYTES) out = img.resize({ width: Math.round(t.width * 0.7), quality: 'good' }).toJPEG(70);
  return { buf: out, ext: '.jpg' };
}

// 긴 영수증: 여러 장을 위에서부터 이어 붙여 JPEG 한 장으로 만듭니다. (보이지 않는 창의 canvas 사용)
async function stitchImages(files) {
  const imgs = files.map(f => {
    const ext = path.extname(f).toLowerCase();
    if (NO_SHRINK.includes(ext)) throw new Error(`이 형식은 합칠 수 없습니다: ${path.basename(f)} (JPG나 PNG만 가능)`);
    const im = nativeImage.createFromPath(f);
    if (im.isEmpty()) throw new Error(`사진을 읽지 못했습니다: ${path.basename(f)}`);
    return im;
  });
  const layout = imgu.stitchLayout(imgs.map(im => im.getSize()));
  const parts = imgs.map((im, k) => ({ src: im.resize({ width: layout.width, height: layout.rects[k].height, quality: 'best' }).toDataURL(), y: layout.rects[k].y, h: layout.rects[k].height }));
  const w = new BrowserWindow({ show: false, webPreferences: { sandbox: true, contextIsolation: true } });
  try {
    await w.loadURL('about:blank');
    const dataUrl = await w.webContents.executeJavaScript(`(async () => {
      const L = ${JSON.stringify({ width: layout.width, height: layout.height, parts })};
      const cv = document.createElement('canvas'); cv.width = L.width; cv.height = L.height;
      const g = cv.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, L.width, L.height);
      for (const p of L.parts) { const im = new Image(); im.src = p.src; await im.decode(); g.drawImage(im, 0, p.y, L.width, p.h); }
      let q = 0.8, u = cv.toDataURL('image/jpeg', q);
      while (u.length * 0.75 > ${Math.floor(3.8 * 1024 * 1024)} && q > 0.4) { q -= 0.15; u = cv.toDataURL('image/jpeg', q); }
      return u;
    })()`);
    return Buffer.from(dataUrl.split(',')[1], 'base64');
  } finally { w.destroy(); }
}

// 사진을 Storage에 올리고, 열어 보기용 캐시에도 저장합니다.
async function uploadReceiptBuffer(raw, ext, name, date, shrink = true) {
  const { buf, ext: e2 } = shrink ? shrinkImage(raw, ext) : { buf: raw, ext };
  const sp = cloud.storagePathFor(name, e2, date);
  await cloud.uploadBuffer(sp, buf, e2);
  try { fs.mkdirSync(path.dirname(cachePath(sp)), { recursive: true }); fs.writeFileSync(cachePath(sp), buf); } catch (_) { }
  return { path: sp, buf, ext: e2 };
}
const uploadReceiptFile = (src, name, date) => uploadReceiptBuffer(fs.readFileSync(src), path.extname(src).toLowerCase(), name, date);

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
// 영수증 인식은 Supabase의 서버 함수(analyze-receipt)가 합니다. Azure 키는 서버에만 있습니다.
const AI_FUNCTION = 'analyze-receipt';
const FREE_MONTHLY_LIMIT = 500;
async function aiUsage() {
  const month = localDate().slice(0, 7);
  const r = await needDb().one('SELECT value FROM settings WHERE key=?', [`azure_di_usage_${month}`]);
  return { month, count: Number(r && r.value) || 0, limit: FREE_MONTHLY_LIMIT };
}
ipcMain.handle('ai-settings-get', () => svcCall(async () => ({ ok: true, usage: await aiUsage() })));
// 서버 함수와 Azure 연결 확인
ipcMain.handle('ai-test', async () => {
  try { needOnline(); return await cloud.invokeFunction(AI_FUNCTION, { test: true }); }
  catch (err) { return { ok: false, error: friendlyError(err) }; }
});

// 휴대폰 앱 연결용 QR 코드: 휴대폰 앱 주소 + Supabase 주소와 publishable 키 (비밀번호는 넣지 않습니다)
const MOBILE_APP_URL = 'https://3000s2.github.io/gyeongyang-baksa/';
ipcMain.handle('mobile-qr', async () => {
  try {
    const c = cloud.getConfig();
    if (!c.supabaseUrl || !c.publishableKey) throw new Error('Supabase 연결 설정이 없습니다.');
    const cfg = Buffer.from(JSON.stringify({ u: c.supabaseUrl, k: c.publishableKey }), 'utf8').toString('base64url');
    const url = `${MOBILE_APP_URL}#cfg=${cfg}`;
    const qr = await require('qrcode').toDataURL(url, { margin: 1, width: 260, errorCorrectionLevel: 'M' });
    return { ok: true, url, qr, appUrl: MOBILE_APP_URL };
  } catch (err) { return { ok: false, error: err.message }; }
});

function sendProgress(p) { if (win && !win.isDestroyed()) win.webContents.send('ai-progress', p); }

// 영수증 하나 처리: Storage에 올리고, 초안을 만들고, 서버 함수로 인식합니다.
// files가 여러 개면 긴 영수증으로 보고 위에서부터 이어 붙여 한 장으로 만듭니다.
async function processReceipt(files) {
  const db = needOnline();
  const h = crypto.createHash('sha1');
  for (const f of files) h.update(fs.readFileSync(f));
  const hash = h.digest('hex');
  if (await db.one('SELECT id FROM expense_drafts WHERE file_hash=?', [hash])) return { skipped: 'duplicate' };
  const first = files[0];
  const baseName = path.basename(first, path.extname(first));
  const u = files.length > 1
    ? await uploadReceiptBuffer(await stitchImages(files), '.jpg', baseName, localDate(), false)
    : await uploadReceiptFile(first, baseName, localDate());
  const sourceName = files.length > 1 ? `${path.basename(first)} 외 ${files.length - 1}장 (긴 영수증)` : path.basename(first);
  let draftId;
  try {
    draftId = (await db.one('INSERT INTO expense_drafts (file_rel,file_hash,source_name,date,created_by) VALUES (?,?,?,?,?) RETURNING id',
      [u.path, hash, sourceName, localDate(), (cloud.getUser() || {}).email || ''])).id;
  } catch (err) {
    await cloud.removeObjects([u.path]).catch(() => { });
    if (/duplicate key|unique/i.test(err.message)) return { skipped: 'duplicate' }; // 다른 기기에서 같은 사진을 동시에 올린 경우
    throw err;
  }
  return analyzeDraft(draftId);
}
// 서버 함수로 초안 하나를 인식합니다. 실패하면 함수가 초안에 오류를 기록합니다.
async function analyzeDraft(draftId) {
  const r = await cloud.invokeFunction(AI_FUNCTION, { draft_id: draftId });
  if (r && r.ok) return { draftId };
  const msg = (r && r.error) || '인식 실패';
  // 함수가 오류를 기록하지 못한 경우(함수 미배포, 연결 실패 등)를 위해 여기서도 남깁니다.
  await needOnline().run("UPDATE expense_drafts SET error=? WHERE id=? AND status='pending'", [msg, draftId]).catch(() => { });
  return { draftId, error: msg };
}
ipcMain.handle('ai-draft-retry', (e, id) => svcCall(async () => {
  needOnline();
  sendProgress({ done: 0, total: 1, current: '다시 인식' });
  const r = await analyzeDraft(id);
  sendProgress({ done: 1, total: 1, current: '' });
  return r.error ? { ok: false, error: r.error } : { ok: true };
}));

ipcMain.handle('ai-import-files', async () => {
  try {
    needOnline();
    const r = await dialog.showOpenDialog(win, { filters: [{ name: 'Receipts', extensions: IMG_EXT.filter(x => x !== '.gif').map(x => x.slice(1)) }], properties: ['openFile', 'multiSelections'] });
    if (r.canceled || !r.filePaths.length) return { ok: false, error: 'Cancelled' };
    // 여러 장을 골랐으면 각각 다른 영수증인지, 긴 영수증 하나를 나눠 찍은 것인지 묻습니다.
    let groups = r.filePaths.map(f => [f]);
    if (r.filePaths.length > 1) {
      const sorted = [...r.filePaths].sort((a, b) => path.basename(a).localeCompare(path.basename(b), undefined, { numeric: true }));
      const c = await dialog.showMessageBox(win, {
        type: 'question', title: '영수증 자동 입력',
        message: `사진 ${r.filePaths.length}장을 골랐습니다. 어떻게 처리할까요?`,
        detail: '긴 영수증 하나를 나눠 찍었다면 [한 영수증으로 합치기]를 누르세요. 파일 이름 순서대로 위에서부터 이어 붙입니다.\n(찍을 때 앞 사진과 겹치는 줄이 없어야 품목이 두 번 잡히지 않습니다)',
        buttons: ['각각 다른 영수증', '한 영수증으로 합치기', '취소'], defaultId: 0, cancelId: 2, noLink: true
      });
      if (c.response === 2) return { ok: false, error: 'Cancelled' };
      if (c.response === 1) groups = [sorted];
    }
    const res = { processed: 0, duplicates: 0, errors: 0, merged: groups.length === 1 && groups[0].length > 1 ? groups[0].length : 0 };
    for (let i = 0; i < groups.length; i++) {
      sendProgress({ done: i, total: groups.length, current: groups[i].length > 1 ? `${groups[i].length}장 합치는 중` : path.basename(groups[i][0]) });
      const x = await processReceipt(groups[i]);
      if (x.skipped) res.duplicates++; else { res.processed++; if (x.error) res.errors++; }
    }
    sendProgress({ done: groups.length, total: groups.length, current: '' });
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
  // 품목 라인은 '무엇을 샀는지' 기록용입니다. 세금은 영수증의 HST 총액만 씁니다. (라인별 HST는 나누지 않음)
  const items = (Array.isArray(d.items) ? d.items : [])
    .map(i => ({ description: String(i.description || '').trim().slice(0, 200), qty: Number(i.qty) || 1, unit_price: Number(i.unitPrice) || 0, amount: Math.round((Number(i.amount) || 0) * 100) / 100, taxable: 0, hst: 0 }))
    .filter(i => i.description || i.amount);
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

// Supabase 사용량 (DB 크기, 사진 저장소). 무료 플랜 한도와 비교해서 보여 줍니다.
const FREE_DB_BYTES = 500 * 1024 * 1024;
const FREE_STORAGE_BYTES = 1024 * 1024 * 1024;
ipcMain.handle('cloud-usage', async () => {
  try {
    const db = needOnline();
    const r = await db.one('SELECT app_usage() AS u');
    const u = typeof r.u === 'string' ? JSON.parse(r.u) : r.u;
    return { ok: true, dbBytes: Number(u.db_bytes) || 0, storageBytes: Number(u.storage_bytes) || 0, receiptBytes: Number(u.receipt_bytes) || 0,
      receiptCount: Number(u.storage_count) || 0, dbLimit: FREE_DB_BYTES, storageLimit: FREE_STORAGE_BYTES, at: new Date().toISOString() };
  } catch (err) {
    if (/app_usage.*does not exist|function app_usage/i.test(err.message)) return { ok: false, error: '사용량 함수가 없습니다. Supabase SQL Editor에서 최신 setup.sql을 한 번 더 실행하세요.' };
    return { ok: false, error: friendlyError(err) };
  }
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
