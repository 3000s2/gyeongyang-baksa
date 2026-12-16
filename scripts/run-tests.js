// npm test: 테스트를 Electron의 Node로 실행합니다.
// npm install 뒤에는 better-sqlite3가 앱(Electron)용으로 다시 빌드되므로, 일반 node로는 불러올 수 없습니다.
// ELECTRON_RUN_AS_NODE=1 로 Electron을 Node처럼 실행하면 같은 라이브러리를 그대로 쓸 수 있습니다.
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
