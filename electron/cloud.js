// Supabase 연결: 접속 설정 저장, 로그인, DB 연결, 영수증 사진 저장소(Storage), 로컬 백업 위치
const { app, safeStorage, net } = require('electron');
const fs = require('fs');
const path = require('path');
const { openApi, openSqliteReadonly } = require('./db');

const userDataDir = app.getPath('userData');
const CONFIG_FILE = path.join(userDataDir, 'cloud-config.json');
const BUCKET = 'receipts';

// ---------- 설정 파일 (비밀번호와 로그인 정보는 Windows 계정으로 암호화해서 저장) ----------
function enc(s) {
  if (s == null) return null;
  if (safeStorage.isEncryptionAvailable()) return { e: safeStorage.encryptString(String(s)).toString('base64') };
  return { p: String(s) };
}
function dec(o) {
  if (!o) return null;
  if (o.e) { try { return safeStorage.decryptString(Buffer.from(o.e, 'base64')); } catch (_) { return null; } }
  return o.p ?? null;
}
function readCfg() { try { return JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8')) || {}; } catch (_) { return {}; } }
function writeCfg(c) { fs.mkdirSync(userDataDir, { recursive: true }); fs.writeFileSync(CONFIG_FILE, JSON.stringify(c, null, 2), 'utf8'); }

function defaultBackupDir() { return path.join(app.getPath('documents'), '경영박사 백업'); }
function backupDir() { return readCfg().backupDir || defaultBackupDir(); }
function backupFile() { return path.join(backupDir(), 'gyeongyang-backup.sqlite'); }

// 연결에 필요한 값은 Project URL과 Publishable key 두 가지입니다. 둘 다 비밀번호가 아니며, 로그인하지 않으면 아무것도 볼 수 없습니다.
// 주소는 전체 주소, 도메인, 프로젝트 ID 가운데 무엇을 넣어도 됩니다.
function buildConfig({ url, publishableKey }) {
  const t = String(url || '').trim();
  const m = t.match(/^(?:https:\/\/)?([a-z0-9]{8,40})(?:\.supabase\.co(?:\/.*)?)?$/i);
  if (!m) throw new Error('Project URL 형식이 올바르지 않습니다. (예: https://abcdefghij.supabase.co)');
  const key = String(publishableKey || '').trim();
  if (/^sb_secret_/.test(key) || jwtRole(key) === 'service' + '_role') throw new Error('secret 키는 앱에 넣으면 안 됩니다. Publishable key(sb_publishable_...)를 입력하세요.');
  if (!/^(sb_publishable_|eyJ)/.test(key)) throw new Error('Publishable key(sb_publishable_...)를 입력하세요.');
  const ref = m[1].toLowerCase();
  return { supabaseUrl: `https://${ref}.supabase.co`, publishableKey: key, ref };
}
// 예전 형식의 키(eyJ...)에 적힌 역할
function jwtRole(key) { try { return JSON.parse(Buffer.from(String(key).split('.')[1], 'base64url').toString('utf8')).role || ''; } catch (_) { return ''; } }

// 앱에 미리 넣어 둔 연결 정보(connection.json, npm run connect로 만듦). 있으면 연결 설정 화면 없이 바로 로그인합니다.
function bundledConfig() {
  try { const o = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'connection.json'), 'utf8')); return buildConfig({ url: o.supabaseUrl, publishableKey: o.publishableKey }); }
  catch (_) { return null; }
}
function getConfig() {
  let c = readCfg();
  if (!c.supabaseUrl || !c.publishableKey) c = bundledConfig() || c; // 이 컴퓨터에서 직접 정한 연결이 우선입니다.
  return { supabaseUrl: c.supabaseUrl || '', publishableKey: c.publishableKey || '', ref: c.ref || '' };
}
function isConfigured() { const c = getConfig(); return !!(c.supabaseUrl && c.publishableKey); }
// v6.4 이하에서 저장한 DB 비밀번호와 인증서는 더 쓰지 않으므로 지웁니다.
function dropOldSecrets() { const c = readCfg(); if (c.dbUri || c.caCert) { delete c.dbUri; delete c.caCert; writeCfg(c); } }
function saveConfig(conf) {
  const c = readCfg();
  Object.assign(c, { supabaseUrl: conf.supabaseUrl, publishableKey: conf.publishableKey, ref: conf.ref });
  delete c.dbUri; delete c.caCert;
  delete c.session; // 다른 프로젝트로 바꾸면 로그인을 다시 합니다.
  writeCfg(c);
  supa = null;
}
function setBackupDir(dir) { const c = readCfg(); c.backupDir = dir; writeCfg(c); }

