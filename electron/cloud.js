// Supabase 연결: 접속 설정 저장, 로그인, DB 연결, 영수증 사진 저장소(Storage), 로컬 백업 위치
const { app, safeStorage, net } = require('electron');
const fs = require('fs');
const path = require('path');
const { openPg, openSqliteReadonly } = require('./db');

const userDataDir = app.getPath('userData');
const CONFIG_FILE = path.join(userDataDir, 'cloud-config.json');
const BUCKET = 'receipts';
const DEFAULT_APP_PASSWORD = 'CHANGE-ME-앱비밀번호';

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

// Session pooler 주소 + 앱 비밀번호 → app_desktop 계정 접속 주소
// 예: postgresql://postgres.abcd:[YOUR-PASSWORD]@aws-1-ca-central-1.pooler.supabase.com:5432/postgres
function parsePoolerUri(uri) {
  let u;
  try { u = new URL(String(uri || '').trim().replace(/^postgres(ql)?:/, 'http:')); } catch (_) { throw new Error('Session pooler 주소 형식이 올바르지 않습니다.'); }
  const user = decodeURIComponent(u.username || '');
  const m = user.match(/^[a-z_]+\.([a-z0-9]+)$/i);
  if (!m) throw new Error('Session pooler 주소에서 프로젝트 ID를 찾지 못했습니다. (사용자 이름이 postgres.프로젝트ID 형태여야 합니다)');
  if (!/pooler\.supabase\.com$/i.test(u.hostname)) throw new Error('Session pooler 주소가 아닙니다. Connect → Session pooler의 주소를 복사하세요.');
  return { ref: m[1], host: u.hostname, port: u.port || '5432' };
}
function buildConfig({ poolerUri, appPassword, publishableKey }) {
  const { ref, host, port } = parsePoolerUri(poolerUri);
  if (!appPassword) throw new Error('앱 DB 비밀번호를 입력하세요.');
  if (appPassword === DEFAULT_APP_PASSWORD) throw new Error('설정 SQL의 기본 비밀번호(CHANGE-ME-앱비밀번호)는 쓸 수 없습니다. SQL에서 비밀번호를 바꾸고 다시 실행하세요.');
  if (!/^(sb_publishable_|eyJ)/.test(String(publishableKey || '').trim())) throw new Error('Publishable key(sb_publishable_...)를 입력하세요.');
  return {
    supabaseUrl: `https://${ref}.supabase.co`,
    publishableKey: String(publishableKey).trim(),
    dbUri: `postgresql://${encodeURIComponent('app_desktop.' + ref)}:${encodeURIComponent(appPassword)}@${host}:${port}/postgres`,
    ref
  };
}

function getConfig() {
  const c = readCfg();
  return { supabaseUrl: c.supabaseUrl || '', publishableKey: c.publishableKey || '', dbUri: dec(c.dbUri), ref: c.ref || '' };
}
function isConfigured() { const c = getConfig(); return !!(c.supabaseUrl && c.publishableKey && c.dbUri); }
function saveConfig(conf) {
  const c = readCfg();
  Object.assign(c, { supabaseUrl: conf.supabaseUrl, publishableKey: conf.publishableKey, dbUri: enc(conf.dbUri), ref: conf.ref });
  delete c.session; // 다른 프로젝트로 바꾸면 로그인을 다시 합니다.
  writeCfg(c);
  supa = null;
}
function setBackupDir(dir) { const c = readCfg(); c.backupDir = dir; writeCfg(c); }

// 직원 컴퓨터 설정용 파일 (비밀번호가 들어 있으므로 설정 후 지우도록 안내합니다)
function exportConfigObject() { const c = getConfig(); return { app: 'gyeongyang-baksa', v: 1, supabaseUrl: c.supabaseUrl, publishableKey: c.publishableKey, dbUri: c.dbUri, ref: c.ref }; }
function importConfigObject(o) {
  if (!o || o.app !== 'gyeongyang-baksa' || !o.dbUri || !o.supabaseUrl) throw new Error('경영박사 연결 파일이 아닙니다.');
  saveConfig(o);
}

