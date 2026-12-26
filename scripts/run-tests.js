// npm test: 테스트를 Electron의 Node로 실행합니다.
// better-sqlite3 13부터는 Node와 Electron에서 같은 파일(N-API)을 쓰므로 어느 쪽으로도 실행할 수 있습니다.
// 앱과 같은 환경에서 검사하려고 기본은 Electron의 Node로 실행합니다. (--node: 일반 node로 실행)
const { spawnSync } = require('child_process');
const path = require('path');
let electronPath;
try { electronPath = require('electron'); } catch (e) { electronPath = null; }
const testFile = path.join(__dirname, '..', 'tests', 'test.js');
const useElectron = typeof electronPath === 'string' && process.argv[2] !== '--node';
const r = spawnSync(useElectron ? electronPath : process.execPath, [testFile], {
  stdio: 'inherit',
  env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }
});
process.exit(r.status == null ? 1 : r.status);