// 직원 컴퓨터 설정용 파일. 비밀번호는 들어 있지 않습니다. (예전 버전에서 만든 파일도 읽습니다)
function exportConfigObject() { const c = getConfig(); return { app: 'gyeongyang-baksa', v: 2, supabaseUrl: c.supabaseUrl, publishableKey: c.publishableKey }; }
function importConfigObject(o) {
  if (!o || o.app !== 'gyeongyang-baksa' || !o.supabaseUrl) throw new Error('경영박사 연결 파일이 아닙니다.');
  saveConfig(buildConfig({ url: o.supabaseUrl, publishableKey: o.publishableKey }));
}

// ---------- Supabase 클라이언트 (로그인 + Storage) ----------
let supa = null;
const authStorage = {
  getItem: (k) => { const c = readCfg(); return c.session && c.session[k] ? dec(c.session[k]) : null; },
  setItem: (k, v) => { const c = readCfg(); c.session = c.session || {}; c.session[k] = enc(v); writeCfg(c); },
  removeItem: (k) => { const c = readCfg(); if (c.session) { delete c.session[k]; writeCfg(c); } }
};
// Supabase 클라이언트 설정. (Electron 45의 Node 24에는 WebSocket이 기본으로 들어 있어 따로 넘길 필요가 없습니다)
function clientOptions(storage, fetchFn) {
  return {
    auth: { storage, persistSession: true, autoRefreshToken: true, detectSessionInUrl: false },
    global: { fetch: fetchFn }
  };
}
function client() {
  if (supa) return supa;
  const c = getConfig();
  if (!c.supabaseUrl) throw new Error('Supabase 연결 설정이 없습니다.');
  const { createClient } = require('@supabase/supabase-js');
  supa = createClient(c.supabaseUrl, c.publishableKey, clientOptions(authStorage, (...a) => net.fetch(...a)));
  return supa;
}

const isNetworkError = (e) => /fetch failed|network|ENOTFOUND|ECONNREFUSED|ETIMEDOUT|EAI_AGAIN|ECONNRESET|timeout|getaddrinfo|ERR_INTERNET|ERR_NAME/i.test(String(e && (e.message || e.code || e)));

// ---------- 상태 ----------
let db = null;           // electron/db.js Db
let mode = 'none';       // none | online | offline
let user = null;         // { email }

let signupOpen = false;  // Supabase에서 '스스로 가입'이 켜져 있으면 true (보안 경고 표시용)

const rpc = (name, args) => client().rpc(name, args);
async function connectOnline() {
  const d = openApi(rpc);
  await d.query('SELECT 1 AS ok FROM company_info WHERE id=1');
  if (db) await db.close();
  db = d; mode = 'online';
  dropOldSecrets();
  authSettings(getConfig()).then(s => { signupOpen = s.disable_signup === false; }).catch(() => { });
}
async function authSettings(c) {
  const r = await net.fetch(`${c.supabaseUrl}/auth/v1/settings`, { headers: { apikey: c.publishableKey } });
  if (!r.ok) throw new Error(`Supabase 확인 실패 (HTTP ${r.status}). Project URL과 Publishable key를 확인하세요.`);
  return r.json();
}