// ---------- Supabase 클라이언트 (로그인 + Storage) ----------
let supa = null;
const authStorage = {
  getItem: (k) => { const c = readCfg(); return c.session && c.session[k] ? dec(c.session[k]) : null; },
  setItem: (k, v) => { const c = readCfg(); c.session = c.session || {}; c.session[k] = enc(v); writeCfg(c); },
  removeItem: (k) => { const c = readCfg(); if (c.session) { delete c.session[k]; writeCfg(c); } }
};
// Electron 28의 Node(18)에는 WebSocket이 없어서 supabase-js가 시작하지 못합니다. 'ws' 패키지를 대신 넘겨 줍니다.
function clientOptions(storage, fetchFn) {
  return {
    auth: { storage, persistSession: true, autoRefreshToken: true, detectSessionInUrl: false },
    global: { fetch: fetchFn },
    realtime: { transport: require('ws') }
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

async function connectOnline() {
  const c = getConfig();
  const d = openPg(c.dbUri);
  try { await d.query('SELECT 1 AS ok FROM company_info WHERE id=1'); }
  catch (e) { await d.close(); throw e; }
  if (db) await db.close();
  db = d; mode = 'online';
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
    if (mode === 'online') { try { await db.close(); } catch (_) { } db = null; mode = 'none'; }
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
  try { await client().auth.signOut(); } catch (_) { authStorage.removeItem(Object.keys(readCfg().session || {})[0] || ''); }
  const c = readCfg(); delete c.session; writeCfg(c);
  if (db) await db.close();
  db = null; mode = 'none'; user = null;
  return state();
}

// 인터넷이 없을 때: 로컬 백업 사본을 보기 전용으로 엽니다.
async function goOffline() {
  const f = backupFile();
  if (!fs.existsSync(f)) throw new Error('로컬 백업 사본이 없습니다. 인터넷에 연결해서 한 번 로그인해야 백업이 만들어집니다.');
  if (db) await db.close();
  db = openSqliteReadonly(f); mode = 'offline';
  return state();
}

function state() {
  let lastBackup = null;
  try { lastBackup = fs.statSync(backupFile()).mtime.toISOString(); } catch (_) { }
  return { configured: isConfigured(), mode, user, backupDir: backupDir(), lastBackup, projectRef: getConfig().ref };
}

async function testConnection(conf) {
  const c = buildConfig(conf);
  // 1) DB 접속
  const d = openPg(c.dbUri);
  try { await d.query('SELECT 1 AS ok FROM company_info WHERE id=1'); }
  catch (e) {
    await d.close();
    const m = String(e.message || e);
    if (/password authentication failed/i.test(m)) throw new Error('앱 DB 비밀번호가 맞지 않습니다. (설정 SQL에 넣은 비밀번호)');
    if (/company_info.*does not exist|relation .* does not exist/i.test(m)) throw new Error('설정 SQL(setup.sql)을 아직 실행하지 않았습니다.');
    if (/Tenant or user not found/i.test(m)) throw new Error('app_desktop 계정을 찾지 못했습니다. 설정 SQL을 실행했는지 확인하세요.');
    throw new Error('DB 접속 실패: ' + m);
  }
  await d.close();
  // 2) Supabase API (로그인 서버)
  const r = await net.fetch(`${c.supabaseUrl}/auth/v1/settings`, { headers: { apikey: c.publishableKey } });
  if (!r.ok) throw new Error(`Supabase API 확인 실패 (HTTP ${r.status}). Publishable key를 확인하세요.`);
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
  invokeFunction,
  getDb: () => db, getMode: () => mode, getUser: () => user, state, resume, login, logout, goOffline,
  connectOnline, testConnection, buildConfig, saveConfig, isConfigured, getConfig, exportConfigObject, importConfigObject,
  backupDir, backupFile, setBackupDir, defaultBackupDir,
  storagePathFor, uploadBuffer, downloadToFile, removeObjects, contentType, parsePoolerUri, isNetworkError
};
