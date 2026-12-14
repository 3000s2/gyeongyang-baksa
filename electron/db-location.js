// DB 파일 위치 설정, OneDrive 감지, 다른 컴퓨터 사용 중 표시(lock) 기능
// Electron에 의존하지 않으므로 seed-load.js와 tests에서도 사용할 수 있습니다.
const fs = require('fs');
const path = require('path');
const os = require('os');

const DB_FILE = 'inventory.sqlite';
const ONEDRIVE_SUBFOLDER = '경영박사';
const LOCK_STALE_MS = 10 * 60 * 1000; // 10분 동안 갱신되지 않은 lock은 무시합니다.

// ---------- 설정 파일 (userData/config.json) ----------
function configPath(userDataDir) { return path.join(userDataDir, 'config.json'); }

function readConfig(userDataDir) {
  try { return JSON.parse(fs.readFileSync(configPath(userDataDir), 'utf8')) || {}; }
  catch (e) { return {}; }
}

function writeConfig(userDataDir, cfg) {
  fs.mkdirSync(userDataDir, { recursive: true });
  fs.writeFileSync(configPath(userDataDir), JSON.stringify(cfg, null, 2), 'utf8');
}

// 설정에 저장된 DB 폴더를 반환합니다. 설정이 없으면 기존처럼 userData를 사용합니다.
function resolveDbDir(userDataDir) {
  const cfg = readConfig(userDataDir);
  if (cfg.dbDir && typeof cfg.dbDir === 'string') return cfg.dbDir;
  return userDataDir;
}

function resolveDbPath(userDataDir) { return path.join(resolveDbDir(userDataDir), DB_FILE); }

// ---------- OneDrive 감지 ----------
// Windows OneDrive 클라이언트가 설정하는 환경 변수를 우선 확인하고, 없으면 홈 폴더 아래를 찾습니다.
function detectOneDrive(env = process.env, home = os.homedir()) {
  const cands = [env.OneDrive, env.OneDriveConsumer, env.OneDriveCommercial].filter(Boolean);
  try {
    for (const name of fs.readdirSync(home)) {
      if (/^OneDrive/i.test(name)) cands.push(path.join(home, name));
    }
  } catch (e) { /* 홈 폴더를 읽을 수 없으면 환경 변수만 사용합니다. */ }
  for (const c of cands) {
    try { if (fs.statSync(c).isDirectory()) return c; } catch (e) { }
  }
  return null;
}

function isInsideOneDrive(dir, env = process.env, home = os.homedir()) {
  const od = detectOneDrive(env, home);
  if (od && path.resolve(dir).toLowerCase().startsWith(path.resolve(od).toLowerCase())) return true;
  return /[\\/]OneDrive[^\\/]*[\\/]/i.test(path.resolve(dir) + path.sep);
}

// OneDrive가 동기화 충돌 때 만드는 사본(예: inventory-DESKTOP-1234.sqlite)을 찾습니다.
function findConflictCopies(dbDir) {
  try {
    return fs.readdirSync(dbDir).filter(f => f !== DB_FILE && /^inventory.*\.sqlite$/i.test(f));
  } catch (e) { return []; }
}

// ---------- 사용 중 표시 (lock) ----------
// SQLite 파일 자체의 잠금은 OneDrive를 통해 다른 컴퓨터로 전달되지 않습니다.
// 그래서 별도의 lock 파일에 컴퓨터 이름과 마지막 갱신 시각을 기록하고, 다른 컴퓨터가 열 때 경고합니다.
function lockPath(dbPath) { return dbPath + '.lock'; }

function thisMachine() { return { host: os.hostname(), user: os.userInfo().username, pid: process.pid }; }

function readLock(dbPath) {
  try { return JSON.parse(fs.readFileSync(lockPath(dbPath), 'utf8')); } catch (e) { return null; }
}

// 다른 컴퓨터가 최근까지 사용 중이었다면 그 lock 정보를 반환하고, 아니면 null을 반환합니다.
function otherActiveLock(dbPath, now = Date.now(), me = thisMachine()) {
  const lk = readLock(dbPath);
  if (!lk || !lk.host) return null;
  if (lk.host === me.host) return null; // 같은 컴퓨터에서 남은 lock(비정상 종료 등)은 무시합니다.
  if (!lk.heartbeat || now - Date.parse(lk.heartbeat) > LOCK_STALE_MS) return null;
  return lk;
}

function writeLock(dbPath, now = new Date()) {
  const me = thisMachine();
  const prev = readLock(dbPath);
  const since = prev && prev.host === me.host && prev.since ? prev.since : now.toISOString();
  try {
    fs.writeFileSync(lockPath(dbPath), JSON.stringify({ ...me, since, heartbeat: now.toISOString() }), 'utf8');
  } catch (e) { /* lock 기록에 실패해도 앱 사용은 계속합니다. */ }
}

function releaseLock(dbPath) {
  const lk = readLock(dbPath);
  if (lk && lk.host === os.hostname()) { try { fs.unlinkSync(lockPath(dbPath)); } catch (e) { } }
}

module.exports = {
  DB_FILE, ONEDRIVE_SUBFOLDER, LOCK_STALE_MS,
  readConfig, writeConfig, resolveDbDir, resolveDbPath,
  detectOneDrive, isInsideOneDrive, findConflictCopies,
  readLock, otherActiveLock, writeLock, releaseLock, lockPath
};