// 저장된 로그인 정보로 자동 접속 (앱 시작 시)
async function resume() {
  if (!isConfigured()) return state();
  try {
    const { data, error } = await client().auth.getSession();
    if (error) throw error;
    if (!data.session) return state();
    // 토큰이 만료됐으면 새로 받습니다. (인터넷이 없으면 여기서 실패)
    const { data: u, error: e2 } = await client().auth.getUser();
    if (e2) throw e2;
    user = { email: u.user.email };
    await connectOnline();
  } catch (e) {
    // 연결이 끊겼으면 온라인 상태를 해제합니다. (오프라인 보기 중이면 그대로 둡니다)
    if (mode === 'online') { await stopRealtime(); try { await db.close(); } catch (_) { } db = null; mode = 'none'; }
    if (isNetworkError(e)) return { ...state(), networkError: true, offlineAvailable: fs.existsSync(backupFile()) };
    return { ...state(), error: e.message };
  }
  return state();
}

async function login(email, password) {
  try {
    const { data, error } = await client().auth.signInWithPassword({ email: String(email || '').trim(), password: String(password || '') });
    if (error) {
      if (isNetworkError(error)) return { ok: false, networkError: true, offlineAvailable: fs.existsSync(backupFile()), error: '인터넷에 연결할 수 없습니다.' };
      return { ok: false, error: /invalid login/i.test(error.message) ? '이메일 또는 비밀번호가 맞지 않습니다.' : error.message };
    }
    user = { email: data.user.email };
    await connectOnline();
    return { ok: true, ...state() };
  } catch (e) {
    if (isNetworkError(e)) return { ok: false, networkError: true, offlineAvailable: fs.existsSync(backupFile()), error: '인터넷에 연결할 수 없습니다.' };
    return { ok: false, error: e.message };
  }
}

async function logout() {
  await stopRealtime();
  try { await client().auth.signOut(); } catch (_) { authStorage.removeItem(Object.keys(readCfg().session || {})[0] || ''); }
  const c = readCfg(); delete c.session; writeCfg(c);
  if (db) await db.close();
  db = null; mode = 'none'; user = null;
  return state();
}

// 인터넷이 없을 때: 로컬 백업 사본을 보기 전용으로 엽니다.
async function goOffline() {
  await stopRealtime();
  const f = backupFile();
  if (!fs.existsSync(f)) throw new Error('로컬 백업 사본이 없습니다. 인터넷에 연결해서 한 번 로그인해야 백업이 만들어집니다.');
  if (db) await db.close();
  db = openSqliteReadonly(f); mode = 'offline';
  return state();
}

function state() {
  let lastBackup = null;
  try { lastBackup = fs.statSync(backupFile()).mtime.toISOString(); } catch (_) { }
  return { configured: isConfigured(), mode, user, backupDir: backupDir(), lastBackup, projectRef: getConfig().ref, signupOpen };
}

async function testConnection(conf) {
  const c = buildConfig(conf);
  try { await authSettings(c); }
  catch (e) { if (isNetworkError(e)) throw new Error('Supabase에 접속할 수 없습니다. 인터넷 연결과 Project URL을 확인하세요.'); throw e; }
  return c;
}

