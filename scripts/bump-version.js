/**
 * 버전 올리기: package.json의 버전을 올리고, 버전이 적힌 다른 파일도 같은 값으로 맞춥니다.
 *
 * 사용법:
 *   node scripts/bump-version.js patch   # 4.7.0 → 4.7.1 (버그 수정)
 *   node scripts/bump-version.js minor   # 4.7.0 → 4.8.0 (기능 추가/삭제)
 *   node scripts/bump-version.js major   # 4.7.0 → 5.0.0 (호환되지 않는 큰 변경)
 *   node scripts/bump-version.js sync    # 버전은 그대로 두고 다른 파일만 맞춥니다.
 */
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');
const rel = f => path.join(root, f);

function bump(v, kind) {
  const [a, b, c] = v.split('.').map(n => parseInt(n, 10) || 0);
  if (kind === 'major') return `${a + 1}.0.0`;
  if (kind === 'minor') return `${a}.${b + 1}.0`;
  if (kind === 'patch') return `${a}.${b}.${c + 1}`;
  if (kind === 'sync') return v;
  throw new Error('Usage: node scripts/bump-version.js patch|minor|major|sync');
}

function replaceIn(file, re, fn) {
  const p = rel(file);
  if (!fs.existsSync(p)) return;
  const s = fs.readFileSync(p, 'utf8');
  const out = s.replace(re, fn);
  if (out !== s) { fs.writeFileSync(p, out, 'utf8'); console.log('  updated', file); }
}

function run(kind) {
  const pkgPath = rel('package.json');
  const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
  const prev = pkg.version;
  const next = bump(prev, kind);
  pkg.version = next;
  fs.writeFileSync(pkgPath, JSON.stringify(pkg, null, 2) + '\n', 'utf8');
  console.log(`version ${prev} → ${next}`);

  // package-lock.json: 최상위와 packages[""]의 version만 바꿉니다.
  const lockPath = rel('package-lock.json');
  if (fs.existsSync(lockPath)) {
    const lock = JSON.parse(fs.readFileSync(lockPath, 'utf8'));
    lock.version = next;
    if (lock.packages && lock.packages['']) lock.packages[''].version = next;
    fs.writeFileSync(lockPath, JSON.stringify(lock, null, 2) + '\n', 'utf8');
    console.log('  updated package-lock.json');
  }
  const short = next.split('.').slice(0, 2).join('.');
  replaceIn('src/index.html', /(id="appVer">)v[\d.]+/, `$1v${next}`);
  replaceIn('src/app.js', /^\/\/ 나만의 경영박사 v[\d.]+/m, `// 나만의 경영박사 v${short}`);
  replaceIn('tests/test.js', /나만의 경영박사 v[\d.]+ — Test Suite/, `나만의 경영박사 v${short} — Test Suite`);
  replaceIn('setup.bat', /My Business Doctor v[\d.]+/, `My Business Doctor v${short}`);
  replaceIn('build.bat', /My Business Doctor v[\d.]+/, `My Business Doctor v${short}`);
  return next;
}

if (require.main === module) {
  try { run(process.argv[2]); } catch (e) { console.error(e.message); process.exit(1); }
}
module.exports = { bump, run };
