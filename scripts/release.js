// 설치 파일을 만들어 GitHub에 올립니다. (npm run dist)
// electron-builder는 파일 두 개를 동시에 올리면서 같은 버전의 Release를 두 개 만들 때가 있습니다.
// 그러면 파일이 나뉘어 자동 업데이트가 실패하므로, Draft를 먼저 하나 만들어 두고 끝난 뒤 파일이 다 있는지 확인합니다.
const path = require('path');
const { spawnSync } = require('child_process');
const pkg = require('../package.json');
const { owner, repo } = pkg.build.publish;
const PAGE = `https://github.com/${owner}/${repo}/releases`;

// 설치 파일을 만드는 몇 분 사이에 GitHub와의 연결이 끊겨도 실패하지 않도록, 조회는 다섯 번까지 다시 시도합니다.
// Release 만들기(POST)는 두 개가 만들어질 수 있으므로 다시 시도하지 않습니다.
async function request(url, opt, wait = (ms) => new Promise((ok) => setTimeout(ok, ms))) {
  for (let n = 1; ; n++) {
    try { return await fetch(url, opt); } catch (e) {
      if (opt.method !== 'GET' || n >= 5) throw new Error('GitHub에 연결하지 못했습니다. 인터넷 연결을 확인하세요.' + (e.cause && e.cause.code ? ` (${e.cause.code})` : ''));
      await wait(n * 2000);
    }
  }
}
function github(token) {
  return async (method, url, body) => {
    const r = await request(`https://api.github.com/repos/${owner}/${repo}${url}`, {
      method, body: body && JSON.stringify(body),
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'User-Agent': repo },
    });
    if (r.status === 401) throw new Error('GH_TOKEN이 올바르지 않거나 만료되었습니다. 새 토큰으로 set GH_TOKEN=... 을 다시 실행하세요.');
    if (r.status === 403 || r.status === 404) throw new Error(`GitHub가 요청을 거부했습니다. (${r.status}) 토큰에 이 저장소의 쓰기 권한이 있는지 확인하세요.`);
    if (!r.ok) throw new Error(`GitHub 오류 (${r.status})`);
    return r.json();
  };
}
const sameVersion = async (api, v) => (await api('GET', '/releases?per_page=30')).filter((r) => r.tag_name === 'v' + v || r.tag_name === v);

// 파일을 올릴 Draft를 정확히 하나 준비합니다.
async function prepare(api, v, wait = (ms) => new Promise((ok) => setTimeout(ok, ms))) {
  let list = await sameVersion(api, v);
  if (list.some((r) => !r.draft)) throw new Error(`v${v}은 이미 게시된 버전입니다. node scripts/bump-version.js patch 로 번호를 올린 뒤 다시 실행하세요.`);
  if (list.length > 1) throw new Error(`v${v} Draft가 ${list.length}개 있습니다. ${PAGE} 에서 v${v} Draft를 모두 지운 뒤 다시 실행하세요.`);
  if (list.length === 1) return list[0].id;
  const made = await api('POST', '/releases', { tag_name: 'v' + v, name: v, draft: true });
  for (let n = 0; n < 15; n++) { // 목록에 나타나야 electron-builder가 이 Draft를 사용합니다.
    if ((await sameVersion(api, v)).some((r) => r.id === made.id)) return made.id;
    await wait(2000);
  }
  throw new Error('GitHub에 Draft가 나타나지 않습니다. 잠시 뒤 다시 실행하세요.');
}
// 자동 업데이트에 필요한 파일 중 없는 것을 돌려줍니다.
async function missing(api, id, v) {
  const names = (await api('GET', `/releases/${id}`)).assets.filter((a) => a.state === 'uploaded').map((a) => a.name);
  return [`${pkg.name}-setup-${v}.exe`, `${pkg.name}-setup-${v}.exe.blockmap`, 'latest.yml'].filter((f) => !names.includes(f));
}
async function main() {
  const token = (process.env.GH_TOKEN || '').trim(), v = pkg.version;
  if (!token) throw new Error('GH_TOKEN이 없습니다. set GH_TOKEN=본인의_토큰 을 먼저 실행하세요.');
  const api = github(token), id = await prepare(api, v);
  const cli = path.join(__dirname, '..', 'node_modules', 'electron-builder', 'cli.js');
  const run = spawnSync(process.execPath, [cli, '--win', '--publish', 'always'], { stdio: 'inherit', cwd: path.join(__dirname, '..') });
  if (run.status !== 0) throw new Error('설치 파일을 만들거나 올리지 못했습니다. 위에 나온 오류를 확인하세요.');
  let none;
  try { none = await missing(api, id, v); } catch (e) {
    throw new Error(`업로드는 끝났지만 파일이 다 올라갔는지 확인하지 못했습니다. ${e.message}\n${PAGE} 에서 v${v} Draft에 .exe, .exe.blockmap, latest.yml이 모두 있으면 게시해도 됩니다.`);
  }
  if (none.length) throw new Error(`GitHub에 올라가지 않은 파일이 있습니다: ${none.join(', ')}\n게시하지 말고 npm run dist를 다시 실행하세요.`);
  console.log(`\n[완료] v${v} 파일 3개가 모두 올라갔습니다.\n${PAGE} 에서 v${v} Draft를 열고 [Publish release]를 누르세요.`);
}
if (require.main === module) main().catch((e) => { console.error('\n[ERROR] ' + e.message); process.exitCode = 1; });
module.exports = { prepare, missing, request };