// ---------- 영수증 사진 (Storage) ----------
function contentType(ext) {
  return ({ '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.gif': 'image/gif', '.bmp': 'image/bmp',
    '.heic': 'image/heic', '.heif': 'image/heif', '.tif': 'image/tiff', '.tiff': 'image/tiff', '.pdf': 'application/pdf' })[ext.toLowerCase()] || 'application/octet-stream';
}
// 파일 이름에 쓸 수 없는 문자를 빼고, 날짜 폴더(YYYY/MM) 아래에 겹치지 않는 이름을 만듭니다.
function storagePathFor(name, ext, date) {
  const d = /^\d{4}-\d{2}/.test(date || '') ? date : new Date().toISOString().slice(0, 10);
  const safe = String(name || 'receipt').normalize('NFC').replace(/[^a-zA-Z0-9가-힣_-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40) || 'receipt';
  const rand = Math.random().toString(36).slice(2, 8);
  return `${d.slice(0, 4)}/${d.slice(5, 7)}/${d.replace(/-/g, '')}_${safe}_${rand}${ext.toLowerCase()}`;
}
async function uploadBuffer(storagePath, buf, ext) {
  const { error } = await client().storage.from(BUCKET).upload(storagePath, buf, { contentType: contentType(ext), upsert: false });
  if (error) throw new Error('사진 업로드 실패: ' + error.message);
  return storagePath;
}
async function downloadToFile(storagePath, dest) {
  const { data, error } = await client().storage.from(BUCKET).download(storagePath);
  if (error) throw new Error('사진을 내려받지 못했습니다: ' + error.message);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.writeFileSync(dest, Buffer.from(await data.arrayBuffer()));
  return dest;
}
async function removeObjects(paths) {
  if (!paths.length) return;
  const { error } = await client().storage.from(BUCKET).remove(paths);
  if (error) throw new Error('사진 삭제 실패: ' + error.message);
}

// ---------- 실시간 변경 알림 (Supabase Realtime) ----------
// 다른 컴퓨터나 휴대폰이 데이터를 바꾸면 Supabase가 알려 줍니다. onChange(table)를 부릅니다.
let rtChannel = null;
const RT_TABLES = ['expenses', 'expense_drafts', 'purchase_orders', 'payment_log', 'customers', 'catalog', 'stock_moves', 'company_info'];
async function startRealtime(onChange) {
  await stopRealtime();
  if (mode !== 'online') return;
  try {
    const c = client();
    const { data } = await c.auth.getSession();
    if (data && data.session) c.realtime.setAuth(data.session.access_token);
    let ch = c.channel('gb-db-changes');
    for (const t of RT_TABLES) ch = ch.on('postgres_changes', { event: '*', schema: 'public', table: t }, (p) => onChange(p.table || t));
    rtChannel = ch.subscribe();
  } catch (e) { console.log('realtime:', e.message); }
}
async function stopRealtime() {
  if (!rtChannel) return;
  try { await client().removeChannel(rtChannel); } catch (_) { }
  rtChannel = null;
}

// ---------- 서버 함수 (Edge Function) ----------
// 로그인한 사용자 토큰으로 부릅니다. 함수가 돌려준 { ok, error, ... }를 그대로 돌려줍니다.
async function invokeFunction(name, body) {
  if (mode !== 'online') throw new Error('오프라인에서는 사용할 수 없습니다.');
  const { data, error } = await client().functions.invoke(name, { body });
  if (!error) return data;
  let detail = null;
  try { if (error.context && typeof error.context.json === 'function') detail = await error.context.json(); } catch (_) { }
  const status = error.context && error.context.status;
  if (detail && detail.error) return { ok: false, ...detail };
  if (status === 404) return { ok: false, error: `서버 함수(${name})가 아직 배포되지 않았습니다. 설치 가이드의 'Edge Function 배포'를 확인하세요.` };
  if (status === 401) return { ok: false, error: '로그인이 만료되었거나 서버 함수의 JWT 확인 설정이 맞지 않습니다. 다시 로그인해 보세요.' };
  if (isNetworkError(error) || /FunctionsFetchError|Failed to send/i.test(String(error.name || error.message))) return { ok: false, error: '서버 함수에 접속할 수 없습니다. 인터넷 연결을 확인하세요.' };
  return { ok: false, error: error.message || String(error) };
}

module.exports = {
  invokeFunction, startRealtime, stopRealtime,
  getDb: () => db, getMode: () => mode, getUser: () => user, state, resume, login, logout, goOffline,
  connectOnline, testConnection, buildConfig, saveConfig, isConfigured, getConfig, exportConfigObject, importConfigObject,
  backupDir, backupFile, setBackupDir, defaultBackupDir,
  storagePathFor, uploadBuffer, downloadToFile, removeObjects, contentType, isNetworkError
};
