// 앱에 연결 정보를 미리 넣습니다. (npm run connect)
// 넣어 두면 컴퓨터와 휴대폰에서 연결 설정 화면이 나오지 않고 바로 로그인 화면이 나옵니다.
// Project URL과 Publishable key는 공개되어도 되는 값입니다. (로그인해야만 기록을 볼 수 있음) secret 키와 비밀번호는 받지 않습니다.
const fs = require('fs');
const path = require('path');
const readline = require('readline/promises');
const ROOT = path.join(__dirname, '..');
const FILES = ['connection.json', 'docs/connection.json'];

function write(cfg, root = ROOT) {
  for (const f of FILES) fs.writeFileSync(path.join(root, f), JSON.stringify({ supabaseUrl: cfg.url, publishableKey: cfg.key }, null, 2) + '\n', 'utf8');
}
// 붙여 넣은 글자에서 필요한 값만 꺼냅니다. (앞에 붙은 이름=, 따옴표, 뒤에 붙은 /rest/v1, 대시보드 주소도 받습니다)
function findUrl(t) {
  t = String(t || '');
  const m = t.match(/([a-z0-9]{15,40})\.supabase\.(?:co|com)(?![a-z])/i) || t.match(/\/project\/([a-z0-9]{15,40})/i) || t.trim().match(/^["']?([a-z0-9]{20})["']?$/);
  return m ? `https://${m[1].toLowerCase()}.supabase.co` : '';
}
function findKey(t) { const m = String(t || '').match(/sb_publishable_[A-Za-z0-9_-]+|eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/); return m ? m[0] : ''; }
function isSecret(t) {
  if (/sb_secret_/.test(String(t || ''))) return true;
  try { return JSON.parse(Buffer.from(findKey(t).split('.')[1], 'base64url').toString('utf8')).role === 'service' + '_role'; } catch (_) { return false; }
}
const SECRET_MSG = 'secret 키를 넣으셨습니다. 이 키는 넣으면 안 됩니다. sb_publishable_로 시작하는 키를 복사하세요.';
// 두 값을 확인합니다. 순서를 바꿔 넣어도 됩니다. 돌려주는 값: { url, key } 또는 { error }
function parse(a, b) {
  if (isSecret(a) || isSecret(b)) return { error: SECRET_MSG };
  const url = findUrl(a) || findUrl(b), key = findKey(b) || findKey(a);
  if (!url) return { error: 'Project URL을 찾지 못했습니다. https://로 시작해서 .supabase.co로 끝나는 주소를 넣으세요.' };
  if (!key) return { error: 'Publishable key를 찾지 못했습니다. sb_publishable_로 시작하는 키 전체를 넣으세요.' };
  return { url, key };
}
async function main() {
  let [a, b] = process.argv.slice(2), cfg = a ? parse(a, b) : null;
  if (!a) {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    for (let n = 0; n < 5; n++) {
      a = await rl.question('Project URL (https://xxxx.supabase.co): ');
      b = await rl.question('Publishable key (sb_publishable_...): ');
      cfg = parse(a, b);
      if (!cfg.error) break;
      console.log('\n[다시 입력해 주세요] ' + cfg.error + '\n');
    }
    rl.close();
  }
  if (cfg.error) { console.error('\n[ERROR] ' + cfg.error); process.exit(1); }
  write(cfg);
  console.log('\n저장했습니다: ' + FILES.join(', ') + '\n연결할 주소: ' + cfg.url + '\n이제 npm run dist로 만드는 설치 파일과 휴대폰 앱은 로그인만 하면 됩니다.');
}
if (require.main === module) main();
module.exports = { write, parse };
