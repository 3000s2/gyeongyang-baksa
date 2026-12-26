// 나만의 경영박사 v6.1
// SQL 작성 규칙: 이 파일의 SQL은 Supabase(PostgreSQL)와 오프라인 사본(SQLite)에서 모두 실행됩니다.
// 그래서 두 DB에서 같은 뜻인 문법만 씁니다. 예) 월: SUBSTR(date,1,7) / 검색: LOWER(col) LIKE LOWER(?) / 새 id: INSERT ... RETURNING id
const $=s=>document.querySelector(s);const $$=s=>document.querySelectorAll(s);
// Windows Electron 문제: 브라우저 기본 confirm/alert 창을 닫은 뒤 입력칸에 글자가 안 들어갑니다.
// 같은 사용법(동기식)을 유지하면서 Electron 대화상자로 바꿔 보여 줍니다. (electron/main.js의 dlg-confirm / dlg-alert)
if(window.api?.confirmSync){window.confirm=m=>window.api.confirmSync(m);window.alert=m=>{window.api.alertSync(m);};}
// DB 저장(apiRun)이 실패하면 알려 줍니다. (오프라인 보기 전용이거나 인터넷이 끊긴 경우 등)
// DB 조회(apiQuery)가 인터넷 문제로 실패하면 화면 아래에 안내 띠를 보여 줍니다.
const apiQuery=async(sql,params)=>{const r=await window.api.query(sql,params);if(r&&r.ok===false&&/인터넷|Supabase에 접속/.test(r.error||''))showConnLost();return r;};
function showConnLost(){
  if(document.getElementById('offBar')||window._appMode!=='online')return;
  const b=document.createElement('div');b.id='offBar';
  b.innerHTML='인터넷 연결이 끊겼거나 Supabase에 접속할 수 없습니다. <button onclick="doReconnect()">다시 연결 / 오프라인 보기</button>';
  document.body.appendChild(b);
}
const CONFLICT_MSG='다른 사람(또는 다른 기기)이 이 항목을 먼저 바꿨거나 지웠습니다. 창을 닫고 다시 열어서 바뀐 내용을 확인한 뒤 다시 저장하세요.';
const apiRun=async(sql,params)=>{const r=await window.api.run(sql,params);if(r&&r.ok===false)alert('저장하지 못했습니다.\n'+(r.error||''));return r;};
// 금액: $1,234.50, 마이너스는 −$38.98 (모두 캐나다 달러)
const fC=n=>{const v=Math.round((Number(n)||0)*100)/100;return (v<0?'−$':'$')+Math.abs(v).toLocaleString('en-CA',{minimumFractionDigits:2,maximumFractionDigits:2});};
const fN=n=>Number(n||0).toLocaleString();
// 결제 상태와 결제 방법도 DB 값은 그대로 두고 화면에만 한국어로 보여 줍니다.
const PAY_LABEL={Paid:'입금 완료',Partial:'일부 입금',Unpaid:'미입금',Cancelled:'취소됨'};
const payL=s=>PAY_LABEL[s||'Unpaid']||s;
const METHOD_LABEL={CASH:'현금','E-transfer':'이체 (E-transfer)',Cheque:'체크 (Cheque)'};
// 결제 방법 고르기 (주문 입력)
const methodOpts=sel=>Object.keys(METHOD_LABEL).map(k=>`<option value="${k}"${k===(sel||'CASH')?' selected':''}>${esc(METHOD_LABEL[k])}</option>`).join('');
const methodL=m=>METHOD_LABEL[m]||m||'';
// 지출 항목: T2125의 줄 번호, 한국어 이름, 영어 이름 (docs/core.js의 EXP_CATS와 같아야 합니다. 테스트가 확인)
// 최종 분류는 회계사와 확인하세요. DB에는 줄 번호만 저장합니다.
// ===== EXP_CATS START =====
const EXP_CATS = [
  ['8320','식자재·재료 구입 (매출원가)','Purchases (cost of goods sold)'],
  ['8450','포장재 등 기타 원가 (매출원가)','Other costs (cost of goods sold)'],
  ['8521','광고','Advertising'],
  ['8523','식사·접대','Meals and entertainment'],
  ['8590','못 받은 돈 (대손)','Bad debts'],
  ['8690','보험','Insurance'],
  ['8710','이자·은행 수수료','Interest and bank charges'],
  ['8760','사업세·면허·회비','Business taxes, licences and memberships'],
  ['8810','사무 비용 (소모품)','Office expenses'],
  ['8811','문구·사무용품','Office stationery and supplies'],
  ['8860','전문가 비용 (회계·법률)','Professional fees'],
  ['8871','관리·행정 수수료','Management and administration fees'],
  ['8910','임대료','Rent'],
  ['8960','수리·유지보수','Repairs and maintenance'],
  ['9060','급여·복리후생','Salaries, wages and benefits'],
  ['9180','재산세','Property taxes'],
  ['9200','출장비','Travel expenses'],
  ['9220','공과금 (전기·수도·전화·인터넷)','Utilities'],
  ['9224','연료비 (차량 제외)','Fuel costs (except motor vehicles)'],
  ['9270','기타 비용','Other expenses'],
  ['9275','배송·운송비','Delivery, freight and express'],
  ['9281','차량 비용','Motor vehicle expenses'],
  ['9936','장비 구입 (감가상각 CCA)','Capital cost allowance (equipment)'],
  ['9945','집 사업 공간 비용','Business-use-of-home expenses']
];
// ===== EXP_CATS END =====
const catL=c=>{const x=EXP_CATS.find(e=>e[0]===c);return x?`${x[0]} ${x[1]}`:(c?String(c):'미분류');};
const catEn=c=>{const x=EXP_CATS.find(e=>e[0]===c);return x?`${x[0]} ${x[2]}`:(c?String(c):'Uncategorized');};
const catOptions=sel=>`<option value="">항목 선택 (미분류)</option>${EXP_CATS.map(e=>`<option value="${e[0]}"${e[0]===sel?' selected':''}>${e[0]} ${esc(e[1])}</option>`).join('')}`;
// ===== NAME MATCH START =====
// 가게 이름을 비교하기 쉽게 바꿉니다. 소문자로 바꾸고, 지점 번호(#123), 기호, 띄어쓰기, 숫자,
// store/inc/ltd 같은 말을 뺍니다. 예: 'H MART #123' → 'hmart', 'Galleria Supermarket Inc.' → 'galleriasupermarket'
// supabase/setup.sql의 norm_name()과 규칙이 같습니다. (테스트가 확인)
const NAME_STOPWORDS = ['store', 'inc', 'ltd', 'co', 'corp', 'the'];
function normName(s) {
  return String(s || '').toLowerCase().replace(/#\s*[0-9]+/g, '')
    .split(/[^a-z가-힣0-9]+/).filter(t => t && !NAME_STOPWORDS.includes(t)).join('')
    .replace(/[0-9]+/g, '');
}
// 메모의 '가맹점: H Mart'에서 가게 이름을 꺼냅니다.
function merchantOf(note) {
  const m = /가맹점:\s*([^\n,|]+)/.exec(String(note || ''));
  return m ? m[1].trim() : '';
}
// 같은 가게로 볼지: 바꾼 이름이 같거나, 짧은 쪽이 4글자 이상이면서 한쪽이 다른 쪽으로 시작하면 같은 가게입니다.
// 예: 'galleria'와 'galleriasupermarket'은 같은 가게, 'hmart'와 'hmartexpress'는 같은 가게
function sameShop(a, b) {
  if (!a || !b) return false;
  if (a === b) return true;
  return Math.min(a.length, b.length) >= 4 && (a.startsWith(b) || b.startsWith(a));
}
// rows: 지난 지출 (최신순) [{name, note, category}]
// 돌려주는 함수에 {name, merchant}를 넣으면 비슷한 가게의 가장 최근 지출을 찾아 {name, category}를 돌려줍니다.
// 항목은 가게(가맹점)가 비슷한 지출을 먼저 보고, 없으면 지출 이름이 비슷한 지출을 봅니다.
function makeSuggester(rows) {
  const list = (rows || []).map(r => ({ name: r.name || '', category: r.category || '', n: normName(r.name), m: normName(merchantOf(r.note)) }));
  return ({ name, merchant }) => {
    const tm = normName(merchant), tn = normName(name);
    const shop = tm ? list.find(r => sameShop(r.m, tm)) : null;
    const cat = (tm ? list.find(r => r.category && sameShop(r.m, tm)) : null) || (tn ? list.find(r => r.category && sameShop(r.n, tn)) : null);
    return { name: shop ? shop.name : '', category: cat ? cat.category : '' };
  };
}
// ===== NAME MATCH END =====
// 지난 지출로 비슷한 가게를 찾는 함수를 만듭니다. (지출 이름 · 항목 자동 채우기)
async function loadSuggester(){
  const r=await apiQuery("SELECT name,note,category FROM expenses ORDER BY id DESC LIMIT 2000");
  return makeSuggester(r.data||[]);
}
const OS_LABEL={pending:'대기',accepted:'접수',canceled:'취소',cancelled:'취소',rejected:'거절',missed:'놓침'};
// 날짜는 모두 이 컴퓨터의 로컬 시간 기준으로 계산합니다. (toISOString()은 UTC라서 저녁에 하루가 밀립니다.)
const ymd=d=>`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
const today=()=>ymd(new Date());
const monthAgo=(m=1)=>{const d=new Date();d.setMonth(d.getMonth()-m);return ymd(d);};
const fSize=b=>b<1024?b+'B':b<1048576?(b/1024).toFixed(1)+'KB':(b/1048576).toFixed(1)+'MB';
// HTML에 넣는 모든 사용자 데이터는 esc()를 거칩니다. (&, ", ', <, > 를 문자 그대로 보이도록 바꿉니다)
const esc=s=>String(s??'').replace(/&/g,'&amp;').replace(/"/g,'&quot;').replace(/'/g,'&#39;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
const PG=50;
// 매출 집계에서 제외할 주문: 결제 상태를 Cancelled로 바꾼 주문과 주문 상태가 취소/거절/누락인 주문
const ACT_PO="payment_status!='Cancelled' AND COALESCE(order_status,'') NOT IN ('canceled','cancelled','rejected','missed')";
const ACT_PO_A="po.payment_status!='Cancelled' AND COALESCE(po.order_status,'') NOT IN ('canceled','cancelled','rejected','missed')";

// ---- Auto-Update UI ----
// 화면 맨 위 알림 띠. main 프로세스가 보내는 update-status 상태에 따라 내용을 바꿉니다.
let _updDismissed='';   // '나중에'를 누른 버전 (자동 확인 때 같은 버전은 다시 띄우지 않음)
let _updVersion='';
function updBar(html,bg){
  let bar=document.getElementById('updateBar');
  if(!bar){
    bar=document.createElement('div');bar.id='updateBar';
    bar.style.cssText='position:fixed;top:0;left:0;right:0;z-index:999999;color:#fff;padding:9px 20px;display:flex;align-items:center;justify-content:center;gap:10px;font-size:0.9em;box-shadow:0 2px 8px rgba(0,0,0,0.2)';
    document.body.appendChild(bar);
    document.body.style.paddingTop='44px';
  }
  bar.style.background=bg||'#2140C4';
  bar.innerHTML=html;
}
function updClose(){const b=document.getElementById('updateBar');if(b)b.remove();document.body.style.paddingTop='0';}
function updToast(html,bg,ms){updBar(html,bg);setTimeout(updClose,ms||3500);}
const updBtn=(label,onclick,primary)=>`<button onclick="${onclick}" style="background:${primary?'#fff':'transparent'};color:${primary?'#2140C4':'#fff'};border:${primary?'none':'1px solid rgba(255,255,255,.6)'};padding:5px 14px;border-radius:4px;cursor:pointer;font-weight:${primary?'bold':'normal'}">${label}</button>`;
const fMB=b=>(b/1048576).toFixed(1)+'MB';

window.updLater=()=>{_updDismissed=_updVersion;updClose();};
window.updDownload=()=>{window.api.updateDownload();};
window.updCheckNow=()=>{window.api.updateCheck();};
window.updNotes=()=>{window.api.updateOpenNotes(_updVersion);};

if(window.api?.onUpdateStatus){
  window.api.onUpdateStatus(p=>{
    switch(p.state){
      case 'checking':
        updBar('업데이트를 확인하는 중...','#4A556F');break;
      case 'available':
        _updVersion=p.version||'';
        if(!p.manual&&_updDismissed&&_updDismissed===_updVersion)return;
        updBar(`새 버전 <strong>v${esc(p.version)}</strong>이 있습니다. (현재 v${esc(window._appVersion||'')}) ${updBtn('업데이트','updDownload()',true)} ${updBtn('변경 내용','updNotes()')} ${updBtn('나중에','updLater()')}`);
        break;
      case 'downloading':{
        const pct=Math.max(0,Math.min(100,p.percent||0));
        const size=p.total?` (${fMB(p.transferred||0)} / ${fMB(p.total)})`:'';
        updBar(`업데이트 다운로드 중 ${pct}%${size} <span style="display:inline-block;width:160px;height:8px;background:rgba(255,255,255,.3);border-radius:4px;overflow:hidden"><span style="display:block;height:100%;width:${pct}%;background:#fff"></span></span>`);
        break;}
      case 'downloaded':
        updBar(`업데이트 준비 완료${p.version?` (v${esc(p.version)})`:''}. ${updBtn('지금 재시작해서 설치','window.api.updateInstall()',true)} ${updBtn('나중에','updClose()')} <span style="font-size:.85em;opacity:.9">앱을 닫으면 자동으로 설치됩니다</span>`,'#1B7F5A');
        break;
      case 'latest':
        updToast(`최신 버전입니다 (v${esc(p.version)})`,'#1B7F5A');break;
      case 'dev':
        updToast(`개발 모드(npm start)에서는 업데이트를 확인할 수 없습니다. 설치한 앱에서 확인하세요. (v${esc(p.version)})`,'#4A556F',5000);break;
      case 'error':
        updBar(`${p.duringDownload?'업데이트 다운로드에 실패했습니다':'업데이트를 확인하지 못했습니다'}. 인터넷 연결을 확인하세요. ${updBtn('다시 시도',p.duringDownload?'updDownload()':'updCheckNow()',true)} ${updBtn('닫기','updClose()')}`,'#B93A08');
        break;
    }
  });
}

// ---- Menu Bar Actions ----
if(window.api?.onMenuAction){
  window.api.onMenuAction((action)=>{
    switch(action){
      case 'backup': if(window._appMode)window.api.backupNow().then(r=>updToast(r.ok?'로컬 백업을 저장했습니다':''+esc(r.error||'백업 실패'),r.ok?'#1B7F5A':'#B93A08',4000)); break;
      case 'settings': if(window._appMode)nav('backup'); break;
      case 'logout': if(window._appMode)window.doLogout?.(); break;
      case 'guide': openM(`<h3>사용 가이드</h3>
        <div style="max-height:60vh;overflow-y:auto;line-height:1.8">
          <h4>경영 현황</h4><p>이번 주, 이번 달, 올해의 매출과 지출, 받을 돈을 한눈에 봅니다. [이번에 만들 것]은 아직 배달하지 않은 주문과 만들어 둔 재고를 비교해서 얼마나 만들어야 하는지 보여 줍니다. 매출과 지출은 HST를 뺀 금액이고, HST는 받은 것과 낸 것을 따로 보여 줍니다.</p>
          <h4>주문</h4><p>[새 주문]으로 주문을 넣습니다. 목록에서 주문을 누르면 오른쪽에 자세한 내용이 나오고, [현금으로 받음] [이체로 받음] [체크로 받음]을 한 번 누르면 입금이 기록됩니다. 잘못 눌렀으면 화면 아래의 [취소]를 누르세요. 위아래 화살표 키로도 주문을 고를 수 있습니다.</p>
          <h4>받을 돈</h4><p>아직 다 받지 못한 돈을 거래처별로 모아서 보여 줍니다. 여러 주문을 골라 한 번에 입금하면 오래된 주문부터 채웁니다.</p>
          <h4>지출</h4><p>지출을 항목별로 기록합니다. [영수증 자동 입력]을 쓰면 영수증 사진에서 상호, 날짜, 금액, HST를 읽어 줍니다. 휴대폰 앱에서 찍은 영수증도 여기서 확인합니다.</p>
          <h4>제품과 재고</h4><p>파는 제품과 가격을 등록합니다. 미리 만들어 두었으면 [만들었어요]를 누르세요. 배달 전 주문을 빼고 얼마나 남는지, 얼마나 더 만들어야 하는지 보여 줍니다. 배달 완료로 표시하면 재고에서 자동으로 빠집니다.</p>
          <h4>거래처</h4><p>이름, 전화, 주소, 노트를 등록합니다. 같은 이름이 있으면 A, B, C를 붙여 구분합니다. 노트는 그 거래처의 주문을 넣을 때 알림으로 뜨므로 알레르기 같은 내용을 적어 두세요. 주문이 있는 거래처는 지우는 대신 숨길 수 있습니다.</p>
          <h4>거래처 리포트</h4><p>거래처마다 매출과 제일 많이 시킨 음식을 보여 줍니다.</p>
          <h4>세금 자료</h4><p>매출, 항목별 지출(T2125), 받은 HST와 낸 HST를 모아 엑셀로 만들어 줍니다. 공제와 납부액은 회계사가 계산합니다.</p>
          <h4>배달 경로 최적화</h4><p>Google 지도로 배달 순서를 정합니다. 회사 정보 화면에서 API 키를 먼저 설정해야 합니다.</p>
          <h4>백업 · 연결</h4><p>데이터는 Supabase(온라인 DB)에 저장되어 여러 컴퓨터에서 동시에 쓸 수 있습니다. 만약을 대비해 고른 폴더에 사본을 자동으로 저장하고, 인터넷이 끊기면 그 사본을 보기 전용으로 열 수 있습니다.</p>
          <h4>업데이트</h4><p>새 버전이 나오면 화면 맨 위에 알림이 뜹니다. 직접 확인하려면 도움말 메뉴의 '업데이트 확인'이나 오른쪽 위 버전 표시를 누르세요.</p>
        </div>
        <div style="text-align:right;margin-top:16px"><button class="btn gray" onclick="closeM()">닫기</button></div>`, 'modal-lg');
        break;
    }
  });
}

const _f={
  dash:{k:'m',from:monthAgo(1),to:today()},
  po:{from:monthAgo(3),to:today(),sr:''},
  exp:{from:monthAgo(3),to:today(),sr:'',cat:''},
  cr:{cid:'',from:monthAgo(12),to:today()}
};

function nav(p){$$('.nav').forEach(n=>n.classList.toggle('active',n.dataset.p===p));load(p);}
let _mdt=null;
document.addEventListener('DOMContentLoaded',()=>{const mod=$('#mod');mod.addEventListener('mousedown',e=>{_mdt=e.target;});mod.addEventListener('mouseup',e=>{if(e.target===mod&&_mdt===mod)closeM();_mdt=null;});});
function closeM(){$('#mod').style.display='none';}
function openM(h,cls){const box=$('#modBox');box.className='modal-box'+(cls?' '+cls:'');box.innerHTML=h;$('#mod').style.display='flex';setTimeout(()=>{const f=$('#modBox input:not([type=hidden]):not([disabled])');if(f)f.focus();},100);}

function showLoading(el){if(typeof el==='string')el=$(el);if(el)el.innerHTML='<div class="loading">불러오는 중...</div>';}
function showInlineErr(msg){const box=$('#modBox');if(!box)return;let e=box.querySelector('.inline-err');if(!e){e=document.createElement('div');e.className='inline-err';box.prepend(e);}e.innerHTML=`<div class="info-box err" style="margin-bottom:12px">${msg}</div>`;setTimeout(()=>{if(e)e.innerHTML='';},3000);}

function validate(rules){let ok=true;$$('.error').forEach(e=>e.classList.remove('error'));$$('.error-msg').forEach(e=>e.remove());
  for(const{id,label,type,min,max}of rules){const el=$('#'+id);if(!el)continue;let val=el.value,err='';
    if(type==='required'&&!val.trim())err=`${label}을(를) 입력하세요`;
    if(type==='number'){const n=parseFloat(val);if(isNaN(n))err=`${label}: 숫자를 입력하세요`;else if(min!==undefined&&n<min)err=`${label}: ${min} 이상이어야 합니다`;else if(max!==undefined&&n>max)err=`${label}: ${max} 이하여야 합니다`;}
    if(type==='select'&&!val)err=`${label}을(를) 선택하세요`;
    if(type==='date'&&!val)err=`${label}을(를) 입력하세요`;
    if(err){el.classList.add('error');const m=document.createElement('div');m.className='error-msg';m.innerText=err;el.parentNode.appendChild(m);ok=false;}}return ok;}

if(window.Chart){Chart.defaults.font.family="'IBM Plex Sans KR','Malgun Gothic',sans-serif";Chart.defaults.font.size=13;Chart.defaults.color='#4A556F';Chart.defaults.borderColor='#E3E7F0';}
let _ch=[];function destroyCharts(){_ch.forEach(c=>c.destroy());_ch=[];}
function makeChart(id,cfg){const c=document.getElementById(id);if(!c)return;const ch=new Chart(c,cfg);_ch.push(ch);return ch;}

function renderPager(total,cur,fn){const tp=Math.ceil(total/PG);if(tp<=1)return `<div class="pager"><span>${fN(total)}건</span></div>`;
  let h='<div class="pager">';h+=`<button ${cur<=1?'disabled':''} onclick="${fn}(1)">«</button><button ${cur<=1?'disabled':''} onclick="${fn}(${cur-1})">‹</button>`;
  const s=Math.max(1,cur-2),e=Math.min(tp,cur+2);for(let i=s;i<=e;i++)h+=`<button class="${i===cur?'active':''}" onclick="${fn}(${i})">${i}</button>`;
  h+=`<button ${cur>=tp?'disabled':''} onclick="${fn}(${cur+1})">›</button><button ${cur>=tp?'disabled':''} onclick="${fn}(${tp})">»</button>`;
  h+=`<span>${fN(total)}건 중 ${(cur-1)*PG+1}-${Math.min(cur*PG,total)}</span></div>`;return h;}

// Autocomplete helper — creates a dropdown list below an input
function setupAutocomplete(inputId, getData, onSelect) {
  const inp = $('#'+inputId);
  if(!inp) return;
  // Remove any existing autocomplete list on this input's container
  const container = inp.closest('[style*="position"]') || inp.parentNode;
  const existing = container.querySelector('.autocomplete-list');
  if(existing) existing.remove();

  let listEl = document.createElement('div');
  listEl.className = 'autocomplete-list';
  // Only set position:relative if not already set
  if(!container.style.position) container.style.position = 'relative';
  container.appendChild(listEl);

  const hideList = () => { listEl.style.display = 'none'; listEl.style.pointerEvents = 'none'; };
  const showList = () => { listEl.style.display = 'block'; listEl.style.pointerEvents = 'auto'; };
  hideList();

  inp.addEventListener('input', async () => {
    const val = inp.value.trim();
    if(val.length < 1) { listEl.innerHTML = ''; hideList(); return; }
    const items = await getData(val);
    if(items.length === 0) { listEl.innerHTML = ''; hideList(); return; }
    listEl.innerHTML = items.map((it,i) => `<div class="ac-item" data-idx="${i}">${esc(it.display)}</div>`).join('');
    showList();
    listEl.querySelectorAll('.ac-item').forEach((el,i) => {
      el.addEventListener('mousedown', (e) => {
        e.preventDefault();
        onSelect(items[i]);
        listEl.innerHTML = '';
        hideList();
      });
    });
  });
  inp.addEventListener('blur', () => { setTimeout(hideList, 200); });
  inp.addEventListener('focus', () => { if(listEl.innerHTML) showList(); });
}

// Keyboard shortcuts
document.addEventListener('keydown',e=>{if($('#mod').style.display==='flex'&&e.key==='Escape')closeM();});

// ============================================================
// 현황 (첫 화면)
// 매출과 지출은 HST를 뺀 금액입니다. HST는 '받은 HST / 낸 HST'로 따로 보여 줍니다.
// ============================================================
const PERIODS=[['w','이번 주'],['m','이번 달'],['y','올해'],['c','직접 고르기']];
// 기간과, 비교할 지난 기간(같은 날짜까지)을 정합니다.
function dashRange(k){
  const n=new Date(),d=(y,m,x)=>ymd(new Date(y,m,x)),Y=n.getFullYear(),M=n.getMonth(),D=n.getDate();
  if(k==='w'){const off=(n.getDay()+6)%7;return {from:d(Y,M,D-off),to:today(),pf:d(Y,M,D-off-7),pt:d(Y,M,D-7),prev:'지난주'};}
  if(k==='y')return {from:d(Y,0,1),to:today(),pf:d(Y-1,0,1),pt:d(Y-1,M,Math.min(D,new Date(Y-1,M+1,0).getDate())),prev:'작년'};
  if(k==='c')return {from:_f.dash.from,to:_f.dash.to};
  return {from:d(Y,M,1),to:today(),pf:d(Y,M-1,1),pt:d(Y,M-1,Math.min(D,new Date(Y,M,0).getDate())),prev:'지난달'};
}
async function loadDash(){destroyCharts();$('#hd').innerText='경영 현황';
  $('#hdAct').innerHTML=`<div class="seg" role="group" aria-label="기간">${PERIODS.map(([k,l])=>`<button data-k="${k}" class="${_f.dash.k===k?'on':''}" onclick="dashPeriod('${k}')">${l}</button>`).join('')}</div>`;
  $('#ct').innerHTML=`<div class="filter-bar ${_f.dash.k==='c'?'':'hidden'}" id="dashCustom">
    <div class="fg"><label>시작일</label><input type="date" id="dFrom" value="${_f.dash.from}" onchange="dashDates()"></div>
    <div class="fg"><label>종료일</label><input type="date" id="dTo" value="${_f.dash.to}" onchange="dashDates()"></div></div>
    <div id="dashC"><div class="loading">불러오는 중...</div></div>`;
  refreshDash();}
window.dashPeriod=k=>{_f.dash.k=k;$$('#hdAct .seg button').forEach(b=>b.classList.toggle('on',b.dataset.k===k));$('#dashCustom').classList.toggle('hidden',k!=='c');refreshDash();};
window.dashDates=()=>{_f.dash.from=$('#dFrom').value||_f.dash.from;_f.dash.to=$('#dTo').value||_f.dash.to;refreshDash();};

// 배달 예정일 글자 (docs/core.js의 dueLabel과 같은 규칙)
function dueText(d){
  if(!d)return {late:false,n:null,text:'날짜 미정'};
  const a=new Date(d+'T12:00:00'),n=Math.round((a-new Date(today()+'T12:00:00'))/86400000);
  const day=`${a.getMonth()+1}월 ${a.getDate()}일 (${'일월화수목금토'[a.getDay()]})`;
  return {late:n<0,n,text:n<0?`${day}, ${-n}일 늦음`:n===0?`오늘, ${day}`:n===1?`내일, ${day}`:day};
}
// 배달할 주문과 이번에 만들 것: 아직 배달하지 않은 주문의 제품별 수량에서 만들어 둔 재고를 뺍니다.
// 범위를 좁혀도 늦은 배달과 날짜 미정 주문은 항상 넣습니다.
const MK=[['0','오늘까지'],['7','7일 안'],['all','전체']];
let _mk='all',_mkData={rows:[],stock:[]};
window.dashMake=k=>{_mk=k;drawMake();};
const itemText=l=>l.map(i=>esc(i.pname)+' '+esc(fQ(i.qty))).join(', ');
function drawMake(){const box=$('#dashMk');if(!box)return;
  const orders=[],byId={};
  for(const r of _mkData.rows){let o=byId[r.id];if(!o){o=byId[r.id]={id:r.id,cn:r.cn,cnote:r.cnote,due:dueText(r.dd),items:[]};orders.push(o);}if(r.pname)o.items.push(r);}
  const inR=orders.filter(o=>_mk==='all'||o.due.n===null||o.due.n<=Number(_mk)),out=orders.length-inR.length;
  const need={};
  for(const o of inR)for(const i of o.items){const k=i.cat||'x'+i.pname,s=_mkData.stock.find(x=>x.id===i.cat);
    const n=need[k]=need[k]||{name:s?s.name:i.pname,unit:s?s.unit:'',q:0,have:s?s.on_hand:0};n.q+=Number(i.qty);}
  const list=Object.values(need).map(n=>({...n,make:Math.max(Math.round((n.q-n.have)*1000)/1000,0)})).sort((a,b)=>(b.make>0)-(a.make>0)||a.name.localeCompare(b.name));
  const seg=`<div class="seg" role="group" aria-label="배달 예정일 범위">${MK.map(([k,l])=>`<button class="${_mk===k?'on':''}" onclick="dashMake('${k}')">${l}</button>`).join('')}</div>`;
  box.innerHTML=`<section class="panel"><div class="ph"><h3>이번에 만들 것</h3>${seg}</div>
      ${list.length?`<table class="plain"><tr><th>제품</th><th class="r">배달할 수량</th><th class="r">만들어 둔 재고</th><th class="r">만들 수량</th></tr>${list.map(n=>`<tr><td class="text-bold">${esc(n.name)}</td><td class="r">${esc(fQ(n.q,n.unit))}</td><td class="r">${esc(fQ(n.have,n.unit))}</td><td class="r">${n.make>0?`<b class="mk">${esc(fQ(n.make,n.unit))}</b>`:'<span class="text-green">재고로 충분</span>'}</td></tr>`).join('')}</table>`:'<p class="empty">배달할 주문이 없습니다.</p>'}
      ${out?`<div class="hint">배달 예정일이 더 뒤인 주문 ${fN(out)}건은 넣지 않았습니다.</div>`:''}<div style="margin-top:8px"><a href="#" onclick="event.preventDefault();nav('catalog')">만든 수량 입력하기</a></div></section>
    <section class="panel"><div class="ph"><h3>배달할 주문 ${fN(inR.length)}건</h3></div>
      <div class="dlist">${inR.length?inR.map(o=>`<button class="drow" onclick="viewPO(${o.id})"><span class="dd ${o.due.late?'text-red':''}">${esc(o.due.text)}</span><span><b>${esc(o.cn||'(거래처 없음)')}</b> ${itemText(o.items)}${o.cnote?`<span class="note-tag dn">${esc(o.cnote)}</span>`:''}</span></button>`).join(''):'<p class="empty">배달할 주문이 없습니다.</p>'}</div></section>`;
}

window.refreshDash=async()=>{const box=$('#dashC');if(!box)return;destroyCharts();
  const R=dashRange(_f.dash.k);
  const revQ=(a,b)=>apiQuery("SELECT COUNT(*) as cnt,COALESCE(SUM(total-tax_hst),0) as s,COALESCE(SUM(tax_hst),0) as h FROM purchase_orders WHERE "+ACT_PO+" AND order_date>=? AND order_date<=?",[a,b]).then(r=>(r.data||[])[0]||{cnt:0,s:0,h:0});
  const expQ=(a,b)=>apiQuery("SELECT COUNT(*) as cnt,COALESCE(SUM(amount),0) as s,COALESCE(SUM(tax_hst),0) as h FROM expenses WHERE date>=? AND date<=?",[a,b]).then(r=>(r.data||[])[0]||{cnt:0,s:0,h:0});
  const n=new Date(),m0=ymd(new Date(n.getFullYear(),n.getMonth()-5,1));
  const [rev,exp,prev,pexp,due,moR,moE,top,custs,stock,dr,und]=await Promise.all([
    revQ(R.from,R.to),expQ(R.from,R.to),R.pf?revQ(R.pf,R.pt):null,R.pf?expQ(R.pf,R.pt):null,
    apiQuery("SELECT customer_id as cid,order_date as d,total-paid_amount as rem FROM purchase_orders WHERE "+ACT_PO+" AND payment_status IN ('Unpaid','Partial') AND total-paid_amount>0.004"),
    apiQuery("SELECT SUBSTR(order_date,1,7) as m,SUM(total-tax_hst) as s FROM purchase_orders WHERE "+ACT_PO+" AND order_date>=? AND order_date<=? GROUP BY SUBSTR(order_date,1,7)",[m0,today()]),
    apiQuery("SELECT SUBSTR(date,1,7) as m,SUM(amount) as s FROM expenses WHERE date>=? AND date<=? GROUP BY SUBSTR(date,1,7)",[m0,today()]),
    apiQuery("SELECT pi.product_name as name,SUM(pi.qty) as q,SUM(pi.total) as a FROM purchase_orders po JOIN po_items pi ON pi.po_id=po.id WHERE "+ACT_PO_A+" AND po.order_date>=? AND po.order_date<=? GROUP BY pi.product_name ORDER BY a DESC LIMIT 6",[R.from,R.to]),
    apiQuery("SELECT c.id,c.name,SUM(po.total-po.tax_hst) as s FROM purchase_orders po JOIN customers c ON c.id=po.customer_id WHERE "+ACT_PO_A+" AND po.order_date>=? AND po.order_date<=? GROUP BY c.id,c.name ORDER BY s DESC LIMIT 6",[R.from,R.to]),
    loadStock(),
    apiQuery("SELECT COUNT(*) as c FROM expense_drafts WHERE status='pending'"),
    apiQuery("SELECT po.id,COALESCE(po.delivery_date,'') as dd,c.name as cn,c.note as cnote,pi.catalog_id as cat,pi.product_name as pname,pi.qty FROM purchase_orders po LEFT JOIN customers c ON c.id=po.customer_id LEFT JOIN po_items pi ON pi.po_id=po.id WHERE COALESCE(po.delivered,0)=0 AND "+ACT_PO_A+" ORDER BY CASE WHEN COALESCE(po.delivery_date,'')='' THEN 1 ELSE 0 END,po.delivery_date,po.id,pi.id")]);
  _mkData={rows:und.data||[],stock};
  if(!$('#dashC'))return;
  const cmp=(a,b)=>{if(!R.pf)return `${esc(R.from)} ~ ${esc(R.to)}`;if(!(b>0))return R.prev+' 자료가 없습니다';const p=Math.round((a-b)/b*100);return p===0?R.prev+' 같은 기간과 같음':`${R.prev} 같은 기간보다 ${Math.abs(p)}% ${p>0?'증가':'감소'}`;};
  const dues=due.data||[];const dueSum=dues.reduce((t,x)=>t+x.rem,0);
  const age=d=>Math.floor((new Date(today())-new Date(d))/86400000);
  const g=[0,0,0];for(const x of dues){const a=age(x.d);g[a<=7?0:a<=30?1:2]+=x.rem;}
  const net=rev.s-exp.s,pnet=prev?prev.s-pexp.s:0;
  const kpi=(l,v,sub,cls,go)=>`<button class="kpi" onclick="nav('${go}')"><span class="kl">${l}</span><span class="kv ${cls||''}">${v}</span><span class="ks">${sub}</span></button>`;
  const pend=(dr.data||[{}])[0]?.c||0;
  const maxC=Math.max(1,...(custs.data||[]).map(c=>c.s));
  box.innerHTML=`
    <div class="kpis">
      ${kpi('매출 (HST 제외)',fC(rev.s),cmp(rev.s,prev?.s),'','po')}
      ${kpi('지출 (HST 제외)',fC(exp.s),cmp(exp.s,pexp?.s),'','expense')}
      ${kpi('남은 돈',fC(net),R.pf?`${R.prev} 같은 기간 ${fC(pnet)}`:'매출에서 지출을 뺀 금액','accent','taxReport')}
      ${kpi('받을 돈',fC(dueSum),`거래처 ${fN(new Set(dues.map(x=>x.cid)).size)}곳, 주문 ${fN(dues.length)}건`,dueSum>0?'owed':'','receivable')}
    </div>
    ${pend?`<div class="info-box warn">확인을 기다리는 영수증이 ${fN(pend)}장 있습니다. <button class="act-btn" onclick="nav('expense');setTimeout(()=>openAiReceipts(),300)">확인하기</button></div>`:''}
    <div class="g11" id="dashMk" style="margin-bottom:16px"></div>
    <div class="g21">
      <section class="panel"><h3>월별 매출과 지출 <small>최근 6개월, HST 제외</small></h3><div style="height:300px"><canvas id="chMo"></canvas></div></section>
      <div class="col">
        <section class="panel"><h3>받을 돈 ${fC(dueSum)}</h3>
          ${dueSum>0?`<div class="stack">${g.map((v,i)=>v>0?`<i style="flex:${v};background:${['#A9B8F5','#F0A35E','#D9480F'][i]}"></i>`:'').join('')}</div>`:''}
          <div class="kvrow"><span>7일 이내</span><b>${fC(g[0])}</b></div><div class="kvrow"><span>8일에서 30일</span><b>${fC(g[1])}</b></div><div class="kvrow"><span>30일 넘음</span><b class="${g[2]>0?'text-red':''}">${fC(g[2])}</b></div></section>
        <section class="panel"><h3>HST <small>매출과 지출에 들어 있지 않습니다</small></h3>
          <div class="kvrow"><span>손님에게 받은 HST</span><b>${fC(rev.h)}</b></div><div class="kvrow"><span>물건 살 때 낸 HST</span><b>${fC(exp.h)}</b></div></section>
      </div>
    </div>
    <div class="g11">
      <section class="panel"><h3>많이 팔린 제품</h3>
        ${(top.data||[]).length?`<table class="plain"><tr><th>제품</th><th class="r">수량</th><th class="r">매출</th></tr>${top.data.map(t=>`<tr><td class="text-bold">${esc(t.name)}</td><td class="r">${esc(fQ(t.q))}</td><td class="r">${fC(t.a)}</td></tr>`).join('')}</table>`:'<p class="empty">이 기간에는 주문이 없습니다.</p>'}</section>
      <section class="panel"><h3>많이 산 거래처</h3>
        ${(custs.data||[]).length?custs.data.map(c=>`<div class="barrow"><div><a href="#" onclick="event.preventDefault();openCustReport(${c.id})">${esc(c.name)}</a><b>${fC(c.s)}</b></div><i style="width:${Math.round(c.s/maxC*100)}%"></i></div>`).join(''):'<p class="empty">이 기간에는 주문이 없습니다.</p>'}</section>
    </div>`;
  drawMake();
  const ms=[];for(let i=5;i>=0;i--)ms.push(ymd(new Date(n.getFullYear(),n.getMonth()-i,1)).slice(0,7));
  const val=(rows,m)=>(rows.data||[]).find(x=>x.m===m)?.s||0;
  makeChart('chMo',{type:'bar',data:{labels:ms.map(m=>Number(m.slice(5))+'월'),datasets:[{label:'매출',data:ms.map(m=>val(moR,m)),backgroundColor:'#2F4FD8'},{label:'지출',data:ms.map(m=>val(moE,m)),backgroundColor:'#F0A35E'}]},options:{maintainAspectRatio:false,plugins:{legend:{position:'top',align:'end'},tooltip:{callbacks:{label:c=>c.dataset.label+' '+fC(c.raw)}}},scales:{x:{grid:{display:false}},y:{beginAtZero:true,ticks:{callback:v=>'$'+Number(v).toLocaleString('en-CA')}}}}});
};

// ============================================================
// COMPANY INFO
// ============================================================
async function loadCompanyInfo(){destroyCharts();$('#hd').innerText='회사 정보';
  const ci=(await apiQuery("SELECT * FROM company_info WHERE id=1")).data[0]||{};
  $('#ct').innerHTML=`<div class="card" style="max-width:650px">
    <h3 style="font-size:1em;margin-bottom:16px">회사 정보</h3>
    <div class="fg"><label>회사 이름</label><input id="ciName" value="${esc(ci.name||'')}"></div>
    <div class="fg"><label>주소</label><input id="ciAddr" value="${esc(ci.address||'')}"></div>
    <div class="fg"><label>연락처</label><input id="ciPhone" value="${esc(ci.contact||'')}"></div>
    <div class="fg"><label>GST/HST 등록번호</label><input id="ciHstNo" value="${esc(ci.hst_number||'')}" placeholder="예: 123456789 RT0001">
      <div style="font-size:.8em;color:var(--text-muted);margin-top:4px">GST/HST에 등록했다면 입력하세요. 인보이스에 자동으로 찍힙니다. 아직 등록하지 않았다면 비워 두세요.</div></div>
    <div class="fg"><label>결제 조건 (인보이스에 표시)</label><input id="ciTerms" value="${esc(ci.payment_terms||'')}" placeholder="예: Due on receipt, Net 15, Net 30" list="ciTermsList">
      <datalist id="ciTermsList"><option value="Due on receipt"><option value="Net 7"><option value="Net 15"><option value="Net 30"></datalist>
      <div style="font-size:.8em;color:var(--text-muted);margin-top:4px">언제까지 돈을 받을지 적습니다. 인보이스는 영어로 나가므로 영어로 적는 것을 권합니다. (Due on receipt = 받는 즉시, Net 15 = 15일 이내)</div></div>
    <div class="fg"><label>메모</label><textarea id="ciNotes">${esc(ci.notes||'')}</textarea></div>
    <div class="fg"><label>주문에 붙일 HST (%)</label><input type="number" id="ciHST" value="${ci.tax_hst||0}" step="0.01" min="0">
      <div class="hint">새 주문에 기본으로 들어가고, 주문마다 고칠 수 있습니다. HST를 받지 않으면 0으로 두세요.</div></div>
    <div style="text-align:right;margin-top:20px"><button class="btn" onclick="saveCompanyInfo()" style="padding:12px 30px">저장</button></div>
    <div id="ciMsg"></div>
  </div>
  <div class="card" style="max-width:650px;margin-top:20px">
    <h3 style="font-size:1em;margin-bottom:16px">Google 지도 (배달 경로 최적화)</h3>
    <div class="info-box">배달 경로 최적화에 사용합니다. Google Cloud Console에서 Directions API와 Geocoding API를 켜고, 발급받은 API 키를 입력하세요.</div>
    <div class="fg"><label>Google 지도 API 키</label><input id="ciGmapKey" value="${esc(ci.gmap_api_key||'')}" placeholder="AIza..."></div>
    <div class="fg"><label>가게 주소 (출발지)</label>
      <div style="display:flex;gap:8px;align-items:center">
        <input id="ciStoreAddr" value="${esc(ci.store_address||'')}" placeholder="123 Main St, Toronto, ON" style="flex:1">
        <button class="btn" onclick="geocodeStoreAddr()">주소 확인</button>
      </div>
    </div>
    <div id="ciStoreCoords" style="font-size:.85em;color:var(--text-muted);margin-top:4px">${ci.store_lat&&ci.store_lat!==0?`${ci.store_lat.toFixed(6)}, ${ci.store_lng.toFixed(6)}`:''}</div>
    <div style="text-align:right;margin-top:16px"><button class="btn" onclick="saveGmapSettings()">지도 설정 저장</button></div>
    <div id="ciGmapMsg"></div>
  </div>
  <div class="card" style="max-width:650px;margin-top:20px">
    <h3 style="font-size:1em;margin-bottom:12px">영수증 자동 인식 (Azure)</h3>
    <div class="info-box" style="font-size:.85em">영수증 인식은 Supabase의 서버 함수(<strong>analyze-receipt</strong>)가 Azure로 처리합니다. Azure 엔드포인트와 키는 앱에 넣지 않고, Supabase → Edge Functions → <strong>Secrets</strong>에 <code>AZURE_DI_ENDPOINT</code>, <code>AZURE_DI_KEY</code>로 저장합니다. (설치 가이드 참고)</div>
    <div id="aiUsage" style="font-size:.85em;color:var(--text-muted)"></div>
    <div style="display:flex;gap:8px;justify-content:flex-end;margin-top:12px"><button class="btn" onclick="aiTestConn()">연결 테스트</button></div>
    <div id="aiMsg"></div>
  </div>
  <div class="card" style="max-width:650px;margin-top:20px">
    <h3 style="font-size:1em;margin-bottom:12px">휴대폰 앱 연결</h3>
    <div class="info-box" style="font-size:.85em">휴대폰 카메라로 아래 QR 코드를 찍으면 휴대폰 앱이 열리고 Supabase 연결이 자동으로 설정됩니다. 그다음 각자의 이메일과 비밀번호로 로그인하세요.<br>
      휴대폰에서 영수증을 찍으면 바로 올라가고 인식되며, 확인 대기 목록은 휴대폰과 컴퓨터 어느 쪽에서든 확인하고 저장할 수 있습니다.<br>
      브라우저 메뉴의 <strong>홈 화면에 추가</strong>를 누르면 앱처럼 쓸 수 있습니다.</div>
    <div style="text-align:center"><button class="btn" id="qrBtn" onclick="showMobileQr()">QR 코드 보기</button><div id="qrBox"></div></div>
  </div>`;
  fillAiSettings();
}

async function fillAiSettings(){
  if(!api.aiSettingsGet)return;
  const r=await api.aiSettingsGet();if(!r.ok)return;
  const u=$('#aiUsage');if(u)u.innerHTML=`이번 달(${esc(r.usage.month)}) 사용: <strong>${r.usage.count}</strong> / ${r.usage.limit}장`;
}
function aiMsg(html,ms){const m=$('#aiMsg');if(!m)return;m.innerHTML=html;if(ms)setTimeout(()=>{if(m)m.innerHTML='';},ms);}
window.aiTestConn=async()=>{
  aiMsg('<div class="info-box" style="margin-top:8px">연결 확인 중...</div>');
  const r=await api.aiTest();
  aiMsg(r.ok?'<div class="info-box success" style="margin-top:8px">서버 함수와 Azure가 모두 연결되었습니다.</div>':`<div class="info-box err" style="margin-top:8px">${esc(r.error)}</div>`);
};
window.showMobileQr=async()=>{
  const r=await api.mobileQr();const b=$('#qrBox');if(!b)return;
  if(!r.ok){b.innerHTML=`<div class="info-box err" style="margin-top:8px">${esc(r.error)}</div>`;return;}
  b.innerHTML=`<img src="${esc(r.qr)}" alt="QR" style="margin-top:10px;width:220px;height:220px;image-rendering:pixelated"><div style="font-size:.8em;color:var(--text-muted);margin-top:4px">휴대폰 앱 주소: ${esc(r.appUrl)}</div>`;
  $('#qrBtn').style.display='none';
};

window.saveCompanyInfo=async()=>{
  await apiRun("UPDATE company_info SET name=?,address=?,contact=?,hst_number=?,payment_terms=?,notes=?,tax_hst=? WHERE id=1",
    [$('#ciName').value,$('#ciAddr').value,$('#ciPhone').value,$('#ciHstNo').value.trim(),$('#ciTerms').value.trim(),$('#ciNotes').value,
     parseFloat($('#ciHST').value)||0]);
  $('#ciMsg').innerHTML='<div class="info-box success" style="margin-top:12px">저장했습니다.</div>';
  setTimeout(()=>{const m=$('#ciMsg');if(m)m.innerHTML='';},2000);
};

window.geocodeStoreAddr=async()=>{
  const addr=$('#ciStoreAddr').value.trim();
  if(!addr){$('#ciGmapMsg').innerHTML='<div class="info-box err" style="margin-top:8px">주소를 입력하세요.</div>';return;}
  const key=$('#ciGmapKey').value.trim();
  if(!key){$('#ciGmapMsg').innerHTML='<div class="info-box err" style="margin-top:8px">API 키를 먼저 입력하세요.</div>';return;}
  // Temporarily save key for geocoding
  await apiRun("UPDATE company_info SET gmap_api_key=? WHERE id=1",[key]);
  $('#ciGmapMsg').innerHTML='<div class="info-box" style="margin-top:8px">주소를 확인하는 중...</div>';
  const r=await api.gmapGeocode(addr);
  if(r.ok){
    $('#ciStoreCoords').innerHTML=`${esc(r.formatted)}<br>위도 ${r.lat.toFixed(6)}, 경도 ${r.lng.toFixed(6)}`;
    await apiRun("UPDATE company_info SET store_address=?,store_lat=?,store_lng=? WHERE id=1",[addr,r.lat,r.lng]);
    $('#ciGmapMsg').innerHTML='<div class="info-box success" style="margin-top:8px">주소를 확인하고 저장했습니다.</div>';
  } else {
    $('#ciStoreCoords').innerHTML='';
    $('#ciGmapMsg').innerHTML=`<div class="info-box err" style="margin-top:8px">${esc(r.error)}</div>`;
  }
  setTimeout(()=>{const m=$('#ciGmapMsg');if(m)m.innerHTML='';},4000);
};

window.saveGmapSettings=async()=>{
  const key=$('#ciGmapKey').value.trim();
  const addr=$('#ciStoreAddr').value.trim();
  await apiRun("UPDATE company_info SET gmap_api_key=?,store_address=? WHERE id=1",[key,addr]);
  $('#ciGmapMsg').innerHTML='<div class="info-box success" style="margin-top:8px">지도 설정을 저장했습니다.</div>';
  setTimeout(()=>{const m=$('#ciGmapMsg');if(m)m.innerHTML='';},2000);
};

// ============================================================
// 받을 돈: 거래처별로 안 받은 돈을 모아 보고, 여러 주문을 한 번에 입금합니다.
// 한 번에 입금하면 오래된 주문부터 남은 돈을 채웁니다. (DB 함수 pay_orders)
// ============================================================
async function loadReceivable(){destroyCharts();$('#hd').innerText='받을 돈';
  $('#ct').innerHTML=`<div class="info-box">아직 다 받지 못한 주문을 거래처별로 모았습니다. 거래처를 누르면 주문이 펼쳐지고, 고른 주문을 한 번에 입금할 수 있습니다. 오래된 주문부터 채웁니다.</div>
    <div class="filter-bar"><div class="fg" style="flex:1"><label>검색 (거래처 이름, 전화)</label><input id="rcvSrch" placeholder="거래처 검색" oninput="renderReceivable()"></div></div>
    <div id="rcvSum"></div><div id="rcvList"><div class="loading">불러오는 중...</div></div>`;
  renderReceivable();}
const _rcvOpen=new Set();
window.renderReceivable=async()=>{
  const box=$('#rcvList');if(!box)return;
  const s=$('#rcvSrch')?.value.trim()||'';
  let w="po.payment_status IN ('Unpaid','Partial') AND po.total-po.paid_amount>0.004",p=[];
  if(s){w+=" AND (LOWER(c.name) LIKE LOWER(?) OR c.phone LIKE ?)";p.push('%'+s+'%','%'+s+'%');}
  const rows=(await apiQuery(`SELECT po.id,po.order_date,po.delivery_date,po.total,po.paid_amount,c.id AS cid,c.name,c.phone FROM purchase_orders po JOIN customers c ON c.id=po.customer_id WHERE ${w} ORDER BY c.name,po.order_date,po.id`,p)).data||[];
  const groups=[];const byId={};
  for(const r of rows){let g=byId[r.cid];if(!g){g=byId[r.cid]={cid:r.cid,name:r.name,phone:r.phone,orders:[],owed:0,oldest:r.order_date};groups.push(g);}
    const rem=Math.round((r.total-r.paid_amount)*100)/100;g.orders.push({...r,rem});g.owed=Math.round((g.owed+rem)*100)/100;if(r.order_date<g.oldest)g.oldest=r.order_date;}
  groups.sort((a,b)=>a.oldest.localeCompare(b.oldest));
  const total=Math.round(groups.reduce((t,g)=>t+g.owed,0)*100)/100;
  const days=d=>{const n=Math.floor((new Date(today())-new Date(d))/86400000);return n<=0?'오늘':n+'일 전';};
  $('#rcvSum').innerHTML=`<div class="summary-row"><div class="summary-item"><div class="label">받을 돈 합계</div><div class="value text-red">${fC(total)}</div></div><div class="summary-item"><div class="label">거래처</div><div class="value">${fN(groups.length)}곳</div></div><div class="summary-item"><div class="label">주문</div><div class="value">${fN(rows.length)}건</div></div></div>`;
  if(!groups.length){box.innerHTML='<div class="info-box success">받을 돈이 없습니다.</div>';return;}
  box.innerHTML=groups.map(g=>{const open=_rcvOpen.has(g.cid);return `<div class="rcv-card">
    <div class="rcv-head" onclick="rcvToggle(${g.cid})">
      <div><span class="text-bold">${esc(g.name)}</span> <span style="color:var(--text-muted);font-size:.85em">${esc(g.phone||'')}</span>
        <div style="font-size:.82em;color:var(--text-muted)">주문 ${g.orders.length}건 · 가장 오래된 주문 ${esc(g.oldest)} (${days(g.oldest)})</div></div>
      <div style="text-align:right"><div class="rcv-owed">${fC(g.owed)}</div><div style="font-size:.8em;color:var(--text-muted)">${open?'▲ 접기':'▼ 펼치기'}</div></div>
    </div>
    ${open?`<div class="rcv-body">
      <table><tr><th style="width:30px"><input type="checkbox" checked onchange="rcvAll(${g.cid},this.checked)"></th><th>주문</th><th>주문일</th><th>배달일</th><th>합계</th><th>받은 돈</th><th>남은 돈</th></tr>
      ${g.orders.map(o=>`<tr><td><input type="checkbox" class="rcvChk${g.cid}" value="${o.id}" data-rem="${o.rem}" checked onchange="rcvSum(${g.cid})"></td><td><a href="#" onclick="event.preventDefault();viewPO(${o.id})">${o.id}</a></td><td>${esc(o.order_date)}</td><td>${esc(o.delivery_date||'-')}</td><td>${fC(o.total)}</td><td>${fC(o.paid_amount)}</td><td class="text-red text-bold">${fC(o.rem)}</td></tr>`).join('')}</table>
      <div class="rcv-pay">
        <div class="fg" style="margin:0"><label>받은 금액 ($)</label><input type="number" id="rcvAmt${g.cid}" value="${g.owed.toFixed(2)}" step="0.01" min="0" style="width:130px"></div>
        <div class="fg" style="margin:0"><label>날짜</label><input type="date" id="rcvDate${g.cid}" value="${today()}"></div>
        <div class="fg" style="margin:0;flex:1"><label>메모 (선택)</label><input id="rcvNote${g.cid}" placeholder="예: 12월분 한 번에"></div>
        ${PAY_METHODS.map((m,i)=>`<button class="btn ${i?'navy':''}" onclick="rcvPay(${g.cid},'${m}')">${m}${i?'로':'으로'} 받음</button>`).join('')}
      </div></div>`:''}
  </div>`;}).join('');
};
window.rcvToggle=cid=>{if(_rcvOpen.has(cid))_rcvOpen.delete(cid);else _rcvOpen.add(cid);renderReceivable();};
window.rcvAll=(cid,on)=>{$$('.rcvChk'+cid).forEach(c=>c.checked=on);rcvSum(cid);};
// 고른 주문의 남은 돈 합계를 금액 칸에 넣습니다.
window.rcvSum=cid=>{const t=[...$$('.rcvChk'+cid)].filter(c=>c.checked).reduce((s,c)=>s+Number(c.dataset.rem),0);const a=$('#rcvAmt'+cid);if(a)a.value=(Math.round(t*100)/100).toFixed(2);};
window.rcvPay=async(cid,method)=>{
  const ids=[...$$('.rcvChk'+cid)].filter(c=>c.checked).map(c=>Number(c.value));
  if(!ids.length){alert('입금할 주문을 고르세요.');return;}
  const amt=Math.round((parseFloat($('#rcvAmt'+cid).value)||0)*100)/100;
  if(amt<=0){alert('받은 금액을 입력하세요.');return;}
  const owed=Math.round([...$$('.rcvChk'+cid)].filter(c=>c.checked).reduce((s,c)=>s+Number(c.dataset.rem),0)*100)/100;
  if(amt-owed>0.004&&!confirm(`고른 주문의 남은 돈은 ${fC(owed)}인데 ${fC(amt)}를 입력하셨습니다.\n${fC(Math.round((amt-owed)*100)/100)}는 가장 최근 주문에 더 받은 것으로 기록됩니다. 이대로 저장할까요?`))return;
  const r=await api.payOrders(ids,amt,$('#rcvDate'+cid).value,payNote(method,$('#rcvNote'+cid).value));
  if(!r.ok){alert('입금하지 못했습니다.\n'+(r.error||''));return;}
  renderReceivable();
  const pays=r.payments||[];
  showUndo(`${method} ${fC(amt)}을 주문 ${new Set(pays.map(x=>x.po_id)).size}건에 나눠 기록했습니다.`,async()=>{
    for(const x of pays){const d=await api.deletePayment(x.po_id,x.log_id);if(!d.ok)return d;}
    return {ok:true};
  });
};

// ============================================================
// 거래처: 이름, 전화, 주소, 노트
// 같은 이름은 DB가 'A', 'B', 'C'를 붙여 구분합니다. (add_customer / update_customer)
// 주문이 있는 거래처는 지우지 않고 '숨기기'만 합니다. (주문 기록과 보고서에 거래처 정보가 남도록)
// ============================================================
async function loadCust(){destroyCharts();$('#hd').innerText='거래처';
  $('#hdAct').innerHTML=`<button class="btn" onclick="addCust()">거래처 추가</button>`;
  $('#ct').innerHTML=`<div class="filter-bar">
      <div class="fg" style="flex:1"><label>검색 (이름, 전화, 주소)</label><input id="custSrch" placeholder="거래처 검색" oninput="renderCusts()"></div>
      <div class="fg" style="justify-content:flex-end"><label class="chk"><input type="checkbox" id="custHidF" onchange="renderCusts()"> 숨긴 거래처도 보기</label></div>
    </div>
    <div id="cuT"><div class="loading">불러오는 중...</div></div>`;renderCusts(1);}
let _custPg=1;
window.renderCusts=async(pg)=>{const box=$('#cuT');if(!box)return;_custPg=pg||1;
  const s=$('#custSrch')?.value.trim()||'',showHid=!!$('#custHidF')?.checked;
  let w='1=1',p=[];
  if(!showHid)w+=" AND c.active=1";
  if(s){w+=" AND (LOWER(c.name) LIKE LOWER(?) OR c.phone LIKE ? OR LOWER(c.address) LIKE LOWER(?))";p.push('%'+s+'%','%'+s+'%','%'+s+'%');}
  const tot=(await apiQuery(`SELECT COUNT(*) as c FROM customers c WHERE ${w}`,p)).data[0]?.c||0;
  const off=(_custPg-1)*PG;
  const cs=(await apiQuery(`SELECT c.* FROM customers c WHERE ${w} ORDER BY c.name LIMIT ${PG} OFFSET ${off}`,p)).data;
  box.innerHTML=`<table><tr><th>이름</th><th>전화</th><th>주소</th><th>노트</th><th></th></tr>
    ${cs.length===0?'<tr><td colspan="5" class="empty">거래처가 없습니다.</td></tr>':''}
    ${cs.map(c=>`<tr${c.active?'':' style="opacity:.55"'}>
      <td class="text-bold">${esc(c.name)}${c.active?'':' <span class="badge">숨김</span>'}</td>
      <td>${esc(c.phone||'-')}</td>
      <td>${esc(c.address||'-')}</td>
      <td>${c.note?`<span class="note-tag">${esc(c.note)}</span>`:'-'}</td>
      <td class="acts"><button class="act-btn" onclick="openCustReport(${c.id})">리포트</button><button class="act-btn" onclick="editCust(${c.id})">수정</button>${c.active?`<button class="act-btn" onclick="setCustActive(${c.id},0)" title="목록과 주문 입력에서 숨깁니다. 주문 기록은 그대로 남습니다.">숨기기</button>`:`<button class="act-btn" onclick="setCustActive(${c.id},1)">다시 보이기</button>`}<button class="act-btn del" onclick="delCust(${c.id})">삭제</button></td>
    </tr>`).join('')}</table>${renderPager(tot,_custPg,'renderCusts')}`;
};
const custForm=c=>`<div class="fg"><label>이름 *</label><input id="cuN" value="${esc(c.base_name||c.name||'')}"></div>
    <div class="fg"><label>전화</label><input id="cuP" value="${esc(c.phone||'')}"></div>
    <div class="fg"><label>주소</label><input id="cuA" value="${esc(c.address||'')}"></div>
    <div class="fg"><label>노트</label><textarea id="cuNote" placeholder="예: 땅콩 알레르기, 맵지 않게">${esc(c.note||'')}</textarea><div class="hint">이 거래처의 주문을 넣을 때 알림으로 뜹니다. 인보이스에는 찍히지 않습니다.</div></div>`;
window.addCust=()=>openM(`<h3>거래처 추가</h3>${custForm({})}
    <div class="m-foot"><button class="btn gray" onclick="closeM()">취소</button><button class="btn" onclick="saveCust()">저장</button></div>`);
window.saveCust=async()=>{
  if(!validate([{id:'cuN',label:'이름',type:'required'}]))return;
  const d={name:$('#cuN').value,phone:$('#cuP').value,address:$('#cuA').value,note:$('#cuNote').value};
  let r=await api.addCustomer(d);
  if(r.ok&&r.needConfirm){
    const same=r.same.map(x=>[x.name,x.phone,x.address].filter(Boolean).join(', ')).join('\n');
    if(!confirm('같은 이름의 거래처가 이미 있습니다.\n\n'+same+'\n\n다른 분이면 이름 뒤에 A, B, C를 붙여 구분합니다. 새로 등록할까요?'))return;
    r=await api.addCustomer({...d,confirm:true});
  }
  if(!r.ok){showInlineErr('저장하지 못했습니다: '+esc(r.error||'알 수 없는 오류'));return;}
  closeM();renderCusts(1);
};
window.editCust=async(id)=>{
  const c=(await apiQuery("SELECT * FROM customers WHERE id=?",[id])).data[0];
  if(!c){alert('거래처를 찾지 못했습니다. (다른 곳에서 지웠을 수 있습니다)');return;}
  openM(`<h3>거래처 수정</h3>
    ${c.base_name&&c.base_name!==c.name?`<div class="info-box">같은 이름이 있어서 화면에는 <strong>${esc(c.name)}</strong>(으)로 보입니다.</div>`:''}
    ${custForm(c)}<input type="hidden" id="editVer" value="${c.row_version??''}">
    <div class="m-foot"><button class="btn gray" onclick="closeM()">취소</button><button class="btn" onclick="updateCust(${id})">저장</button></div>`);
};
window.updateCust=async(id)=>{
  if(!validate([{id:'cuN',label:'이름',type:'required'}]))return;
  const r=await api.updateCustomer({id,name:$('#cuN').value,phone:$('#cuP').value,address:$('#cuA').value,note:$('#cuNote').value,version:$('#editVer')?.value});
  if(!r.ok){showInlineErr(esc(r.error||'저장하지 못했습니다'));return;}
  closeM();renderCusts(_custPg);
};
// 거래처 노트 알림: 주문을 넣을 때 화면 가운데에 띄웁니다. (알레르기 등 놓치면 안 되는 내용)
function showCustNote(name,note){
  const old=$('#noteAlert');if(old)old.remove();
  if(!note||!String(note).trim())return;
  const d=document.createElement('div');d.id='noteAlert';
  d.innerHTML=`<div role="alertdialog" aria-label="거래처 노트"><div class="nl">${esc(name)} 님 노트</div><div class="nt">${esc(note)}</div><button class="btn" id="noteOk">확인했습니다</button></div>`;
  document.body.appendChild(d);const b=$('#noteOk');b.onclick=()=>d.remove();b.focus();
}
window.setCustActive=async(id,on)=>{
  if(!on&&!confirm('이 거래처를 숨길까요?\n거래처 목록과 주문 입력 화면에서 보이지 않게 됩니다. 지난 주문과 보고서에는 그대로 남고, 언제든 다시 보이게 할 수 있습니다.'))return;
  await apiRun("UPDATE customers SET active=? WHERE id=?",[on?1:0,id]);renderCusts(_custPg);
};
// 주문이 있는 거래처는 지울 수 없습니다. (DB에서도 막혀 있음) 대신 숨기기를 권합니다.
window.delCust=async(id)=>{
  const c=(await apiQuery("SELECT name,(SELECT COUNT(*) FROM purchase_orders WHERE customer_id=?) AS n FROM customers WHERE id=?",[id,id])).data[0];
  if(!c)return;
  if(c.n>0){
    if(confirm("'"+c.name+"' 거래처에는 주문이 "+c.n+`건 있어서 지울 수 없습니다.\n지우면 그 주문들이 누구 주문인지 알 수 없게 되기 때문입니다.\n\n대신 숨길까요? (지난 주문과 보고서에는 그대로 남습니다)`)){await apiRun("UPDATE customers SET active=0 WHERE id=?",[id]);renderCusts(_custPg);}
    return;
  }
  if(!confirm("'"+c.name+"' 거래처를 지울까요?\n(지운 뒤에도 백업 · 연결 → 변경 기록에서 되돌릴 수 있습니다)"))return;
  // 확인하는 사이에 다른 사람이 주문을 넣었으면 지우지 않습니다.
  const r=await apiRun("DELETE FROM customers WHERE id=? AND NOT EXISTS (SELECT 1 FROM purchase_orders WHERE customer_id=?)",[id,id]);
  if(r.ok&&!r.changes){alert('그 사이에 이 거래처로 주문이 들어와서 지우지 않았습니다. 대신 숨기기를 사용해 주세요.');renderCusts(_custPg);return;}
  if(r.ok)loadCust();
};

// ============================================================
// 제품과 재고
// 만들어 둔 것(stock_moves의 합) − 배달 전 주문 = 남는 것. 마이너스면 그만큼 더 만들어야 합니다.
// 배달 완료로 표시하면 재고에서 자동으로 빠집니다. (DB의 stock_sync_po)
// ============================================================
const fQ=(q,u)=>{const n=Math.round((Number(q)||0)*1000)/1000;return n.toLocaleString('en-CA',{maximumFractionDigits:3})+(u||'');};
const UNITS=['kg','g','개','병','팩','통','박스','인분'];
async function loadStock(search){
  const p=[];let w='1=1';if(search){w='LOWER(c.name) LIKE LOWER(?)';p.push('%'+search+'%');}
  const r=await apiQuery(`SELECT c.*,
      COALESCE((SELECT SUM(m.qty) FROM stock_moves m WHERE m.catalog_id=c.id),0) AS on_hand,
      (SELECT COUNT(*) FROM stock_moves m WHERE m.catalog_id=c.id) AS moves,
      COALESCE((SELECT SUM(pi.qty) FROM po_items pi JOIN purchase_orders po ON po.id=pi.po_id WHERE pi.catalog_id=c.id AND COALESCE(po.delivered,0)=0 AND ${ACT_PO_A}),0) AS reserved
    FROM catalog c WHERE ${w} ORDER BY c.name`,p);
  return (r.data||[]).map(c=>({...c,free:Math.round((c.on_hand-c.reserved)*1000)/1000}));
}
async function loadCatalog(){destroyCharts();$('#hd').innerText='제품과 재고';
  $('#hdAct').innerHTML=`<button class="btn" onclick="addCatalog()">제품 추가</button>`;
  $('#ct').innerHTML=`<div class="info-box">미리 만들어 두었으면 [만들었어요]를 누르세요. 배달 전 주문을 빼고 얼마나 남는지, 더 만들어야 하는지 보여 줍니다. 배달 완료로 표시하면 재고에서 자동으로 빠집니다.</div>
    <div class="search-bar"><input id="catSrch" placeholder="제품 이름 검색" oninput="renderCatalog()"></div>
    <div id="catT"><div class="loading">불러오는 중...</div></div>`;renderCatalog();}
window.renderCatalog=async()=>{const box=$('#catT');if(!box)return;
  const cs=await loadStock($('#catSrch')?.value.trim());
  const st=c=>c.free<0?`<span class="badge badge-red">${esc(fQ(-c.free,c.unit))} 더 만들기</span>`:c.moves||c.reserved?`<span class="badge badge-green">${esc(fQ(c.free,c.unit))} 남음</span>`:'<span class="muted">기록 없음</span>';
  box.innerHTML=`<table><tr><th>제품</th><th class="r">가격</th><th class="r">만들어 둔 것</th><th class="r">배달 전 주문</th><th>남는 재고</th><th>메모</th><th></th></tr>
    ${cs.length===0?'<tr><td colspan="7" class="empty">등록한 제품이 없습니다.</td></tr>':''}
    ${cs.map(c=>`<tr>
      <td class="text-bold">${esc(c.name)}</td>
      <td class="r">${fC(c.price)}</td>
      <td class="r">${c.moves?esc(fQ(c.on_hand,c.unit)):'-'}</td>
      <td class="r">${c.reserved?esc(fQ(c.reserved,c.unit)):'-'}</td>
      <td>${st(c)}</td>
      <td>${esc(c.note||'')}</td>
      <td class="acts"><button class="act-btn pri" onclick="stockMake(${c.id})">만들었어요</button><button class="act-btn" onclick="stockLog(${c.id})">재고 기록</button><button class="act-btn" onclick="editCatalog(${c.id})">수정</button><button class="act-btn del" onclick="delCatalog(${c.id})">삭제</button></td>
    </tr>`).join('')}</table>`;
};
window.stockMake=async(id)=>{
  const c=(await loadStock()).find(x=>x.id===id);if(!c)return;
  openM(`<h3>${esc(c.name)}, 얼마나 만들었나요?</h3>
    <div class="kvrow"><span>지금 만들어 둔 것</span><b>${esc(fQ(c.on_hand,c.unit))}</b></div>
    <div class="kvrow"><span>배달 전 주문</span><b>${esc(fQ(c.reserved,c.unit))}</b></div>
    <div class="fg" style="margin-top:14px"><label>만든 수량${c.unit?` (${esc(c.unit)})`:''} *</label><input type="number" id="stQ" min="0" step="any" value="${c.free<0?-c.free:''}" onkeydown="if(event.key==='Enter')saveStock(${id},'make')"></div>
    <div class="m-foot"><button class="btn gray" onclick="closeM()">취소</button><button class="btn" onclick="saveStock(${id},'make')">재고에 넣기</button></div>`);
};
window.saveStock=async(id,kind)=>{
  const q=parseFloat($(kind==='set'?'#stSet':kind==='use'?'#stUse':'#stQ')?.value);
  if(!(kind==='set'?q>=0:q>0)){showInlineErr('수량을 입력하세요.');return;}
  const r=await api.addStock(id,kind,q,kind==='use'?($('#stWhy')?.value||''):'');
  if(!r.ok){showInlineErr(esc(r.error||'저장하지 못했습니다'));return;}
  const c=(await loadStock()).find(x=>x.id===id)||{};
  closeM();renderCatalog();
  if(r.moveId)showUndo((c.name||'')+': 만들어 둔 것 '+fQ(r.onHand,c.unit),()=>api.deleteStockMove(r.moveId));
};
const STOCK_KIND={make:'만듦',use:'뺌',set:'실제 수량 맞춤',sale:'배달'};
window.stockLog=async(id)=>{
  const c=(await loadStock()).find(x=>x.id===id);if(!c)return;
  const ms=(await apiQuery("SELECT m.*,cu.name AS cn FROM stock_moves m LEFT JOIN purchase_orders po ON po.id=m.po_id LEFT JOIN customers cu ON cu.id=po.customer_id WHERE m.catalog_id=? ORDER BY m.id DESC LIMIT 40",[id])).data||[];
  openM(`<h3>${esc(c.name)} 재고 기록</h3>
    <div class="kvrow"><span>만들어 둔 것</span><b>${esc(fQ(c.on_hand,c.unit))}</b></div>
    <div class="fg-row" style="margin-top:14px;align-items:flex-end"><div class="fg"><label>세어 보니 실제로는</label><input type="number" id="stSet" min="0" step="any" value="${c.on_hand}"></div><button class="btn gray" style="margin-bottom:12px" onclick="saveStock(${id},'set')">실제 수량 맞추기</button></div>
    <div class="fg-row" style="align-items:flex-end"><div class="fg"><label>주문 말고 뺀 수량</label><input type="number" id="stUse" min="0" step="any"></div><div class="fg"><label>이유</label><input id="stWhy" placeholder="예: 상함, 직접 먹음"></div><button class="btn gray" style="margin-bottom:12px" onclick="saveStock(${id},'use')">재고에서 빼기</button></div>
    <table><tr><th>날짜</th><th>내용</th><th class="r">수량</th></tr>
      ${ms.length?ms.map(m=>`<tr><td>${esc(fTime(m.created_at))}</td><td>${esc(STOCK_KIND[m.kind]||m.kind)}${m.po_id?` · 주문 #${m.po_id} ${esc(m.cn||'')}`:''}${m.note?` · ${esc(m.note)}`:''}</td><td class="r text-bold">${m.qty>0?'+':''}${esc(fQ(m.qty,c.unit))}</td></tr>`).join(''):'<tr><td colspan="3" class="empty">아직 기록이 없습니다.</td></tr>'}</table>
    <div class="m-foot"><button class="btn gray" onclick="closeM()">닫기</button></div>`);
};

window.addCatalog=()=>openM(`<h3>제품 추가</h3>
  <div class="fg"><label>제품 이름 *</label><input id="catN"></div>
  <div class="fg-row"><div class="fg"><label>가격 ($) *</label><input type="number" id="catP" value="0" step="0.01" min="0"></div>
  <div class="fg"><label>단위 (선택)</label><input id="catU" list="unitList" value="" placeholder="예: kg, 개, 병"><datalist id="unitList">${UNITS.map(u=>`<option value="${u}">`).join('')}</datalist></div></div>
  <div class="fg"><label>메모</label><textarea id="catNote"></textarea></div>
  <div style="text-align:right;margin-top:16px"><button class="btn gray" onclick="closeM()" style="margin-right:8px">취소</button><button class="btn" onclick="saveCatalog()">저장</button></div>`);

window.saveCatalog=async()=>{
  if(!validate([{id:'catN',label:'제품 이름',type:'required'},{id:'catP',label:'가격',type:'number',min:0}]))return;
  await apiRun("INSERT INTO catalog (name,price,note,unit) VALUES (?,?,?,?)",[$('#catN').value.trim(),parseFloat($('#catP').value)||0,$('#catNote').value,$('#catU').value.trim()]);
  closeM();renderCatalog();
};

window.editCatalog=async(id)=>{
  const c=(await apiQuery("SELECT * FROM catalog WHERE id=?",[id])).data[0];
  openM(`<h3>제품 수정</h3>
    <div class="fg"><label>제품 이름 *</label><input id="catN" value="${esc(c.name)}"></div>
    <div class="fg-row"><div class="fg"><label>가격 ($) *</label><input type="number" id="catP" value="${c.price}" step="0.01" min="0"></div>
    <div class="fg"><label>단위 (선택)</label><input id="catU" list="unitList" value="${esc(c.unit||'')}" placeholder="예: kg, 개, 병"><datalist id="unitList">${UNITS.map(u=>`<option value="${u}">`).join('')}</datalist></div></div>
    <div class="fg"><label>메모</label><textarea id="catNote">${esc(c.note)}</textarea></div><input type="hidden" id="editVer" value="${c.row_version??''}">
    <div style="text-align:right;margin-top:16px"><button class="btn gray" onclick="closeM()" style="margin-right:8px">취소</button><button class="btn" onclick="updateCatalog(${id})">저장</button></div>`);
};

window.updateCatalog=async(id)=>{
  if(!validate([{id:'catN',label:'제품 이름',type:'required'},{id:'catP',label:'가격',type:'number',min:0}]))return;
  const ver=$('#editVer')?.value;
  const r=ver?await apiRun("UPDATE catalog SET name=?,price=?,note=?,unit=? WHERE id=? AND row_version=?",[$('#catN').value.trim(),parseFloat($('#catP').value)||0,$('#catNote').value,$('#catU').value.trim(),id,ver])
    :await apiRun("UPDATE catalog SET name=?,price=?,note=?,unit=? WHERE id=?",[$('#catN').value.trim(),parseFloat($('#catP').value)||0,$('#catNote').value,$('#catU').value.trim(),id]);
  if(r.ok&&!r.changes){showInlineErr(CONFLICT_MSG);return;}
  closeM();renderCatalog();
};
window.delCatalog=async(id)=>{if(!confirm('이 제품을 지울까요? (지난 주문에 적힌 제품 이름과 가격은 그대로 남습니다)\n(지운 뒤에도 백업 · 연결 → 변경 기록에서 되돌릴 수 있습니다)'))return;await apiRun("DELETE FROM catalog WHERE id=?",[id]);renderCatalog();};

let _poPg=1;let _poSort='date_desc';let _poUndeliv=false;let _poProds=[];let _poItems=[];
// ============================================================
// 주문: 왼쪽 목록에서 고르면 오른쪽에 자세한 내용과 입금 버튼이 나옵니다.
// ============================================================
let _poSel=null;
async function loadPO(){destroyCharts();$('#hd').innerText='주문';
  const gm=(await apiQuery("SELECT gmap_api_key,store_lat FROM company_info WHERE id=1")).data[0];
  $('#hdAct').innerHTML=`${gm&&gm.gmap_api_key&&gm.store_lat?`<button class="btn gray" onclick="openDeliveryOptimizer()">배달 경로 최적화</button>`:''}<button class="btn" onclick="createPO()">새 주문</button>`;
  $('#ct').innerHTML=`<div class="md"><div class="md-l">
    <div class="filter-bar">
      <div class="fg"><label>시작일</label><input type="date" id="poFrom" value="${_f.po.from}" onchange="refreshPO(1)"></div>
      <div class="fg"><label>종료일</label><input type="date" id="poTo" value="${_f.po.to}" onchange="refreshPO(1)"></div>
      <div class="fg" style="flex:1"><label>검색</label><input id="poSrch" placeholder="이름, 전화, 주문 번호" value="${esc(_f.po.sr)}" autocomplete="off" oninput="poSearch()"></div>
      <div class="fg"><label>정렬</label><select id="poSortSel" onchange="_poSort=this.value;refreshPO(1)">
        ${[['date_desc','주문일 최신순'],['date_asc','주문일 오래된순'],['del_asc','배달일 빠른순'],['del_desc','배달일 늦은순']].map(([k,l])=>`<option value="${k}"${_poSort===k?' selected':''}>${l}</option>`).join('')}
      </select></div>
      <button class="btn ${_poUndeliv?'':'gray'}" id="poUndelBtn" onclick="_poUndeliv=!_poUndeliv;this.className='btn '+(_poUndeliv?'':'gray');refreshPO(1)">배달 전만</button>
    </div>
    <div id="poT"><div class="loading">불러오는 중...</div></div></div>
    <aside class="md-r" id="poSide"></aside></div>`;
  refreshPO(1);
}
let _poSrT=null;window.poSearch=()=>{clearTimeout(_poSrT);_poSrT=setTimeout(()=>refreshPO(1),250);};
let _poRows=[];
window.refreshPO=async(pg)=>{if(!$('#poT'))return; // 다른 화면에 있으면 새로 고치지 않습니다.
  _poPg=pg||1;
  _f.po.from=$('#poFrom').value;_f.po.to=$('#poTo').value;_f.po.sr=$('#poSrch').value.trim();
  const from=_f.po.from,to=_f.po.to,sr=_f.po.sr;
  // [배달 전만]은 날짜와 상관없이 배달해야 하는 주문을 모두 보여 줍니다.
  let w=_poUndeliv?"1=1":"po.order_date>=? AND po.order_date<=?",p=_poUndeliv?[]:[from,to];
  if(sr){const no=/^#?\d{1,9}$/.test(sr)?Number(sr.replace('#','')):0;
    w+=" AND (LOWER(c.name) LIKE LOWER(?) OR c.phone LIKE ? OR po.id=?)";p.push('%'+sr+'%','%'+sr+'%',no);}
  if(_poUndeliv){w+=" AND COALESCE(po.delivered,0)=0 AND "+ACT_PO_A;}
  const sortMap={date_desc:'po.order_date DESC,po.id DESC',date_asc:'po.order_date ASC,po.id ASC',del_asc:"CASE WHEN po.delivery_date='' OR po.delivery_date IS NULL THEN 1 ELSE 0 END,po.delivery_date ASC,po.id ASC",del_desc:"CASE WHEN po.delivery_date='' OR po.delivery_date IS NULL THEN 1 ELSE 0 END,po.delivery_date DESC,po.id DESC"};
  const orderBy=sortMap[_poSort]||sortMap.date_desc;
  const tot=(await apiQuery(`SELECT COUNT(*) as cnt FROM purchase_orders po LEFT JOIN customers c ON po.customer_id=c.id WHERE ${w}`,p)).data[0]?.cnt||0;
  const off=(_poPg-1)*PG;
  const pos=(await apiQuery(`SELECT po.*,c.name as cn FROM purchase_orders po LEFT JOIN customers c ON po.customer_id=c.id WHERE ${w} ORDER BY ${orderBy} LIMIT ${PG} OFFSET ${off}`,p)).data||[];
  const sm=(await apiQuery(`SELECT COALESCE(SUM(po.total-po.tax_hst),0) as t,COALESCE(SUM(po.tax_hst),0) as h FROM purchase_orders po LEFT JOIN customers c ON po.customer_id=c.id WHERE ${w} AND ${ACT_PO_A}`,p)).data[0]||{t:0,h:0};
  const poIds=pos.map(po=>po.id);
  const itemsByPo={};
  if(poIds.length>0){
    const allItems=(await apiQuery(`SELECT pi.po_id,pi.product_name,pi.qty FROM po_items pi WHERE pi.po_id IN (${poIds.join(',')}) ORDER BY pi.id`,[])).data;
    for(const it of allItems)(itemsByPo[it.po_id]=itemsByPo[it.po_id]||[]).push(it);
  }
  if(!$('#poT'))return;
  _poRows=poIds;
  if(!poIds.includes(_poSel))_poSel=poIds[0]||null;
  const st=(l,v)=>`<span>${l} <b>${v}</b></span>`;
  $('#poT').innerHTML=`<div class="sumline">${st('주문',fN(tot)+'건')}${st('매출',fC(sm.t))}${st('받은 HST',fC(sm.h))}</div>
    <table class="list" id="poList"><tr><th>번호</th><th>주문일</th><th>배달일</th><th>거래처</th><th>품목</th><th class="r">합계</th><th class="r">남은 돈</th><th>배달</th></tr>
    ${pos.map(po=>{const off=po.payment_status==='Cancelled'||['canceled','cancelled','rejected','missed'].includes(po.order_status||'');
      const rem=Math.max(Math.round((po.total-(po.paid_amount||0))*100)/100,0);const dlv=po.delivered?1:0;
      const items=(itemsByPo[po.id]||[]).map(it=>`${esc(it.product_name)} ${esc(fQ(it.qty))}`).join(', ');
      return `<tr data-id="${po.id}" class="${po.id===_poSel?'sel':''}${off?' off':''}" onclick="selectPO(${po.id})">
        <td class="muted">${po.id}</td><td>${esc(po.order_date)}</td><td>${esc(po.delivery_date||'-')}</td><td class="text-bold">${esc(po.cn||'-')}</td>
        <td class="ell">${items||'-'}</td><td class="r text-bold">${fC(po.total)}</td>
        <td class="r">${off?'<span class="badge badge-dark">취소됨</span>':rem>0?`<b class="text-red">${fC(rem)}</b>`:'<span class="muted">완료</span>'}</td>
        <td>${off?'':`<button class="act-btn ${dlv?'done':''}" onclick="event.stopPropagation();toggleDelivered(${po.id},${dlv})" title="${dlv?'누르면 배달 완료를 취소합니다.':'누르면 배달 완료로 표시합니다.'}">${dlv?'✓ 배달함':'배달 전'}</button>`}</td></tr>`;}).join('')
      ||'<tr><td colspan="8" class="empty">주문이 없습니다.</td></tr>'}</table>${renderPager(tot,_poPg,'refreshPO')}`;
  renderPoSide();
};
window.selectPO=id=>{_poSel=id;$$('#poList tr').forEach(t=>t.classList.toggle('sel',Number(t.dataset.id)===id));renderPoSide();};
// 위아래 화살표로 주문을 고릅니다. (입력 칸이나 창이 열려 있을 때는 제외)
document.addEventListener('keydown',e=>{
  if(_curPage!=='po'||!['ArrowUp','ArrowDown'].includes(e.key)||$('#mod').style.display==='flex'||/^(INPUT|SELECT|TEXTAREA)$/.test(document.activeElement?.tagName||''))return;
  const i=_poRows.indexOf(_poSel),n=_poRows[i+(e.key==='ArrowDown'?1:-1)];if(!n)return;
  e.preventDefault();selectPO(n);document.querySelector(`#poList tr[data-id="${n}"]`)?.scrollIntoView({block:'nearest'});
});
async function renderPoSide(){const box=$('#poSide');if(!box)return;const id=_poSel;
  if(!id){box.innerHTML='<p class="empty">주문을 고르면 여기에 자세한 내용이 나옵니다.</p>';return;}
  const h=await poDetailHtml(id);if(_poSel===id&&$('#poSide'))$('#poSide').innerHTML=h||'<p class="empty">주문을 찾지 못했습니다.</p>';}
// 입금 버튼 3개: 누르면 남은 돈 전액을 오늘 날짜로 기록합니다.
const PAY_METHODS=['현금','이체','체크'];
const payBtns=(id,rem)=>`<div class="pay3">${PAY_METHODS.map((m,i)=>`<button class="btn ${['','navy','navy'][i]}" onclick="quickPay(${id},'${m}',${rem})">${m}${i?'로':'으로'} 받음</button>`).join('')}</div>`;
async function poDetailHtml(id){
  const po=(await apiQuery("SELECT po.*,c.name as cn,c.phone as cph,c.address as caddr,c.note as cnote FROM purchase_orders po LEFT JOIN customers c ON po.customer_id=c.id WHERE po.id=?",[id])).data[0];
  if(!po)return '';
  const items=(await apiQuery("SELECT * FROM po_items WHERE po_id=? ORDER BY id",[id])).data;
  const logs=(await apiQuery("SELECT * FROM payment_log WHERE po_id=? ORDER BY date,id",[id])).data;
  const disType=po.discount_type||'$',discAmt=disType==='%'?(po.subtotal*po.discount/100):po.discount;
  const rem=Math.max(Math.round((po.total-(po.paid_amount||0))*100)/100,0),cancelled=po.payment_status==='Cancelled';
  const row=(l,v,c)=>`<div class="kvrow ${c||''}"><span>${l}</span><b>${v}</b></div>`;
  return `<div class="muted">주문 ${po.id} · 주문일 ${esc(po.order_date)} · 배달 예정일 ${esc(po.delivery_date||'미정')}</div>
    <h2>${esc(po.cn||'(거래처 없음)')}</h2>
    <div>${esc(po.cph||'전화 없음')}<br>${esc(po.caddr||'주소 없음')}</div>
    ${po.cnote?`<div class="note-box"><b>거래처 노트</b> ${esc(po.cnote)}</div>`:''}
    ${po.note?`<div class="info-box">주문 메모: ${esc(po.note)}</div>`:''}
    <div>${items.map(it=>row(`${esc(it.product_name)} <em>${esc(fQ(it.qty))} × ${fC(it.price)}</em>`,fC(it.total))).join('')}
      ${po.discount>0?row(`할인${disType==='%'?' '+po.discount+'%':''}`,'−'+fC(discAmt)):''}
      ${(po.tax_hst||0)>0?row(`HST ${po.tax_hst_rate||0}%`,fC(po.tax_hst)):''}
      ${row('합계',fC(po.total),'strong')}
      ${logs.map(l=>`<div class="kvrow"><span>${esc(l.date)} 입금${l.note?` <em>${esc(l.note)}</em>`:''}</span><b>−${fC(l.amount)} <button class="act-btn del" onclick="delPayLog(${id},${l.id})" aria-label="이 입금 기록 지우기" title="이 입금 기록 지우기">×</button></b></div>`).join('')}</div>
    ${cancelled?'<div class="info-box warn">취소된 주문입니다.</div>':`<div class="due"><span>남은 돈</span><b class="${rem>0?'text-red':''}">${fC(rem)}</b></div>
    ${rem>0?payBtns(id,rem)+`<button class="btn gray" onclick="togglePayStatus(${id},true)">일부만 받았거나 날짜가 다를 때</button>`:'<div class="info-box success">모두 받았습니다.</div>'}`}
    ${cancelled?'':`<button class="btn gray" style="width:100%;margin-top:8px" onclick="toggleDelivered(${id},${po.delivered?1:0})">${po.delivered?'배달 완료 취소':'배달 완료로 표시'}</button>`}
    <div class="side-foot"><button class="btn gray" onclick="genInvoice(${id})">${po.invoice_date?'인보이스 다시 출력':'인보이스 만들기'}</button><button class="btn gray" onclick="editPO(${id})">수정</button><button class="btn gray del" onclick="delPO(${id})">삭제</button></div>
    ${po.invoice_date?`<div class="muted">인보이스 발행일 ${esc(po.invoice_date)}</div>`:''}`;
}
window.viewPO=async(id)=>{const h=await poDetailHtml(id);if(h)openM(`<div class="po-view">${h}</div><div class="m-foot"><button class="btn gray" onclick="closeM()">닫기</button></div>`);};

window.createPO=async()=>{
  _poProds=(await apiQuery("SELECT * FROM catalog ORDER BY name")).data;
  _poItems=[{catId:'',name:'',qty:1,price:0}];
  const ci=(await apiQuery("SELECT tax_hst FROM company_info WHERE id=1")).data[0]||{};
  openM(`<h3>새 주문</h3>
    <div class="fg"><label>거래처 *</label>
      <div style="position:relative"><input id="poCust" placeholder="거래처 이름이나 전화로 검색" autocomplete="off"><input type="hidden" id="poCustId">
      </div>
    </div>
    <div id="poCustInfo"></div>
    <div class="fg-row"><div class="fg"><label>주문일 *</label><input type="date" id="poDate" value="${today()}"></div><div class="fg"><label>배달 예정일</label><input type="date" id="poDel" value=""></div></div>
    <h4 style="margin:12px 0 8px;color:var(--text-muted)">주문 품목</h4>
    <div id="poItemsArea"></div>
    <button class="btn" onclick="addPOItem()" style="margin:8px 0">+ 품목 추가</button>
    <div id="poTotalArea"></div>
    <div class="fg-row">
      <div class="fg"><label>할인 방식</label><select id="poDisType" onchange="calcPOTotal()"><option value="$">$ (금액)</option><option value="%">% (비율)</option></select></div>
      <div class="fg"><label>할인</label><input type="number" id="poDis" value="0" step="0.01" oninput="calcPOTotal()"></div>
    </div>
    <div class="fg-row">
      <div class="fg"><label>HST (%)</label><input type="number" id="poHST" value="${ci.tax_hst||0}" step="0.01" min="0" oninput="calcPOTotal()"></div>
      <div class="fg"><label>결제 방법</label><select id="poPay">${methodOpts()}</select></div>
    </div>
    <div class="fg"><label>메모</label><input id="poNote"></div>
    <div style="text-align:right;margin-top:16px"><button class="btn gray" onclick="closeM()" style="margin-right:8px">취소</button><button class="btn" id="savePOBtn" onclick="savePO()">주문 만들기</button></div>`);

  setTimeout(setupPoCust,100);
  renderPOItems();
};

// 거래처 고르기 (이름이나 전화로 검색). 고르면 지난 주문 요약이 나오고, 노트가 있으면 알림이 뜹니다.
function setupPoCust(){
  setupAutocomplete('poCust',async(val)=>{
    const cs=(await apiQuery("SELECT id,name,phone,address,note FROM customers WHERE active=1 AND (LOWER(name) LIKE LOWER(?) OR phone LIKE ?) ORDER BY name LIMIT 8",['%'+val+'%','%'+val+'%'])).data;
    return cs.map(c=>({display:[c.name,c.phone,c.address].filter(Boolean).join(' · '),...c}));
  },(c)=>{$('#poCust').value=c.name;$('#poCustId').value=c.id;showCustPOSummary(c.id);showCustNote(c.name,c.note);});
}
async function showCustPOSummary(id){
  const c=(await apiQuery("SELECT name,note,address FROM customers WHERE id=?",[id])).data[0];if(!c)return;
  const t=(await apiQuery("SELECT COUNT(*) as cnt,COALESCE(SUM(total-tax_hst),0) as rev,COALESCE(SUM(total-paid_amount),0) as due,MAX(order_date) as last FROM purchase_orders WHERE "+ACT_PO+" AND customer_id=?",[id])).data[0];
  const top=(await apiQuery("SELECT pi.product_name,SUM(pi.qty) as tq FROM purchase_orders po JOIN po_items pi ON pi.po_id=po.id WHERE "+ACT_PO_A+" AND po.customer_id=? GROUP BY pi.product_name ORDER BY tq DESC LIMIT 3",[id])).data;
  const topText=top.map(x=>esc(x.product_name)+' '+esc(fQ(x.tq))).join(', ');
  const el=$('#poCustInfo');if(!el)return;
  el.innerHTML=`${c.note?`<div class="note-box"><b>거래처 노트</b> ${esc(c.note)}</div>`:''}
    <div class="info-box">${t.cnt?`지난 주문 ${fN(t.cnt)}번, 매출 ${fC(t.rev)}, 마지막 주문 ${esc(t.last)}`:'첫 주문입니다.'}${t.due>0.004?` · <b class="text-red">받을 돈 ${fC(t.due)}</b>`:''}
    ${top.length?`<br>많이 시킨 음식: ${topText}`:''}</div>`;
}

window.addPOItem=()=>{_poItems.push({catId:'',name:'',qty:1,price:0});renderPOItems();};
window.rmPOItem=i=>{_poItems.splice(i,1);if(!_poItems.length)_poItems=[{catId:'',name:'',qty:1,price:0}];renderPOItems();};

function renderPOItems(){
  const opts=_poProds.map(p=>`<option value="${p.id}" data-price="${p.price}">${esc(p.name)}</option>`).join('');
  let h='';_poItems.forEach((it,i)=>{
    h+=`<div class="sale-item">
      <div class="fg"><label>제품</label><select onchange="poItemSel(${i},this)"><option value="">선택하세요</option>${opts}</select></div>
      <div class="fg" style="max-width:80px"><label>수량</label><input type="number" value="${it.qty}" min="0.001" step="any" title="소수 가능 (예: 0.5, 1.25)" oninput="poItemQty(${i},this.value)"></div>
      <div class="fg" style="max-width:120px"><label>단가 ($)</label><input type="number" value="${it.price}" step="0.01" oninput="poItemPrice(${i},this.value)"></div>
      <button class="remove-btn" onclick="rmPOItem(${i})" title="이 품목 빼기">×</button>
    </div>`;
  });
  const area=$('#poItemsArea');if(area)area.innerHTML=h;
  // Restore selections
  const sels=$$('#poItemsArea select');
  sels.forEach((sel,i)=>{if(_poItems[i]&&_poItems[i].catId)sel.value=_poItems[i].catId;});
  calcPOTotal();
}

window.poItemSel=(i,sel)=>{
  const v=sel.value;_poItems[i].catId=v;
  if(v){const pr=_poProds.find(p=>p.id==v);if(pr){_poItems[i].name=pr.name;_poItems[i].price=pr.price;}}
  renderPOItems();
};
window.poItemQty=(i,v)=>{const q=Math.round((parseFloat(v)||0)*1000)/1000;_poItems[i].qty=q>0?q:1;calcPOTotal();};
window.poItemPrice=(i,v)=>{_poItems[i].price=parseFloat(v)||0;calcPOTotal();};

function calcPOTotal(){
  const disType=$('#poDisType')?.value||'$';
  const disVal=parseFloat($('#poDis')?.value)||0;
  const hstR=parseFloat($('#poHST')?.value)||0;
  let sum=0;_poItems.forEach(it=>sum+=Math.round(it.qty*(it.price||0)*100)/100);
  const discAmt=disType==='%'?(sum*disVal/100):disVal;
  const net=sum-discAmt;
  const hstAmt=net*hstR/100;
  const total=net+hstAmt;
  const el=$('#poTotalArea');
  if(!el)return;
  el.innerHTML=`<div class="sale-items-total">소계 ${fC(sum)}${discAmt>0?` − 할인 ${disType==='%'?disVal+'% = ':''}${fC(discAmt)}`:''}${hstR>0?` + HST ${hstR}% ${fC(hstAmt)}`:''} = <strong>합계 ${fC(total)}</strong></div>`;
}

// PO 저장은 main 프로세스에서 한 트랜잭션으로 처리합니다. (electron/po-service.js)
function collectPO(id){
  return {id:id||null,customerId:$('#poCustId').value,orderDate:$('#poDate').value,deliveryDate:$('#poDel').value||'',
    discount:parseFloat($('#poDis').value)||0,discountType:$('#poDisType').value||'$',
    gstRate:0,pstRate:0,hstRate:parseFloat($('#poHST').value)||0,
    paymentMethod:$('#poPay').value,note:$('#poNote').value||'',cancelled:!!$('#poCancel')?.checked,version:id?($('#editVer')?.value??null):null,
    items:_poItems.map(it=>({catId:it.catId,name:it.name,qty:it.qty,price:it.price}))};
}
async function submitPO(id){
  if(!validate([{id:'poDate',label:'주문일',type:'date'}]))return;
  if(!$('#poCustId').value){showInlineErr('거래처를 선택하세요.');return;}
  if(!_poItems.some(it=>it.catId&&it.qty>0)){showInlineErr('품목을 하나 이상 넣으세요.');return;}
  const btn=$('#savePOBtn');if(btn)btn.disabled=true;
  try{
    const r=await api.savePO(collectPO(id));
    if(!r.ok){showInlineErr(esc(r.error||'저장하지 못했습니다'));return;}
    closeM();_poSel=Number(r.id)||_poSel;if(_curPage==='po')refreshPO(id?_poPg:1);else refreshPage();
  }finally{if(btn)btn.disabled=false;}
}
window.savePO=()=>submitPO(null);

window.editPO=async(id)=>{
  const po=(await apiQuery("SELECT po.*,c.name as cn FROM purchase_orders po LEFT JOIN customers c ON po.customer_id=c.id WHERE po.id=?",[id])).data[0];
  if(!po)return;
  _poProds=(await apiQuery("SELECT * FROM catalog ORDER BY name")).data;
  const items=(await apiQuery("SELECT * FROM po_items WHERE po_id=?",[id])).data;
  _poItems=items.map(it=>({catId:String(it.catalog_id||''),name:it.product_name,qty:it.qty,price:it.price}));
  if(!_poItems.length)_poItems=[{catId:'',name:'',qty:1,price:0}];
  const dt=po.discount_type||'$',payOpts=methodOpts(po.payment_method);

  openM(`<h3>주문 #${id} 수정</h3><input type="hidden" id="editVer" value="${po.row_version??''}">
    ${po.invoice_date?`<div class="info-box" style="font-size:.85em">이 주문은 ${esc(po.invoice_date)}에 인보이스를 발행했습니다. 금액이나 품목을 고치면 인보이스를 다시 발행해서 거래처에 보내 주세요. (발행일은 처음 날짜로 유지됩니다)</div>`:''}
    <div class="fg"><label>거래처</label>
      <div style="position:relative"><input id="poCust" value="${esc(po.cn||'')}" autocomplete="off"><input type="hidden" id="poCustId" value="${po.customer_id||''}"></div>
    </div>
    <div id="poCustInfo"></div>
    <div class="fg-row"><div class="fg"><label>주문일</label><input type="date" id="poDate" value="${esc(po.order_date)}"></div><div class="fg"><label>배달 예정일</label><input type="date" id="poDel" value="${esc(po.delivery_date||'')}"></div></div>
    <h4 style="margin:12px 0 8px;color:var(--text-muted)">주문 품목</h4>
    <div id="poItemsArea"></div>
    <button class="btn" onclick="addPOItem()" style="margin:8px 0">+ 품목 추가</button>
    <div id="poTotalArea"></div>
    <div class="fg-row">
      <div class="fg"><label>할인 방식</label><select id="poDisType" onchange="calcPOTotal()"><option value="$" ${dt==='$'?'selected':''}>$ (금액)</option><option value="%" ${dt==='%'?'selected':''}>% (비율)</option></select></div>
      <div class="fg"><label>할인</label><input type="number" id="poDis" value="${po.discount||0}" step="0.01" oninput="calcPOTotal()"></div>
    </div>
    <div class="fg-row">
      <div class="fg"><label>HST (%)</label><input type="number" id="poHST" value="${po.tax_hst_rate||0}" step="0.01" min="0" oninput="calcPOTotal()"></div>
      <div class="fg"><label>결제 방법</label><select id="poPay">${payOpts}</select></div>
    </div>
    <div class="fg"><label><input type="checkbox" id="poCancel" ${po.payment_status==='Cancelled'?'checked':''} style="width:auto;margin-right:6px">주문 취소 (매출과 세금 보고서에서 제외)</label><div style="font-size:.8em;color:var(--text-muted)">입금 상태(미입금, 일부 입금, 입금 완료)는 입금 기록으로 자동 계산됩니다.</div></div>
    <div class="fg"><label>메모</label><input id="poNote" value="${esc(po.note)}"></div>
    <div style="text-align:right;margin-top:16px"><button class="btn gray" onclick="closeM()" style="margin-right:8px">취소</button><button class="btn" id="savePOBtn" onclick="updatePO(${id})">저장</button></div>`);

  setTimeout(setupPoCust,100);
  if(po.customer_id)showCustPOSummary(po.customer_id);
  renderPOItems();
};

window.updatePO=id=>submitPO(id);

window.delPO=async(id)=>{if(!confirm('이 주문을 지울까요? 품목과 입금 기록도 함께 지워집니다.\n(지운 뒤에도 백업 · 연결 → 변경 기록에서 되돌릴 수 있습니다)'))return;
  const r=await api.deletePO(id);if(!r.ok)alert(r.error);closeM();refreshPage();};

// Payment status management — click badge to record payment
window.toggleDelivered=async(id,cur)=>{
  await apiRun("UPDATE purchase_orders SET delivered=? WHERE id=?",[cur?0:1,id]);
  if($('#modBox .po-view')&&$('#mod').style.display==='flex')closeM();
  refreshPage();
};

window.togglePayStatus=async(id,partial)=>{
  const po=(await apiQuery("SELECT po.total,po.paid_amount,po.payment_status,c.name AS cname FROM purchase_orders po LEFT JOIN customers c ON c.id=po.customer_id WHERE po.id=?",[id])).data[0];
  if(!po)return;
  const cur=po.payment_status||'Unpaid';
  const paid=po.paid_amount||0;const remaining=Math.max(Math.round((po.total-paid)*100)/100,0);
  const logs=(await apiQuery("SELECT * FROM payment_log WHERE po_id=? ORDER BY date DESC,id DESC",[id])).data;
  let logHtml='';
  if(logs.length>0){
    logHtml=`<h4 style="margin:16px 0 8px;color:var(--text-muted)">입금 기록</h4>
      <table><tr><th>날짜</th><th>금액</th><th>메모</th><th></th></tr>
      ${logs.map(l=>`<tr><td>${esc(l.date)}</td><td class="text-green text-bold">${fC(l.amount)}</td><td>${esc(l.note||'-')}</td><td><button class="act-btn del" onclick="delPayLog(${id},${l.id})" title="이 입금 기록 지우기">×</button></td></tr>`).join('')}</table>`;
  }
  const cancelled=cur==='Cancelled';
  openM(`<h3>입금 · 주문 ${id}${po.cname?` · ${esc(po.cname)}`:''}</h3>
    <div class="db-info-grid">
      <div class="db-info-item"><div class="label">합계</div><div class="value">${fC(po.total)}</div></div>
      <div class="db-info-item"><div class="label">지금까지 받은 돈</div><div class="value text-green">${fC(paid)}</div></div>
      <div class="db-info-item"><div class="label">남은 돈</div><div class="value text-red">${fC(remaining)}</div></div>
      <div class="db-info-item"><div class="label">상태</div><div class="value">${esc(payL(cur))}</div></div>
    </div>
    ${cancelled?'<div class="info-box warn">취소된 주문입니다. 입금을 기록해도 상태는 "취소됨"으로 남습니다.</div>':''}
    ${remaining>0?`
    ${payBtns(id,remaining)}
    <div style="font-size:.82em;color:var(--text-muted);margin:6px 0 2px">누르면 오늘 날짜로 바로 기록됩니다. 잘못 눌렀으면 화면 아래의 [취소]를 누르세요.</div>`
    :'<div class="info-box success" style="margin:10px 0">모두 받았습니다.</div>'}
    <div style="margin-top:10px"><a href="#" onclick="event.preventDefault();$('#payPartial').classList.toggle('hidden');$('#payAmt').focus()">${remaining>0?'일부만 받았거나 날짜가 다를 때':'추가로 받은 돈 기록하기'}</a></div>
    <div id="payPartial" class="${partial?'':'hidden'}" style="margin-top:8px;padding:12px;border:1px solid var(--border);border-radius:8px">
      <div class="fg-row">
        <div class="fg"><label>받은 금액 ($) *</label><input type="number" id="payAmt" value="${remaining>0?remaining.toFixed(2):''}" step="0.01" min="0"></div>
        <div class="fg"><label>날짜 *</label><input type="date" id="payDate" value="${today()}"></div>
      </div>
      <div class="fg"><label>메모 (선택)</label><input id="payNote" placeholder="예: 다음 주에 나머지"></div>
      <div style="display:flex;gap:8px;justify-content:flex-end">
        ${PAY_METHODS.map((m,i)=>`<button class="btn ${i?'navy':''}" onclick="applyPayment(${id},'${m}')">${m}${i?'로':'으로'} 기록</button>`).join('')}
      </div>
    </div>
    ${logHtml}
    <div style="text-align:right;margin-top:14px"><button class="btn gray" onclick="closeM()">닫기</button></div>`);
};
// 입금 메모: 받은 방법(현금/이체/체크) + 사용자가 적은 메모
const payNote=(method,note)=>[method,String(note||'').trim()].filter(Boolean).join(' · ');
// 한 번에 끝나는 입금: 남은 돈 전액을 오늘 날짜로 기록합니다.
window.quickPay=async(id,method,amt)=>{
  const r=await api.addPayment(id,amt,today(),payNote(method,''));
  if(!r.ok){showInlineErr(esc(r.error||'처리하지 못했습니다'));return;}
  closeM();refreshPage();
  showUndo(`주문 #${id}: ${method} ${fC(amt)}을 기록했습니다.`,()=>api.deletePayment(id,r.logId));
};
window.applyPayment=async(id,method)=>{
  const amt=parseFloat($('#payAmt').value)||0;
  if(amt<=0){showInlineErr('받은 금액을 입력하세요.');return;}
  const date=$('#payDate').value;
  if(!date){showInlineErr('날짜를 입력하세요.');return;}
  // 남은 금액보다 많이 입력하면 한 번 더 확인합니다. (자릿수를 잘못 쳤을 때를 막기 위해)
  const po=(await apiQuery("SELECT total,paid_amount FROM purchase_orders WHERE id=?",[id])).data[0];
  if(po){const remain=Math.round(((po.total||0)-(po.paid_amount||0))*100)/100;
    if(amt-remain>0.004&&!confirm(remain>0?`받을 돈은 ${fC(remain)}인데 ${fC(amt)}를 입력하셨습니다.\n${fC(Math.round((amt-remain)*100)/100)}를 더 받은 것으로 기록됩니다. 이대로 저장할까요?`:`이 주문은 이미 다 받았습니다. 그래도 ${fC(amt)}를 추가로 기록할까요?`))return;}
  const r=await api.addPayment(id,amt,date,payNote(method,$('#payNote').value));
  if(!r.ok){showInlineErr(esc(r.error||'처리하지 못했습니다'));return;}
  closeM();refreshPage();
  showUndo(`주문 #${id}: ${method} ${fC(amt)}을 기록했습니다.${r.remaining>0?` (남은 돈 ${fC(r.remaining)})`:''}`,()=>api.deletePayment(id,r.logId));
};
// 저장한 뒤 지금 보고 있는 화면을 새로 고칩니다.
function refreshPage(){const e=PAGE_TABLES[_curPage];if(e&&e[1])e[1]();}
// 방금 한 일을 되돌리는 [취소] 띠. 다음 기록을 하거나 10초가 지나면 사라집니다.
// (사라진 뒤에도 주문의 입금 기록에서 지울 수 있습니다)
let _undoTimer=null;
function showUndo(text,undoFn){
  let bar=$('#undoBar');if(bar)bar.remove();clearTimeout(_undoTimer);
  bar=document.createElement('div');bar.id='undoBar';
  bar.innerHTML=`<span>${esc(text)}</span><button id="undoBtn">취소</button><button id="undoX" title="닫기">×</button>`;
  document.body.appendChild(bar);
  $('#undoX').onclick=()=>bar.remove();
  $('#undoBtn').onclick=async()=>{
    $('#undoBtn').disabled=true;
    const r=await undoFn();
    bar.remove();
    if(r&&r.ok===false){alert('취소하지 못했습니다: '+(r.error||''));return;}
    refreshPage();
  };
  _undoTimer=setTimeout(()=>{if(bar.isConnected)bar.remove();},10000);
}
window.delPayLog=async(poId,logId)=>{
  if(!confirm('이 입금 기록을 지울까요?\n(지운 뒤에도 백업 · 연결 → 변경 기록에서 되돌릴 수 있습니다)'))return;
  const r=await api.deletePayment(poId,logId);
  if(!r.ok){alert(r.error);return;}
  refreshPage();
  if($('#mod').style.display==='flex'){if($('#modBox .po-view'))viewPO(poId);else togglePayStatus(poId);}
};

// 인보이스 PDF (거래처에 보내는 문서라서 영어로 만듭니다. 이름은 A, B, C를 뺀 원래 이름)
window.genInvoice=async(id)=>{
  const po=(await apiQuery("SELECT po.*,COALESCE(c.base_name,c.name) as cn,c.phone as cph,c.address as caddr FROM purchase_orders po LEFT JOIN customers c ON po.customer_id=c.id WHERE po.id=?",[id])).data[0];
  if(!po)return;
  const items=(await apiQuery("SELECT pi.* FROM po_items pi WHERE pi.po_id=?",[id])).data;
  const ci=(await apiQuery("SELECT * FROM company_info WHERE id=1")).data[0]||{};

  const disType=po.discount_type||'$';
  const discAmt=disType==='%'?(po.subtotal*po.discount/100):po.discount;
  // 발행일은 처음 발행한 날짜로 고정합니다. 다시 발행하면 발행일은 그대로 두고 '재발행' 날짜만 따로 표시합니다.
  const issued=po.invoice_date||today();
  const reprint=po.invoice_date&&po.invoice_date!==today()?today():'';

  const html=`<!DOCTYPE html><html><head><meta charset="UTF-8"><style>
    *{margin:0;padding:0;box-sizing:border-box;}
    body{font-family:'Segoe UI',Arial,sans-serif;padding:40px;color:#121A2E;font-size:13px;}
    .inv-header{display:flex;justify-content:space-between;margin-bottom:30px;padding-bottom:20px;border-bottom:3px solid #2140C4;}
    .inv-title{font-size:28px;font-weight:bold;color:#2140C4;}
    .inv-company{text-align:right;font-size:12px;color:#555;}
    .inv-company strong{font-size:14px;color:#121A2E;}
    .inv-meta{display:flex;justify-content:space-between;margin-bottom:25px;}
    .inv-meta-box{background:#F1F4FA;padding:15px;border-radius:8px;flex:1;margin:0 5px;}
    .inv-meta-box:first-child{margin-left:0;}.inv-meta-box:last-child{margin-right:0;}
    .inv-meta-label{font-size:11px;color:#4A556F;text-transform:uppercase;letter-spacing:.5px;margin-bottom:4px;}
    .inv-meta-val{font-size:14px;font-weight:bold;}
    table{width:100%;border-collapse:collapse;margin:20px 0;}
    th{background:#2140C4;color:#fff;padding:10px 12px;text-align:left;font-size:12px;text-transform:uppercase;letter-spacing:.5px;}
    td{padding:10px 12px;border-bottom:1px solid #D5DBE8;}
    tr:nth-child(even) td{background:#F8FAFD;}
    .text-right{text-align:right;}
    .totals{margin-top:10px;margin-left:auto;width:300px;}
    .totals-row{display:flex;justify-content:space-between;padding:8px 12px;font-size:13px;}
    .totals-row.final{background:#2140C4;color:#fff;border-radius:6px;font-size:16px;font-weight:bold;margin-top:5px;}
    .totals-row.disc{color:#B93A08;}
    .inv-footer{margin-top:40px;padding-top:15px;border-top:1px solid #D5DBE8;font-size:11px;color:#999;text-align:center;}
  </style></head><body>
    <div class="inv-header">
      <div><div class="inv-title">INVOICE</div><div style="margin-top:5px;color:#4A556F">Invoice #${po.id} | Invoice Date: ${esc(issued)}${reprint?` <span style="font-size:11px">(Reprinted ${esc(reprint)})</span>`:''}
      </div></div>
      <div class="inv-company"><strong>${esc(ci.name||'My Business')}</strong><br>${esc(ci.address||'')}<br>${esc(ci.contact||'')}${ci.hst_number?`<br>GST/HST No. ${esc(ci.hst_number)}`:''}</div>
    </div>
    <div class="inv-meta">
      <div class="inv-meta-box"><div class="inv-meta-label">Bill To</div><div class="inv-meta-val">${esc(po.cn)}</div><div style="font-size:12px;color:#555;margin-top:4px">${esc(po.cph||'')}<br>${esc(po.caddr||'')}</div></div>
      <div class="inv-meta-box"><div class="inv-meta-label">Order Date</div><div class="inv-meta-val">${esc(po.order_date)}</div></div>
      <div class="inv-meta-box"><div class="inv-meta-label">Delivery Date</div><div class="inv-meta-val">${esc(po.delivery_date||'TBD')}</div></div>
      <div class="inv-meta-box"><div class="inv-meta-label">Payment</div><div class="inv-meta-val">${esc(po.payment_method)}</div>${ci.payment_terms?`<div style="font-size:12px;color:#555;margin-top:4px">Terms: ${esc(ci.payment_terms)}</div>`:''}</div>
    </div>
    <table>
      <tr><th>#</th><th>Product</th><th class="text-right">Qty</th><th class="text-right">Unit Price</th><th class="text-right">Subtotal</th></tr>
      ${items.map((it,i)=>`<tr><td>${i+1}</td><td>${esc(it.product_name)}</td><td class="text-right">${it.qty}</td><td class="text-right">${fC(it.price)}</td><td class="text-right">${fC(it.total)}</td></tr>`).join('')}
    </table>
    <div class="totals">
      <div class="totals-row"><span>Subtotal</span><span>${fC(po.subtotal)}</span></div>
      ${po.discount>0?`<div class="totals-row disc"><span>Discount${disType==='%'?' ('+po.discount+'%)':''}</span><span>−${fC(discAmt)}</span></div>`:''}
      ${(po.tax_hst||0)>0?`<div class="totals-row"><span>HST (${po.tax_hst_rate||0}%)</span><span>${fC(po.tax_hst)}</span></div>`:''}
      <div class="totals-row final"><span>Total (CAD)</span><span>${fC(po.total)}</span></div>
    </div>
    ${po.note?`<div style="margin-top:20px;padding:12px;background:#F1F4FA;border-radius:6px;font-size:12px"><strong>Note:</strong> ${esc(po.note)}</div>`:''}
    <div class="inv-footer">Thank you for your business!</div>
  </body></html>`;

  const result=await api.generateInvoice(html);
  if(result.ok){
    // 처음 발행할 때만 발행일을 기록합니다. (다시 발행해도 처음 날짜가 남음)
    await apiRun("UPDATE purchase_orders SET invoice_date=? WHERE id=? AND COALESCE(invoice_date,'')=''",[issued,id]);
    refreshPage();
  }else if(result.error&&result.error!=='Cancelled')alert('인보이스를 만들지 못했습니다.\n'+result.error);
};

// ============================================================
// EXPENSE
// ============================================================
let _expPg=1;
async function loadExpense(){destroyCharts();$('#hd').innerText='지출';
  $('#hdAct').innerHTML=`<button class="btn gray" onclick="openAiReceipts()">영수증 자동 입력 <span id="aiBadge"></span></button><button class="btn" onclick="addExpense()">지출 추가</button>`;
  $('#ct').innerHTML=`<div class="filter-bar">
      <div class="fg"><label>시작일</label><input type="date" id="expFrom" value="${_f.exp.from}"></div>
      <div class="fg"><label>종료일</label><input type="date" id="expTo" value="${_f.exp.to}"></div>
      <div class="fg" style="flex:1"><label>검색 (지출 이름)</label><input id="expSrch" placeholder="지출 이름" value="${esc(_f.exp.sr)}"></div>
      <div class="fg"><label>항목</label><select id="expCatF" onchange="refreshExp(1)"><option value="">전체</option><option value="-"${_f.exp.cat==='-'?' selected':''}>미분류만</option>${EXP_CATS.map(e=>`<option value="${e[0]}"${_f.exp.cat===e[0]?' selected':''}>${e[0]} ${esc(e[1])}</option>`).join('')}</select></div>
      <button class="btn" onclick="refreshExp(1)">조회</button>
    </div>
    <div id="expT"><div class="loading">불러오는 중...</div></div>`;refreshExp(1);refreshAiBadge();}

// ============================================================
// 영수증 자동 입력 (Azure) — 사진 → 확인 → Expense 저장
// ============================================================
async function refreshAiBadge(){
  const b=$('#aiBadge');if(!b||!api.aiPendingCount)return;
  const r=await api.aiPendingCount();if(!r.ok)return;
  b.innerHTML=r.pending?`<span class="badge badge-orange" style="margin-left:6px">확인 대기 ${r.pending}</span>`:'';
}
if(window.api?.onAiProgress){
  window.api.onAiProgress(p=>{const el=$('#aiProg');if(!el)return;
    el.innerHTML=p.done<p.total?`<div class="info-box">인식 중 ${p.done+1} / ${p.total} — ${esc(p.current)}</div>`:'';});
}
window.openAiReceipts=async()=>{
  const st=await api.aiSettingsGet();
  const usage=st.ok?st.usage:{count:0,limit:500};
  openM(`<h3>영수증 자동 입력</h3>
    ${`<div class="info-box" style="font-size:.85em"><strong>컴퓨터에서 사진 선택</strong>: 영수증 사진을 고릅니다. Ctrl이나 Shift를 누른 채 클릭하면 여러 장을 한 번에 고를 수 있고, 한 장씩 차례로 인식합니다.<br>
      휴대폰 앱에서 찍은 영수증도 이 목록에 나타납니다. 확인 대기 목록은 휴대폰과 다른 컴퓨터에서도 이어서 확인할 수 있습니다.<br>
      인식 결과를 확인하고 저장하면 지출이 만들어지고 영수증 사진이 함께 연결됩니다. 이번 달 사용 ${usage.count} / ${usage.limit}장</div>
    <div style="display:flex;gap:8px;margin-bottom:10px"><button class="btn" onclick="aiImport()">컴퓨터에서 사진 선택 (여러 장 가능)</button><button class="btn gray" onclick="renderAiDrafts()" title="휴대폰에서 올린 영수증을 불러옵니다">새로 고침</button></div>`}
    <div id="aiProg"></div><div id="aiRes"></div>
    <div id="aiDrafts"><div class="loading">불러오는 중...</div></div>
    <div style="text-align:right;margin-top:12px"><button class="btn gray" onclick="closeM();refreshExp(1);refreshAiBadge()">닫기</button></div>`,'modal-lg');
  renderAiDrafts();
};
window.aiImport=async()=>{
  $('#aiRes').innerHTML='';
  const r=await api.aiImportFiles();
  if(!r.ok){if(r.error!=='Cancelled')$('#aiRes').innerHTML=`<div class="info-box err">${esc(r.error)}</div>`;return;}
  const parts=[r.merged?`사진 ${r.merged}장을 영수증 1건으로 합쳐 처리`:`${r.processed}건 처리`];if(r.duplicates)parts.push(`중복 ${r.duplicates}건 건너뜀`);if(r.errors)parts.push(`인식 실패 ${r.errors}건`);
  $('#aiRes').innerHTML=`<div class="info-box ${r.errors?'warn':'success'}">${esc(parts.join(' · '))}</div>`;
  renderAiDrafts();refreshAiBadge();
};
window.aiRetry=async(id)=>{
  const r=await api.aiDraftRetry(id);
  if(!r.ok)alert('다시 인식하지 못했습니다.\n'+(r.error||''));
  renderAiDrafts();refreshAiBadge();
};
async function renderAiDrafts(){
  const el=$('#aiDrafts');if(!el)return;
  const r=await api.aiDraftsList();
  if(!r.ok){el.innerHTML=`<div class="info-box err">${esc(r.error)}</div>`;return;}
  if(!r.drafts.length){el.innerHTML='<p style="color:var(--text-muted);text-align:center;padding:16px">확인 대기 중인 영수증이 없습니다.</p>';return;}
  const head=`<div style="display:flex;justify-content:space-between;align-items:center;margin:4px 0 8px"><strong>확인 대기 ${r.drafts.length}건</strong><button class="btn gray" onclick="aiCancelAll()" title="확인 대기 중인 영수증을 모두 가져오기 전으로 되돌립니다">전체 가져오기 취소</button></div>`;
  for(const d of r.drafts){let it=[];try{it=JSON.parse(d.items_json||'[]')||[];}catch(e){}_aiItems[d.id]=it;}
  // 같은 가게(지출 이름)로 마지막에 고른 항목을 미리 채웁니다.
  // 비슷한 가게의 지난 지출로 지출 이름과 항목을 미리 채웁니다. (예: 'H MART #123'은 'H Mart'와 같은 가게)
  _aiSug=await loadSuggester();
  const nameOf=d=>{const n=d.name||d.merchant||'';if(n&&n!==d.merchant)return n;return _aiSug({merchant:d.merchant}).name||n;};
  const catOf=d=>_aiSug({name:nameOf(d),merchant:d.merchant}).category;
  el.innerHTML=head+r.drafts.map(d=>`<div class="card ai-card" style="margin-bottom:10px;display:flex;gap:12px;align-items:flex-start" id="aiCard${d.id}">
    <div style="width:120px;flex-shrink:0;text-align:center">${d.thumb?`<img src="${esc(d.thumb)}" style="max-width:120px;max-height:160px;border-radius:6px;cursor:pointer" onclick="api.aiDraftOpen(${d.id})">`:`<button class="btn gray" onclick="api.aiDraftOpen(${d.id})">원본 보기</button>`}
      <div style="font-size:.75em;color:var(--text-muted);word-break:break-all;margin-top:4px">${esc(d.source_name)}</div></div>
    <div style="flex:1;min-width:0">
      ${d.error?`<div class="info-box err" style="font-size:.85em">${esc(d.error)}<br>직접 입력해서 저장하거나 <button class="btn gray" style="padding:2px 10px;font-size:.95em" onclick="aiRetry(${d.id})">다시 인식</button>을 누르세요.</div>`
        :(!d.merchant&&!d.subtotal&&!d.warnings?`<div class="info-box" style="font-size:.85em">아직 인식 결과가 없습니다. (휴대폰에서 방금 올렸다면 잠시 뒤 새로 고침) <button class="btn gray" style="padding:2px 10px;font-size:.95em" onclick="aiRetry(${d.id})">다시 인식</button></div>`:'')}
      ${d.warnings?`<div class="info-box warn" style="font-size:.85em">${esc(d.warnings).replace(/\n/g,'<br>')}</div>`:''}
      <div class="fg-row">
        <div class="fg"><label>지출 이름 *</label><input id="aiN${d.id}" value="${esc(nameOf(d))}" onchange="aiNameChanged(${d.id})"></div>
        <div class="fg"><label>항목 (T2125)</label><select id="aiC${d.id}">${catOptions(catOf(d))}</select></div>
        <div class="fg"><label>날짜 *</label><input type="date" id="aiDt${d.id}" value="${esc(d.date)}"></div>
      </div>
      <div class="fg-row">
        <div class="fg"><label>금액 (세금 제외)</label><input type="number" step="0.01" id="aiA${d.id}" value="${d.subtotal}" oninput="aiTotal(${d.id})"></div>
        <div class="fg"><label>HST %</label><input type="number" step="0.01" id="aiR${d.id}" value="${d.hst_rate}" oninput="aiRecalc(${d.id})"></div>
        <div class="fg"><label>HST ($)</label><input type="number" step="0.01" id="aiT${d.id}" value="${d.tax}" oninput="aiTotal(${d.id})"></div>
      </div>
      <div style="font-size:.9em;margin:-4px 0 8px">입력 합계: <strong id="aiSum${d.id}"></strong> <span id="aiSumChk${d.id}"></span></div>
      <details class="fg"><summary style="cursor:pointer;font-size:.85em;color:var(--text-muted)">품목 <span id="aiItN${d.id}"></span> (기록용, 세금 계산에는 쓰지 않음)</summary><div id="aiIt${d.id}" style="margin-top:6px"></div></details>
      <div class="fg"><label>메모</label><input id="aiNo${d.id}" value="${esc(d.merchant?'가맹점: '+d.merchant:'')}"></div>
      <div style="display:flex;gap:8px;justify-content:space-between;align-items:center">
        <span style="font-size:.85em;color:var(--text-muted)">영수증에 찍힌 합계: <strong id="aiRT${d.id}" data-v="${Number(d.total)||0}">${fC(d.total)}</strong></span>
        <span><button class="btn gray" onclick="aiCancel(${d.id})" title="올린 사진과 인식 결과를 지웁니다. 나중에 같은 사진을 다시 가져올 수 있습니다">가져오기 취소</button> <button class="btn" onclick="aiSave(${d.id})">저장</button></span>
      </div>
    </div></div>`).join('');
  r.drafts.forEach(d=>{aiItemsRender(d.id);aiTotal(d.id);});
}
// HST %를 바꾸면 세전 금액에 세율을 곱해 HST 금액을 다시 계산합니다.
window.aiRecalc=id=>{
  const a=parseFloat($('#aiA'+id).value)||0,r=parseFloat($('#aiR'+id).value)||0;
  $('#aiT'+id).value=(Math.round(a*r)/100).toFixed(2);aiTotal(id);
};
// 세전 금액 + HST가 영수증에 찍힌 합계와 같은지 보여 줍니다.
window.aiTotal=id=>{
  const a=parseFloat($('#aiA'+id)?.value)||0,t=parseFloat($('#aiT'+id)?.value)||0,rt=Number($('#aiRT'+id)?.dataset.v)||0;
  const sum=r2(a+t),el=$('#aiSum'+id),ck=$('#aiSumChk'+id);if(!el)return;
  el.textContent=fC(sum);
  ck.innerHTML=!rt?'':(Math.abs(sum-rt)<0.015?'<span class="text-green">영수증 합계와 같음</span>':`<span class="text-red">영수증 합계(${fC(rt)})와 ${fC(r2(sum-rt))} 차이</span>`);
};

// ---- 품목 라인 (기록용) ----
const _aiItems={};
const r2=n=>Math.round((Number(n)||0)*100)/100;
window.aiItemsRender=id=>{
  const box=$('#aiIt'+id);if(!box)return;
  const items=_aiItems[id]||[];
  const n=$('#aiItN'+id);if(n)n.textContent=`${items.length}줄`;
  const sum=r2(items.reduce((s,i)=>s+(Number(i.amount)||0),0));
  box.innerHTML=`<div style="overflow-x:auto"><table style="font-size:.85em;table-layout:fixed;width:100%"><tr><th style="width:28px">#</th><th>품목</th><th style="width:60px">수량</th><th style="width:90px">금액</th><th style="width:40px"></th></tr>
    ${items.length===0?'<tr><td colspan="5" style="text-align:center;color:var(--text-muted)">인식된 품목이 없습니다.</td></tr>':''}
    ${items.map((it,k)=>`<tr>
      <td>${k+1}</td>
      <td><input value="${esc(it.description)}" oninput="aiItemSet(${id},${k},'description',this.value)" style="padding:4px;width:100%;box-sizing:border-box"></td>
      <td><input type="number" step="0.01" value="${it.qty}" oninput="aiItemSet(${id},${k},'qty',this.value)" style="padding:4px;width:100%;box-sizing:border-box"></td>
      <td><input type="number" step="0.01" value="${it.amount}" oninput="aiItemSet(${id},${k},'amount',this.value)" style="padding:4px;width:100%;box-sizing:border-box"></td>
      <td><button class="act-btn del" onclick="aiItemDel(${id},${k})" title="줄 삭제 (긴 영수증에서 두 번 잡힌 줄 등)">×</button></td>
    </tr>`).join('')}</table></div>
    <div style="display:flex;justify-content:space-between;align-items:center;margin-top:6px;font-size:.85em">
      <span>라인 합계 <strong>${fC(sum)}</strong></span>
      <button class="act-btn" onclick="aiItemAdd(${id})">+ 줄 추가</button>
    </div>`;
};
window.aiItemSet=(id,k,f,v,rerender)=>{
  const it=(_aiItems[id]||[])[k];if(!it)return;
  if(f==='description')it.description=v;else it[f]=r2(v);
  if((f==='qty'||f==='amount')&&it.qty)it.unitPrice=r2(it.amount/it.qty);
  if(rerender)aiItemsRender(id);
};
window.aiItemAdd=id=>{(_aiItems[id]=_aiItems[id]||[]).push({description:'',qty:1,unitPrice:0,amount:0});aiItemsRender(id);};
window.aiItemDel=(id,k)=>{(_aiItems[id]||[]).splice(k,1);aiItemsRender(id);};
let _aiSug=()=>({name:'',category:''});
window.aiNameChanged=async(id)=>{const sel=$('#aiC'+id);if(!sel||sel.value)return;const c=_aiSug({name:$('#aiN'+id)?.value,merchant:merchantOf($('#aiNo'+id)?.value)}).category;if(c&&!sel.value)sel.value=c;};
window.aiSave=async(id)=>{
  const r=await api.aiDraftSave(id,{name:$('#aiN'+id).value,category:$('#aiC'+id)?.value||'',date:$('#aiDt'+id).value,amount:$('#aiA'+id).value,hstRate:$('#aiR'+id).value,tax:$('#aiT'+id).value,note:$('#aiNo'+id).value,items:_aiItems[id]||[]});
  if(!r.ok){showInlineErr(esc(r.error));return;}
  const c=$('#aiCard'+id);if(c)c.remove();
  if(!document.querySelector('.ai-card'))renderAiDrafts();
  refreshAiBadge();
};
window.aiCancel=async(id)=>{
  if(!confirm('이 영수증 가져오기를 취소할까요?\n올린 사진과 인식 결과를 지웁니다. (컴퓨터에 있는 원본 사진은 그대로 남습니다)'))return;
  const r=await api.aiDraftCancel(id);
  if(!r.ok){showInlineErr(esc(r.error||'취소하지 못했습니다'));return;}
  renderAiDrafts();refreshAiBadge();
};
window.aiCancelAll=async()=>{
  if(!confirm('확인 대기 중인 영수증을 모두 가져오기 전으로 되돌릴까요?'))return;
  const r=await api.aiDraftsCancelAll();
  if(!r.ok){showInlineErr(esc(r.error||'취소하지 못했습니다'));return;}
  $('#aiRes').innerHTML=r.failed.length?`<div class="info-box warn">${r.cancelled}건 취소, ${r.failed.length}건은 취소하지 못했습니다: ${esc(r.failed.join(', '))}. 잠시 뒤 다시 시도하세요.</div>`:`<div class="info-box success">${r.cancelled}건의 가져오기를 취소했습니다.</div>`;
  renderAiDrafts();refreshAiBadge();
};

window.refreshExp=async(pg)=>{if(!$('#expT'))return;
  _expPg=pg||1;showLoading('#expT');
  _f.exp.from=$('#expFrom').value;_f.exp.to=$('#expTo').value;_f.exp.sr=$('#expSrch').value;_f.exp.cat=$('#expCatF')?.value||'';
  const from=_f.exp.from,to=_f.exp.to,sr=_f.exp.sr,cat=_f.exp.cat;
  let w="e.date>=? AND e.date<=?",p=[from,to];
  if(sr){w+=" AND LOWER(e.name) LIKE LOWER(?)";p.push('%'+sr+'%');}
  if(cat==='-')w+=" AND COALESCE(e.category,'')=''";else if(cat){w+=" AND e.category=?";p.push(cat);}
  const tot=(await apiQuery(`SELECT COUNT(*) as c FROM expenses e WHERE ${w}`,p)).data[0]?.c||0;
  const sm=(await apiQuery(`SELECT COALESCE(SUM(e.amount),0) as t,COALESCE(SUM(e.tax_hst),0) as h FROM expenses e WHERE ${w}`,p)).data[0];
  const off=(_expPg-1)*PG;
  const exps=(await apiQuery(`SELECT e.*,(SELECT COUNT(*) FROM expense_items i WHERE i.expense_id=e.id) AS item_cnt FROM expenses e WHERE ${w} ORDER BY e.date DESC,e.id DESC LIMIT ${PG} OFFSET ${off}`,p)).data;

  $('#expT').innerHTML=`<div class="summary-row"><div class="summary-item"><div class="label">지출 합계 (HST 제외)</div><div class="value">${fC(sm.t)}</div></div><div class="summary-item"><div class="label">낸 HST</div><div class="value">${fC(sm.h)}</div></div><div class="summary-item"><div class="label">건수</div><div class="value">${fN(tot)}</div></div></div>
    <table><tr><th>날짜</th><th>지출 이름</th><th>항목</th><th>금액</th><th>HST</th><th>합계</th><th>메모</th><th>영수증</th><th>관리</th></tr>
    ${exps.length===0?'<tr><td colspan="9" style="text-align:center;color:var(--text-muted)">지출 기록이 없습니다.</td></tr>':''}
    ${exps.map(e=>`<tr>
      <td>${esc(e.date)}</td>
      <td class="text-bold">${esc(e.name)}${e.item_cnt?` <button class="act-btn" onclick="viewExpItems(${e.id})" title="영수증 품목 보기">품목 ${e.item_cnt}</button>`:''}</td>
      <td style="font-size:.85em">${e.category?esc(catL(e.category)):'<span class="badge badge-orange">미분류</span>'}</td>
      <td>${fC(e.amount)}</td>
      <td>${(e.tax_hst||0)>0?fC(e.tax_hst):'—'}</td>
      <td class="text-bold">${fC(e.amount+(e.tax_hst||0))}</td>
      <td>${esc(e.note||'-')}</td>
      <td>${e.receipt_path?e.receipt_path.split('|').filter(p=>p).map((p,i)=>`<button class="act-btn" data-rp="${encodeURIComponent(p)}" onclick="openReceipt(decodeURIComponent(this.dataset.rp))">사진 ${i+1}</button>`).join(' '):'<span style="color:var(--text-light)">-</span>'}</td>
      <td><button class="act-btn" onclick="editExpense(${e.id})">수정</button><button class="act-btn del" onclick="delExpense(${e.id})">삭제</button></td>
    </tr>`).join('')}</table>${renderPager(tot,_expPg,'refreshExp')}`;
};

window.viewExpItems=async(id)=>{
  const e=(await apiQuery("SELECT * FROM expenses WHERE id=?",[id])).data[0];if(!e)return;
  const r=await api.getExpenseItems(id);const items=r.ok?r.items:[];
  const sum=items.reduce((s,i)=>s+i.amount,0),hst=items.reduce((s,i)=>s+i.hst,0);
  openM(`<h3>영수증 품목 — ${esc(e.name)} (${esc(e.date)})</h3>
    ${hst>0?`<table><tr><th>#</th><th>품목</th><th>수량</th><th>단가</th><th>금액</th><th>HST 과세</th><th>HST</th><th>합계</th></tr>
    ${items.map(i=>`<tr><td>${i.line_no}</td><td>${esc(i.description)}</td><td>${fN(i.qty)}</td><td>${fC(i.unit_price)}</td><td>${fC(i.amount)}</td><td style="text-align:center">${i.taxable?'✓':'-'}</td><td>${i.hst?fC(i.hst):'—'}</td><td class="text-bold">${fC(i.amount+i.hst)}</td></tr>`).join('')}
    <tr style="font-weight:bold;background:var(--bg-light,#f5f5f5)"><td></td><td>합계</td><td></td><td></td><td>${fC(sum)}</td><td></td><td>${fC(hst)}</td><td>${fC(sum+hst)}</td></tr></table>`
    :`<table><tr><th>#</th><th>품목</th><th>수량</th><th>단가</th><th>금액</th></tr>
    ${items.map(i=>`<tr><td>${i.line_no}</td><td>${esc(i.description)}</td><td>${fN(i.qty)}</td><td>${fC(i.unit_price)}</td><td>${fC(i.amount)}</td></tr>`).join('')}
    <tr style="font-weight:bold;background:var(--bg-light,#f5f5f5)"><td></td><td>합계</td><td></td><td></td><td>${fC(sum)}</td></tr></table>
    <div style="font-size:.85em;color:var(--text-muted);margin-top:6px">세금은 영수증의 HST 총액(${fC(e.tax_hst||0)})으로 지출에 저장되어 있습니다.</div>`}
    ${Math.abs(sum-e.amount)>0.005?`<div class="info-box warn" style="font-size:.85em;margin-top:8px">품목 합계(${fC(sum)})와 지출 금액(${fC(e.amount)})이 다릅니다. 영수증의 할인이나 빠진 줄 때문일 수 있습니다.</div>`:''}
    <div style="text-align:right;margin-top:14px"><button class="btn gray" onclick="closeM()">닫기</button></div>`,'modal-lg');
};

window.openReceipt=async(rel)=>{const r=await api.openReceipt(rel);if(!r.ok)alert(r.error);};

// ---- Expense 입력/수정 (품목 라인 포함) ----
// 품목은 '무엇을 샀는지' 기록용이고, 세금은 HST 금액(영수증의 HST 총액)만 씁니다.
let _expItems=[];
let _expReceipts=[];
async function openExpenseModal(id){
  const e=id?(await apiQuery("SELECT * FROM expenses WHERE id=?",[id])).data[0]:null;
  if(id&&!e){alert('지출 기록을 찾지 못했습니다. (다른 곳에서 지웠을 수 있습니다)');return;}
  const ci=e?{}:((await apiQuery("SELECT tax_hst FROM company_info WHERE id=1")).data[0]||{});
  _expItems=id?(await apiQuery("SELECT description,qty,unit_price,amount,taxable,hst FROM expense_items WHERE expense_id=? ORDER BY line_no,id",[id])).data.map(i=>({...i})):[];
  _expReceipts=e&&e.receipt_path?e.receipt_path.split('|').filter(p=>p).map(p=>({path:p,filename:p.split(/[\\/]/).pop()})):[];
  const amt=e?e.amount:0,hstR=e?(e.tax_hst_rate||0):(ci.tax_hst||0),hst=e?(e.tax_hst||0):0;
  openM(`<h3>${id?'지출 수정':'지출 추가'}</h3><input type="hidden" id="editVer" value="${e?(e.row_version??''):''}">
    <div class="fg-row"><div class="fg" style="flex:2"><label>지출 이름 *</label><input id="expN" value="${esc(e?e.name:'')}" onchange="expNameChanged()"></div>
      <div class="fg" style="flex:2"><label>항목 (T2125)</label><select id="expCat">${catOptions(e?e.category||'':'')}</select></div></div>
    <div class="fg-row">
      <div class="fg"><label>금액 ($, 세금 제외) *</label><input type="number" id="expA" value="${amt}" step="0.01" oninput="expRateChanged()"></div>
      <div class="fg"><label>날짜 *</label><input type="date" id="expD" value="${esc(e?e.date:today())}"></div>
    </div>
    <div class="fg-row">
      <div class="fg"><label>HST (%)</label><input type="number" id="expHST" value="${hstR}" step="0.01" min="0" oninput="expRateChanged()"></div>
      <div class="fg"><label>HST ($)</label><input type="number" id="expHSTAmt" value="${id?Number(hst).toFixed(2):(Math.round(amt*hstR)/100).toFixed(2)}" step="0.01" min="0" oninput="calcExpTotal()"></div>
    </div>
    <div id="expTotalArea"></div>
    <details class="fg" id="expItemsBox" ${_expItems.length?'open':''}><summary style="cursor:pointer;font-weight:bold;font-size:.9em">품목 <span id="expItemsN"></span> <span style="font-weight:normal;color:var(--text-muted)">(선택 · 기록용, 세금 계산에는 쓰지 않음)</span></summary><div id="expItems" style="margin-top:6px"></div></details>
    <div class="fg"><label>메모</label><input id="expNote" value="${esc(e?e.note:'')}"></div>
    <div class="fg"><label>영수증 사진 (${_expReceipts.length}장)</label>
      <div style="display:flex;gap:8px;align-items:center">
        <input id="expReceipt" readonly value="${esc(_expReceipts.map(f=>f.filename).join(', '))}" placeholder="선택한 파일이 없습니다" style="flex:1">
        ${_expReceipts.length?`<button class="btn gray" onclick="openExpReceipts()" title="영수증 사진 열기">보기</button>`:''}
        <button class="btn" onclick="uploadExpReceipt()">사진 올리기</button>
      </div>
    </div>
    <input type="hidden" id="expReceiptPath" value="${esc(e?(e.receipt_path||''):'')}">
    <div style="text-align:right;margin-top:16px"><button class="btn gray" onclick="closeM()" style="margin-right:8px">취소</button><button class="btn" onclick="saveExpense(${id||0})">저장</button></div>`,'modal-lg');
  renderExpItems();calcExpTotal();
}
window.addExpense=()=>openExpenseModal(0);
window.editExpense=id=>openExpenseModal(id);
window.openExpReceipts=async()=>{for(const f of _expReceipts){const r=await api.openReceipt(f.path);if(!r.ok){alert(r.error);break;}}};

window.uploadExpReceipt=async()=>{
  const expName=$('#expN')?.value?.trim()||'receipt';
  const expDate=$('#expD')?.value||today();
  const r=await api.uploadReceipt(expName,expDate);
  if(!r.ok&&r.error){showInlineErr(esc(r.error));return;}
  if(r.ok&&r.files.length>0){
    for(const f of r.files) _expReceipts.push(f);
    $('#expReceipt').value=_expReceipts.map(f=>f.filename).join(', ');
    $('#expReceiptPath').value=_expReceipts.map(f=>f.path).join('|');
  }
};

// HST %나 금액을 바꾸면 HST 금액을 세전 금액 × 세율로 다시 계산합니다. HST 금액은 직접 고칠 수도 있습니다.
window.expRateChanged=()=>{
  const amt=parseFloat($('#expA')?.value)||0,r=parseFloat($('#expHST')?.value)||0;
  $('#expHSTAmt').value=(Math.round(amt*r)/100).toFixed(2);calcExpTotal();
};
window.calcExpTotal=()=>{
  const amt=parseFloat($('#expA')?.value)||0,hst=parseFloat($('#expHSTAmt')?.value)||0;
  const el=$('#expTotalArea');
  if(el)el.innerHTML=`<div class="sale-items-total" style="margin-bottom:8px">금액 ${fC(amt)}${hst>0?` + HST ${fC(hst)}`:''} = <strong>합계 ${fC(r2(amt+hst))}</strong></div>`;
  expItemsSum();
};

function renderExpItems(){
  const box=$('#expItems');if(!box)return;
  const n=$('#expItemsN');if(n)n.textContent=_expItems.length?`${_expItems.length}줄`:'';
  box.innerHTML=`<div style="overflow-x:auto"><table style="font-size:.85em;table-layout:fixed;width:100%"><tr><th style="width:28px">#</th><th>품목</th><th style="width:70px">수량</th><th style="width:90px">단가</th><th style="width:95px">금액</th><th style="width:40px"></th></tr>
    ${_expItems.length?'':'<tr><td colspan="6" style="text-align:center;color:var(--text-muted)">품목이 없습니다. 필요하면 줄을 추가하세요.</td></tr>'}
    ${_expItems.map((it,k)=>`<tr>
      <td>${k+1}</td>
      <td><input value="${esc(it.description)}" oninput="expItemSet(${k},'description',this.value)" style="padding:4px;width:100%;box-sizing:border-box"></td>
      <td><input type="number" step="0.01" value="${it.qty}" oninput="expItemSet(${k},'qty',this.value)" style="padding:4px;width:100%;box-sizing:border-box"></td>
      <td><input type="number" step="0.01" value="${it.unit_price}" oninput="expItemSet(${k},'unit_price',this.value)" style="padding:4px;width:100%;box-sizing:border-box" id="expIU${k}"></td>
      <td><input type="number" step="0.01" value="${it.amount}" oninput="expItemSet(${k},'amount',this.value)" style="padding:4px;width:100%;box-sizing:border-box" id="expIA${k}"></td>
      <td><button class="act-btn del" onclick="expItemDel(${k})" title="줄 삭제">×</button></td>
    </tr>`).join('')}</table></div>
    <div style="display:flex;justify-content:space-between;align-items:center;margin-top:6px;font-size:.85em">
      <span id="expItemsSum"></span>
      <button class="act-btn" onclick="expItemAdd()">+ 줄 추가</button>
    </div>`;
  expItemsSum();
}
// 수량이나 단가를 바꾸면 금액을, 금액을 바꾸면 단가를 다시 계산합니다. (표를 다시 그리지 않아 입력 중 커서가 유지됩니다)
window.expItemSet=(k,f,v)=>{
  const it=_expItems[k];if(!it)return;
  if(f==='description'){it.description=v;return;}
  it[f]=r2(v);
  if(f==='qty'||f==='unit_price'){it.amount=r2((Number(it.qty)||0)*(Number(it.unit_price)||0));const a=$('#expIA'+k);if(a)a.value=it.amount;}
  else if(f==='amount'&&it.qty){it.unit_price=r2(it.amount/it.qty);const u=$('#expIU'+k);if(u)u.value=it.unit_price;}
  expItemsSum();
};
window.expItemAdd=()=>{_expItems.push({description:'',qty:1,unit_price:0,amount:0,taxable:0,hst:0});const b=$('#expItemsBox');if(b)b.open=true;renderExpItems();const i=document.querySelectorAll('#expItems input[oninput*="description"]');if(i.length)i[i.length-1].focus();};
window.expItemDel=k=>{_expItems.splice(k,1);renderExpItems();};
function expItemsSum(){
  const el=$('#expItemsSum');if(!el)return;
  if(!_expItems.length){el.innerHTML='';return;}
  const sum=r2(_expItems.reduce((s,i)=>s+(Number(i.amount)||0),0)),amt=parseFloat($('#expA')?.value)||0,diff=r2(sum-amt);
  el.innerHTML=`라인 합계 <strong>${fC(sum)}</strong>${Math.abs(diff)>0.005?` · 금액과 <span class="text-red">${fC(diff)}</span> 차이 (할인이나 빠진 줄) <button class="act-btn" onclick="expUseLineSum()">금액을 라인 합계로 바꾸기</button>`:' · <span class="text-green">금액과 같음</span>'}`;
}
window.expUseLineSum=()=>{$('#expA').value=r2(_expItems.reduce((s,i)=>s+(Number(i.amount)||0),0)).toFixed(2);expRateChanged();};

// 지출 이름을 바꾸면, 항목이 비어 있을 때 비슷한 가게나 이름으로 마지막에 고른 항목을 채웁니다.
window.expNameChanged=async()=>{
  const sel=$('#expCat');if(!sel||sel.value)return;
  const c=(await loadSuggester())({name:$('#expN')?.value,merchant:merchantOf($('#expNote')?.value)}).category;if(c&&!sel.value)sel.value=c;
};
window.saveExpense=async(id)=>{
  if(!validate([{id:'expN',label:'지출 이름',type:'required'},{id:'expA',label:'금액',type:'number',min:0},{id:'expD',label:'날짜',type:'date'}]))return;
  const r=await api.saveExpense({id,name:$('#expN').value,category:$('#expCat')?.value||'',amount:$('#expA').value,date:$('#expD').value,note:$('#expNote').value,receiptPath:$('#expReceiptPath').value||'',
    gstRate:0,pstRate:0,hstRate:$('#expHST').value,hst:$('#expHSTAmt').value,items:_expItems,version:id?($('#editVer')?.value||null):null});
  if(!r.ok){showInlineErr(esc(r.error||'저장하지 못했습니다'));return;}
  closeM();refreshExp(1);
};

window.delExpense=async(id)=>{if(!confirm('이 지출 기록을 지울까요?\n붙어 있던 영수증 사진은 30일 동안 보관한 뒤 자동으로 정리됩니다.\n(지운 뒤에도 백업 · 연결 → 변경 기록에서 되돌릴 수 있습니다)'))return;await apiRun("DELETE FROM expenses WHERE id=?",[id]);refreshExp(1);};

// ============================================================
// 거래처 리포트: 거래처별 매출과 제일 많이 시킨 음식
// ============================================================
async function loadCustReport(){destroyCharts();$('#hd').innerText='거래처 리포트';$('#hdAct').innerHTML='';
  const cs=(await apiQuery("SELECT id,name FROM customers ORDER BY name")).data;
  $('#ct').innerHTML=`<div class="filter-bar">
    <div class="fg" style="flex:1"><label>거래처</label><select id="crC" onchange="refreshCR()"><option value="">전체 거래처</option>${cs.map(c=>`<option value="${c.id}" ${_f.cr.cid==c.id?'selected':''}>${esc(c.name)}</option>`).join('')}</select></div>
    <div class="fg"><label>시작일</label><input type="date" id="crF" value="${_f.cr.from}" onchange="refreshCR()"></div>
    <div class="fg"><label>종료일</label><input type="date" id="crT" value="${_f.cr.to}" onchange="refreshCR()"></div>
  </div><div id="crBody"><div class="loading">불러오는 중...</div></div>`;refreshCR();}
window.openCustReport=id=>{_f.cr.cid=id;nav('custReport');};

window.refreshCR=async()=>{if(!$('#crBody'))return;destroyCharts();
  _f.cr.cid=$('#crC').value;_f.cr.from=$('#crF').value;_f.cr.to=$('#crT').value;
  const {cid,from,to}=_f.cr;
  let df=ACT_PO_A,p=[];
  if(cid){df+=' AND po.customer_id=?';p.push(cid);}
  if(from){df+=' AND po.order_date>=?';p.push(from);}
  if(to){df+=' AND po.order_date<=?';p.push(to);}
  const sum=(await apiQuery(`SELECT COALESCE(SUM(po.total-po.tax_hst),0) as r,COALESCE(SUM(po.tax_hst),0) as h,COALESCE(SUM(po.total-po.paid_amount),0) as due,COUNT(*) as c,MAX(po.order_date) as last FROM purchase_orders po WHERE ${df}`,p)).data[0];
  const mo=(await apiQuery(`SELECT SUBSTR(po.order_date,1,7) as m,SUM(po.total-po.tax_hst) as s FROM purchase_orders po WHERE ${df} GROUP BY SUBSTR(po.order_date,1,7) ORDER BY m DESC LIMIT 12`,p)).data.reverse();
  // 거래처별 음식 (많이 시킨 순서)
  const foods=(await apiQuery(`SELECT po.customer_id as cid,pi.product_name as name,SUM(pi.qty) as q,SUM(pi.total) as a,COUNT(DISTINCT po.id) as n FROM purchase_orders po JOIN po_items pi ON pi.po_id=po.id WHERE ${df} GROUP BY po.customer_id,pi.product_name ORDER BY q DESC,a DESC`,p)).data;
  const kpi=(l,v,s,c)=>`<div class="kpi"><span class="kl">${l}</span><span class="kv ${c||''}">${v}</span><span class="ks">${s}</span></div>`;
  let body='';
  if(cid){
    const c=(await apiQuery("SELECT * FROM customers WHERE id=?",[cid])).data[0]||{};
    const top=foods[0];const max=Math.max(1,...foods.map(f=>f.q));
    body=`<div class="kpis">${kpi('제일 많이 시킨 음식',top?esc(top.name):'-',top?`${esc(fQ(top.q))}, 주문 ${fN(top.n)}번`:'주문이 없습니다','accent sm')}${kpi('매출 (HST 제외)',fC(sum.r),'받은 HST '+fC(sum.h))}${kpi('주문',fN(sum.c)+'번',sum.last?'마지막 주문 '+esc(sum.last):'')}${kpi('받을 돈',fC(sum.due>0?sum.due:0),'이 기간 주문에서',sum.due>0.004?'owed':'')}</div>
      <section class="panel" style="margin-bottom:16px"><h3>${esc(c.name||'')}</h3><div>${esc(c.phone||'전화 없음')} · ${esc(c.address||'주소 없음')}</div>${c.note?`<div class="note-box" style="margin-top:10px"><b>노트</b> ${esc(c.note)}</div>`:''}</section>
      <div class="g11"><section class="panel"><h3>시킨 음식</h3>${foods.length?`<table class="plain"><tr><th>음식</th><th class="r">수량</th><th class="r">주문 횟수</th><th class="r">매출</th></tr>${foods.map(f=>`<tr><td class="text-bold">${esc(f.name)}<div class="mini-bar"><i style="width:${Math.round(f.q/max*100)}%"></i></div></td><td class="r">${esc(fQ(f.q))}</td><td class="r">${fN(f.n)}</td><td class="r">${fC(f.a)}</td></tr>`).join('')}</table>`:'<p class="empty">주문이 없습니다.</p>'}</section>
      <section class="panel"><h3>월별 매출</h3><div style="height:240px"><canvas id="chCL"></canvas></div></section></div>`;
  }else{
    const rows=(await apiQuery(`SELECT c.id,c.name,SUM(po.total-po.tax_hst) as r,SUM(po.tax_hst) as h,SUM(po.total-po.paid_amount) as due,COUNT(po.id) as cnt FROM purchase_orders po JOIN customers c ON po.customer_id=c.id WHERE ${df} GROUP BY c.id,c.name ORDER BY r DESC`,p)).data;
    const best={};for(const f of foods)if(!best[f.cid])best[f.cid]=f;
    body=`<div class="kpis">${kpi('매출 (HST 제외)',fC(sum.r),'받은 HST '+fC(sum.h))}${kpi('거래처',fN(rows.length)+'곳','이 기간에 주문한 곳')}${kpi('주문',fN(sum.c)+'건','')}${kpi('받을 돈',fC(rows.reduce((t,x)=>t+Math.max(x.due,0),0)),'이 기간 주문에서')}</div>
      <section class="panel" style="margin-bottom:16px"><h3>월별 매출</h3><div style="height:200px"><canvas id="chCL"></canvas></div></section>
      <table class="list"><tr><th>거래처</th><th>제일 많이 시킨 음식</th><th class="r">주문</th><th class="r">매출 (HST 제외)</th><th class="r">HST</th><th class="r">받을 돈</th></tr>
      ${rows.length?rows.map(r=>`<tr onclick="openCustReport(${r.id})"><td class="text-bold">${esc(r.name)}</td><td>${best[r.id]?`${esc(best[r.id].name)} <span class="muted">${esc(fQ(best[r.id].q))}</span>`:'-'}</td><td class="r">${fN(r.cnt)}</td><td class="r text-bold">${fC(r.r)}</td><td class="r">${fC(r.h)}</td><td class="r">${r.due>0.004?`<b class="text-red">${fC(r.due)}</b>`:'-'}</td></tr>`).join(''):'<tr><td colspan="6" class="empty">자료가 없습니다.</td></tr>'}</table>`;
  }
  if(!$('#crBody'))return;
  $('#crBody').innerHTML=body;
  if(mo.length)makeChart('chCL',{type:'bar',data:{labels:mo.map(m=>m.m),datasets:[{label:'매출',data:mo.map(m=>m.s),backgroundColor:'#2F4FD8',maxBarThickness:56}]},options:{maintainAspectRatio:false,plugins:{legend:{display:false}},scales:{x:{grid:{display:false}},y:{beginAtZero:true}}}});
};

// ============================================================
// 세금 자료: 매출, 지출, HST를 모으기만 합니다. 공제나 납부액 계산은 하지 않고 회계사에게 맡깁니다.
// ============================================================
async function loadTaxReport(){destroyCharts();$('#hd').innerText='세금 자료';
  $('#hdAct').innerHTML=`<button class="btn" onclick="exportTaxXlsx()">회계사용 엑셀 만들기</button>`;
  const yr=new Date().getFullYear();
  const years=[];for(let y=yr;y>=yr-3;y--)years.push(y);
  $('#ct').innerHTML=`<div class="info-box">회계사에게 줄 자료입니다. 매출과 지출은 HST를 뺀 금액이고, HST는 따로 모았습니다. 공제와 납부액은 계산하지 않습니다.</div>
    <div class="filter-bar">
      <div class="fg"><label>연도</label><select id="taxYr" onchange="refreshTaxReport()">${years.map(y=>`<option value="${esc(y)}">${esc(y)}</option>`).join('')}</select></div>
    </div>
    <div id="taxBody"><div class="loading">불러오는 중...</div></div>`;
  refreshTaxReport();
}

let _taxData=null;
window.refreshTaxReport=async()=>{
  destroyCharts();showLoading('#taxBody');
  const yr=$('#taxYr').value,A=[yr+'-01-01',yr+'-12-31'];
  const byM=(await apiQuery("SELECT COALESCE(payment_method,'') as k,COALESCE(SUM(total-tax_hst),0) as sub,COALESCE(SUM(tax_hst),0) as hst,COUNT(*) as cnt FROM purchase_orders WHERE "+ACT_PO+" AND order_date>=? AND order_date<=? GROUP BY COALESCE(payment_method,'')",A)).data;
  const cats=(await apiQuery("SELECT COALESCE(category,'') as cat,COALESCE(SUM(amount),0) as sub,COALESCE(SUM(COALESCE(tax_hst,0)),0) as hst,COUNT(*) as cnt FROM expenses WHERE date>=? AND date<=? GROUP BY COALESCE(category,'')",A)).data;
  const moR=(await apiQuery("SELECT SUBSTR(order_date,6,2) as m,COALESCE(SUM(total-tax_hst),0) as sub,COALESCE(SUM(tax_hst),0) as hst,COUNT(*) as cnt FROM purchase_orders WHERE "+ACT_PO+" AND order_date>=? AND order_date<=? GROUP BY SUBSTR(order_date,6,2)",A)).data;
  const moE=(await apiQuery("SELECT SUBSTR(date,6,2) as m,COALESCE(SUM(amount),0) as sub,COALESCE(SUM(COALESCE(tax_hst,0)),0) as hst,COUNT(*) as cnt FROM expenses WHERE date>=? AND date<=? GROUP BY SUBSTR(date,6,2)",A)).data;
  // 엑셀에 넣을 지출 목록 (회계사가 항목을 확인할 수 있도록)
  const expList=(await apiQuery("SELECT date,name,COALESCE(category,'') as cat,amount,COALESCE(tax_hst,0) as hst,note FROM expenses WHERE date>=? AND date<=? ORDER BY date,id",A)).data;
  // T2125 줄 번호 순서, 미분류는 맨 아래
  cats.sort((a,b)=>(a.cat?0:1)-(b.cat?0:1)||String(a.cat).localeCompare(String(b.cat)));
  const uncat=cats.find(c=>!c.cat);
  const add=l=>l.reduce((t,x)=>({sub:t.sub+x.sub,hst:t.hst+x.hst,cnt:t.cnt+x.cnt}),{sub:0,hst:0,cnt:0});
  const rev=add(byM),exp=add(cats),net=rev.sub-exp.sub;
  const EN=['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
  const monthly=EN.map((month,i)=>{const k=String(i+1).padStart(2,'0'),z={sub:0,hst:0,cnt:0};const r=moR.find(x=>x.m===k)||z,e=moE.find(x=>x.m===k)||z;
    return {month,orders:r.cnt,rev:r.sub,revHST:r.hst,exp:e.sub,expHST:e.hst,expCnt:e.cnt,net:r.sub-e.sub};});
  _taxData={year:yr,rev,exp,net,
    methods:byM.map(m=>({name:{CASH:'Cash','E-transfer':'E-transfer',Cheque:'Cheque'}[m.k]||m.k||'Other',sub:m.sub,hst:m.hst,cnt:m.cnt})),
    monthly,expCats:cats.map(c=>({cat:catEn(c.cat),sub:c.sub,hst:c.hst,cnt:c.cnt})),
    expList:expList.map(e=>({date:e.date,name:e.name,cat:catEn(e.cat),sub:e.amount,hst:e.hst,total:e.amount+e.hst,note:e.note||''}))};
  const kpi=(l,v,s,c)=>`<div class="kpi"><span class="kl">${l}</span><span class="kv ${c||''}">${v}</span><span class="ks">${s}</span></div>`;
  const tr=(l,x)=>`<tr><td class="text-bold">${l}</td><td class="r">${fC(x.sub)}</td><td class="r">${fC(x.hst)}</td><td class="r">${fC(x.sub+x.hst)}</td><td class="r">${fN(x.cnt)}</td></tr>`;
  if(!$('#taxBody'))return;
  $('#taxBody').innerHTML=`
    <div class="kpis">${kpi('매출 (HST 제외)',fC(rev.sub),`주문 ${fN(rev.cnt)}건`)}${kpi('지출 (HST 제외)',fC(exp.sub),`지출 ${fN(exp.cnt)}건`)}${kpi('남은 돈 (매출 − 지출)',fC(net),'HST를 넣지 않은 금액','accent')}</div>
    <section class="panel" style="margin-bottom:16px"><h3>HST</h3><div class="kvrow"><span>손님에게 받은 HST</span><b>${fC(rev.hst)}</b></div><div class="kvrow"><span>물건 살 때 낸 HST</span><b>${fC(exp.hst)}</b></div><div class="hint">납부할 금액과 공제 계산은 회계사에게 맡기세요. 여기서는 기록한 금액만 모읍니다.</div></section>
    <section class="panel" style="margin-bottom:16px"><h3>항목별 지출 (T2125)</h3>
      ${uncat?`<div class="info-box warn">항목을 고르지 않은 지출이 ${fN(uncat.cnt)}건 (${fC(uncat.sub)}) 있습니다. 지출 화면에서 항목 필터를 '미분류만'으로 놓고 항목을 정해 주세요.</div>`:''}
      <table class="plain"><tr><th>항목 (앞의 숫자는 양식의 줄 번호)</th><th class="r">금액</th><th class="r">HST</th><th class="r">합계</th><th class="r">건수</th></tr>
      ${cats.map(c=>tr(c.cat?esc(catL(c.cat)):'<span class="badge badge-orange">미분류</span>',c)).join('')||'<tr><td colspan="5" class="empty">지출 기록이 없습니다.</td></tr>'}${cats.length?tr('합계',exp):''}</table></section>
    <section class="panel" style="margin-bottom:16px"><h3>결제 방법별 매출 <small>주문에 적은 결제 방법 기준</small></h3>
      <table class="plain"><tr><th>방법</th><th class="r">매출</th><th class="r">HST</th><th class="r">합계</th><th class="r">주문</th></tr>
      ${byM.map(m=>tr(esc(methodL(m.k)||'기타'),m)).join('')||'<tr><td colspan="5" class="empty">주문이 없습니다.</td></tr>'}${byM.length?tr('합계',rev):''}</table></section>
    <section class="panel"><h3>월별 (${esc(yr)}년)</h3><div style="overflow-x:auto"><table class="plain">
      <tr><th>월</th><th class="r">주문</th><th class="r">매출</th><th class="r">받은 HST</th><th class="r">지출</th><th class="r">낸 HST</th><th class="r">남은 돈</th></tr>
      ${monthly.map((m,i)=>`<tr><td class="text-bold">${i+1}월</td><td class="r">${fN(m.orders)}</td><td class="r">${fC(m.rev)}</td><td class="r">${fC(m.revHST)}</td><td class="r">${fC(m.exp)}</td><td class="r">${fC(m.expHST)}</td><td class="r text-bold ${m.net<0?'text-red':''}">${fC(m.net)}</td></tr>`).join('')}
      <tr><td class="text-bold">합계</td><td class="r">${fN(rev.cnt)}</td><td class="r text-bold">${fC(rev.sub)}</td><td class="r text-bold">${fC(rev.hst)}</td><td class="r text-bold">${fC(exp.sub)}</td><td class="r text-bold">${fC(exp.hst)}</td><td class="r text-bold">${fC(net)}</td></tr></table></div></section>
    <div id="taxExportMsg" class="hint" style="margin-top:12px">엑셀 파일은 회계사가 읽기 쉽도록 영어로 만들어집니다. 지출 목록도 함께 들어갑니다.</div>`;
};

window.exportTaxXlsx=async()=>{
  if(!_taxData){alert('먼저 보고서를 불러오세요.');return;}
  const r=await api.exportTaxXlsx(_taxData);
  const el=$('#taxExportMsg');
  if(r.ok&&el) el.innerHTML=`<div class="info-box success">엑셀 파일을 저장했습니다.</div>`;
  else if(r.error&&el) el.innerHTML=`<div class="info-box err">내보내지 못했습니다: ${esc(r.error)}</div>`;
};

// ============================================================
// DELIVERY ROUTE OPTIMIZER
// ============================================================
let _geocodeCache={}; // address → {lat,lng} cache to avoid repeat API calls

window.openDeliveryOptimizer=async()=>{
  const ci=(await apiQuery("SELECT store_address,store_lat,store_lng,gmap_api_key FROM company_info WHERE id=1")).data[0]||{};
  if(!ci.gmap_api_key||!ci.store_lat){alert('회사 정보 화면에서 Google 지도 API 키와 출발지 주소를 먼저 설정하세요.');return;}

  // Get ALL non-cancelled POs that have a customer with address OR have delivery coords
  const today=new Date().toLocaleDateString('en-CA');
  const orders=(await apiQuery(`SELECT po.id,po.order_date,po.delivery_date,po.delivery_address,po.total,po.order_status,po.payment_status,po.payment_method,po.note,po.delivered,
      po.customer_id as cid, c.name as cn,c.note as cnote,c.address as cust_addr,c.lat as cust_lat,c.lng as cust_lng
    FROM purchase_orders po LEFT JOIN customers c ON po.customer_id=c.id
    WHERE (po.order_status NOT IN ('canceled','cancelled','rejected') OR po.order_status IS NULL OR po.order_status='')
    AND po.payment_status!='Cancelled'
    ORDER BY po.delivery_date ASC, po.order_date DESC`)).data;

  // Resolve addresses
  for(const o of orders){
    if(!o.delivery_address && o.cust_addr) o.delivery_address=o.cust_addr;
    o._lat=o.cust_lat||0;
    o._lng=o.cust_lng||0;
  }

  openM(`<h3 style="margin-bottom:12px">배달 경로 최적화</h3>
    <div class="info-box">출발지: <strong>${esc(ci.store_address)}</strong></div>
    <div style="margin:12px 0">
      <div class="fg-row">
        <div class="fg"><label>시작일</label><input type="date" id="delFrom" value="${today}"></div>
        <div class="fg"><label>종료일</label><input type="date" id="delTo" value="${today}"></div>
        <div class="fg"><label>배달원 수</label><input type="number" id="delDrivers" value="1" min="1" max="10" style="width:80px"></div>
        <div class="fg" style="align-self:flex-end"><button class="btn" onclick="filterDeliveryOrders()">조회</button></div>
      </div>
      <div style="margin-top:8px;font-size:.85em;color:var(--text-muted)">배달을 마친 주문은 자동으로 빠집니다. 배달할 주문만 체크하세요.</div>
    </div>
    <div id="delOrderList"></div>
    <div id="delResult"></div>
  `, 'modal-lg');

  window._delOrders=orders;
  window._delStore={lat:ci.store_lat,lng:ci.store_lng,address:ci.store_address};
  filterDeliveryOrders();
};

window.filterDeliveryOrders=()=>{
  const from=$('#delFrom')?.value||'';
  const to=$('#delTo')?.value||'';
  const orders=window._delOrders||[];
  let filtered=orders.filter(o=>{
    // Exclude delivered
    if(o.delivered) return false;
    // Date range filter on delivery_date (or order_date if no delivery_date)
    const dt=o.delivery_date||o.order_date||'';
    if(from && dt<from) return false;
    if(to && dt>to) return false;
    return true;
  });

  // Only show orders that have an address
  filtered=filtered.filter(o=>o.delivery_address);

  if(filtered.length===0){
    $('#delOrderList').innerHTML=`<div class="info-box warn">해당 기간에 배달 가능한 주문이 없습니다. (배송 완료 제외)</div>`;
    $('#delResult').innerHTML='';
    window._delFiltered=[];
    return;
  }
  window._delFiltered=filtered;

  let tbl=`<table style="font-size:.9em"><tr><th><input type="checkbox" id="delCheckAll" onchange="toggleDelAll()"></th><th>주문 #</th><th>날짜</th><th>거래처</th><th>주소</th><th>위치</th><th>합계</th><th>접수</th><th>결제 방법</th><th>입금 상태</th></tr>`;
  for(const o of filtered){
    const addr=o.delivery_address||'';
    const hasCoords=o._lat&&o._lat!==0;
    const os=o.order_status||'';
    const osBadge=os==='pending'?'badge-orange':os==='accepted'?'badge-green':'';
    const ps=o.payment_status||'Unpaid';
    const psBadge=ps==='Paid'?'badge-green':ps==='Partial'?'badge-orange':'badge-red';
    const pm=o.payment_method||'CASH';
    tbl+=`<tr>
      <td><input type="checkbox" class="del-chk" value="${o.id}" data-addr="${esc(addr)}" data-lat="${o._lat}" data-lng="${o._lng}" data-cid="${o.cid||0}"></td>
      <td>#${o.id}</td>
      <td>${esc(o.delivery_date||o.order_date||'')}</td>
      <td>${esc(o.cn||'')}${o.cnote?`<div class="note-tag">${esc(o.cnote)}</div>`:''}</td>
      <td style="max-width:160px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="${esc(addr)}">${esc(addr||'-')}</td>
      <td>${hasCoords?'확인됨':'<span class="text-orange">확인 전</span>'}</td>
      <td class="text-green">${fC(o.total)}</td>
      <td>${os?`<span class="badge ${osBadge}">${esc(OS_LABEL[os]||os)}</span>`:'-'}</td>
      <td><span class="badge ${pm==='CASH'?'badge-green':'badge-blue'}">${esc(methodL(pm))}</span></td>
      <td><span class="badge ${psBadge}">${esc(payL(ps))}</span></td>
    </tr>`;
  }
  tbl+=`</table>`;

  const coordCnt=filtered.filter(o=>o._lat&&o._lat!==0).length;
  const needGeo=filtered.length-coordCnt;

  $('#delOrderList').innerHTML=`${tbl}
    <div style="margin-top:12px;display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px">
      <span style="font-size:.85em;color:var(--text-muted)">
        모두 ${filtered.length}건, 위치 확인됨 ${coordCnt}건, 확인 전 ${needGeo}건
      </span>
      <button class="btn" onclick="runDeliveryOptimize()" style="padding:10px 24px">최적 경로 계산</button>
    </div>`;
  $('#delResult').innerHTML='';
};

window.toggleDelAll=()=>{const c=$('#delCheckAll').checked;$$('.del-chk').forEach(cb=>cb.checked=c);};

window.runDeliveryOptimize=async()=>{
  const checkboxes=Array.from($$('.del-chk')).filter(cb=>cb.checked);
  if(checkboxes.length===0){alert('배달할 주문을 선택하세요.');return;}

  const drivers=parseInt($('#delDrivers')?.value)||1;
  const store=window._delStore;
  const allOrders=window._delFiltered||[];

  if(checkboxes.length<drivers){alert(`배달원 수(${drivers})가 주문 수(${checkboxes.length})보다 많습니다.`);return;}

  $('#delResult').innerHTML='<div class="info-box">좌표를 확인하고 경로를 계산 중입니다...</div>';

  try {
    // Build order list with coordinates — geocode if needed
    const selected=[];
    let geocoded=0, geoFailed=0;

    for(const cb of checkboxes){
      const id=parseInt(cb.value);
      const o=allOrders.find(x=>x.id===id);
      if(!o)continue;

      let lat=parseFloat(cb.dataset.lat)||0;
      let lng=parseFloat(cb.dataset.lng)||0;
      const addr=cb.dataset.addr||'';
      const custId=parseInt(cb.dataset.cid)||0;

      // Need geocoding?
      if((!lat||lat===0)&&addr){
        // Check memory cache first
        if(_geocodeCache[addr]){
          lat=_geocodeCache[addr].lat;
          lng=_geocodeCache[addr].lng;
        } else {
          const geo=await api.gmapGeocode(addr);
          if(geo.ok){
            lat=geo.lat;lng=geo.lng;
            _geocodeCache[addr]={lat,lng};
            // Save to customer for future reuse
            if(custId) await apiRun("UPDATE customers SET lat=?,lng=? WHERE id=?",[lat,lng,custId]);
            geocoded++;
          } else {
            geoFailed++;
          }
        }
      }

      if(lat&&lat!==0){
        selected.push({...o, delivery_lat:lat, delivery_lng:lng, delivery_address:addr});
      }
    }

    if(selected.length===0){
      $('#delResult').innerHTML='<div class="info-box err">유효한 주소를 가진 주문이 없습니다. 고객 주소를 확인하세요.</div>';
      return;
    }

    let statusMsg='';
    if(geocoded>0) statusMsg+=`${geocoded}건 주소 → 좌표 변환 완료. `;
    if(geoFailed>0) statusMsg+=`${geoFailed}건 주소 변환 실패 (제외됨). `;

    // K-means clustering
    const clusters=kMeansCluster(selected,drivers);

    let resultHtml='';
    let grandDist=0, grandTime=0;
    const colors=['#2140C4','#D9480F','#1B7F5A','#7A3FB5','#B07800','#0E7C93','#A8325A','#4A556F','#5B7B1E','#121A2E'];

    for(let d=0;d<clusters.length;d++){
      const cluster=clusters[d];
      if(cluster.length===0)continue;
      const color=colors[d%colors.length];
      const origin=`${store.lat},${store.lng}`;
      const destination=origin;

      let routeResult;
      if(cluster.length===1){
        // Single stop: store → delivery → store (round trip)
        routeResult=await api.gmapDirections(origin,destination,[`${cluster[0].delivery_lat},${cluster[0].delivery_lng}`]);
      } else {
        const waypoints=cluster.map(o=>`${o.delivery_lat},${o.delivery_lng}`);
        routeResult=await api.gmapDirections(origin,destination,waypoints);
      }

      resultHtml+=`<div class="card" style="margin-top:12px;border-left:4px solid ${color}">
        <h4 style="color:${color}">배달원 ${d+1} — ${cluster.length}건</h4>`;

      if(routeResult.ok){
        grandDist+=routeResult.totalDistance;
        grandTime+=routeResult.totalDuration;

        let orderedCluster=cluster;
        if(routeResult.waypointOrder&&routeResult.waypointOrder.length>0){
          orderedCluster=routeResult.waypointOrder.map(i=>cluster[i]);
        }

        resultHtml+=`<div style="margin:8px 0;font-size:.9em;color:var(--text-muted)">총 거리: <strong>${esc(routeResult.totalDistanceText)}</strong> | 예상 시간: <strong>${esc(routeResult.totalDurationText)}</strong></div>`;
        resultHtml+=`<table style="font-size:.85em"><tr><th>#</th><th>주문</th><th>거래처</th><th>주소</th><th>거리</th><th>시간</th></tr>`;

        const legs=routeResult.legs||[];
        for(let i=0;i<orderedCluster.length;i++){
          const o=orderedCluster[i];
          const leg=legs[i]||{};
          resultHtml+=`<tr>
            <td><span style="background:${color};color:#fff;padding:2px 8px;border-radius:10px;font-weight:bold">${i+1}</span></td>
            <td>#${o.id}</td>
            <td>${esc(o.cn||'')}${o.cnote?`<div class="note-tag">${esc(o.cnote)}</div>`:''}</td>
            <td style="max-width:180px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="${esc(o.delivery_address||'')}">${esc(o.delivery_address||'')}</td>
            <td>${esc(leg.distance||'-')}</td>
            <td>${esc(leg.duration||'-')}</td>
          </tr>`;
        }
        if(legs.length>orderedCluster.length){
          const retLeg=legs[legs.length-1];
          resultHtml+=`<tr style="color:var(--text-muted);font-style:italic"><td>↩</td><td></td><td colspan="2">→ 가게 복귀</td><td>${esc(retLeg.distance||'-')}</td><td>${esc(retLeg.duration||'-')}</td></tr>`;
        }
        resultHtml+=`</table>`;

        // Generate Google Maps share link
        const storeAddr=encodeURIComponent(store.address);
        const stops=orderedCluster.map(o=>encodeURIComponent(o.delivery_address||`${o.delivery_lat},${o.delivery_lng}`)).join('/');
        const mapsLink=`https://www.google.com/maps/dir/${storeAddr}/${stops}/${storeAddr}`;
        resultHtml+=`<div style="display:flex;gap:8px;align-items:center;padding:8px 12px;background:var(--soft);border:1px solid var(--border);border-radius:6px;margin-top:8px;font-size:.82em">
          <input value="${esc(mapsLink)}" readonly style="flex:1;border:none;background:transparent;font-size:.85em;color:var(--text)" onclick="this.select()">
          <button class="btn" style="padding:4px 10px;font-size:.8em" data-link="${esc(mapsLink)}" onclick="navigator.clipboard.writeText(this.dataset.link);this.textContent='✓ 복사했습니다';setTimeout(()=>this.textContent='복사',1500)">복사</button>
        </div>`;
      } else {
        resultHtml+=`<div class="info-box err">경로를 계산하지 못했습니다: ${esc(routeResult.error)}</div>`;
        for(let i=0;i<cluster.length;i++){
          resultHtml+=`<div style="font-size:.85em;padding:4px 0">${i+1}. #${cluster[i].id} ${esc(cluster[i].cn||'')} — ${esc(cluster[i].delivery_address||'')}</div>`;
        }
      }
      resultHtml+=`</div>`;
    }

    resultHtml=`<div class="info-box success" style="margin-top:16px">
      <strong>총 ${clusters.length}명 배달원 | ${selected.length}건 배달</strong><br>
      총 이동거리: <strong>${(grandDist/1000).toFixed(1)} km</strong> | 총 예상시간: <strong>${Math.ceil(grandTime/60)}분</strong>
      ${statusMsg?`<br><span style="font-size:.85em">${statusMsg}</span>`:''}
    </div>`+resultHtml;

    $('#delResult').innerHTML=resultHtml;
  } catch(err){
    $('#delResult').innerHTML=`<div class="info-box err">오류: ${esc(err.message)}</div>`;
  }
};

// K-Means clustering for delivery optimization
function kMeansCluster(orders,k){
  if(k<=1) return [orders];
  if(orders.length<=k) return orders.map(o=>[o]);

  // Initialize centroids using k-means++ strategy
  const centroids=[];
  centroids.push({lat:orders[0].delivery_lat,lng:orders[0].delivery_lng});
  for(let c=1;c<k;c++){
    let maxDist=-1,bestIdx=0;
    for(let i=0;i<orders.length;i++){
      let minD=Infinity;
      for(const cent of centroids){
        const d=haversine(orders[i].delivery_lat,orders[i].delivery_lng,cent.lat,cent.lng);
        if(d<minD) minD=d;
      }
      if(minD>maxDist){maxDist=minD;bestIdx=i;}
    }
    centroids.push({lat:orders[bestIdx].delivery_lat,lng:orders[bestIdx].delivery_lng});
  }

  // Iterate
  let assignments=new Array(orders.length).fill(0);
  for(let iter=0;iter<20;iter++){
    // Assign
    let changed=false;
    for(let i=0;i<orders.length;i++){
      let minD=Infinity,best=0;
      for(let c=0;c<k;c++){
        const d=haversine(orders[i].delivery_lat,orders[i].delivery_lng,centroids[c].lat,centroids[c].lng);
        if(d<minD){minD=d;best=c;}
      }
      if(assignments[i]!==best){assignments[i]=best;changed=true;}
    }
    if(!changed)break;
    // Update centroids
    for(let c=0;c<k;c++){
      const members=orders.filter((_,i)=>assignments[i]===c);
      if(members.length>0){
        centroids[c].lat=members.reduce((s,o)=>s+o.delivery_lat,0)/members.length;
        centroids[c].lng=members.reduce((s,o)=>s+o.delivery_lng,0)/members.length;
      }
    }
  }

  const clusters=[];
  for(let c=0;c<k;c++) clusters.push(orders.filter((_,i)=>assignments[i]===c));
  return clusters.filter(c=>c.length>0);
}

// Haversine distance in km
function haversine(lat1,lng1,lat2,lng2){
  const R=6371;
  const dLat=(lat2-lat1)*Math.PI/180;
  const dLng=(lng2-lng1)*Math.PI/180;
  const a=Math.sin(dLat/2)**2+Math.cos(lat1*Math.PI/180)*Math.cos(lat2*Math.PI/180)*Math.sin(dLng/2)**2;
  return R*2*Math.atan2(Math.sqrt(a),Math.sqrt(1-a));
}

// ============================================================
// 백업 · 연결 (Supabase + 로컬 자동 백업)
// ============================================================
const fTime=iso=>{if(!iso)return '-';const d=new Date(iso);return `${ymd(d)} ${String(d.getHours()).padStart(2,'0')}:${String(d.getMinutes()).padStart(2,'0')}`;};
async function loadBackup(){destroyCharts();$('#hd').innerText='백업 · 연결';
  const info=await api.getDBInfo();
  const st=info.ok?info:await api.appState();
  const c=info.ok?info.counts:null;
  const online=st.mode==='online';
  $('#ct').innerHTML=`
    <div class="card" style="max-width:700px;margin-bottom:20px"><h3>Supabase 연결</h3>
      <div class="db-info-grid">
        <div class="db-info-item"><div class="label">상태</div><div class="value">${online?'<span class="badge badge-green">온라인</span>':'<span class="badge badge-orange">오프라인 (보기 전용)</span>'}</div></div>
        <div class="db-info-item"><div class="label">로그인 계정</div><div class="value" style="font-size:.85em">${esc(st.user?.email||'-')}</div></div>
        <div class="db-info-item"><div class="label">프로젝트</div><div class="value" style="font-size:.85em">${esc(st.projectRef||'-')}</div></div>
        ${c?`<div class="db-info-item"><div class="label">제품 / 거래처</div><div class="value">${fN(c.catalog)} / ${fN(c.customers)}</div></div>
        <div class="db-info-item"><div class="label">주문</div><div class="value">${fN(c.orders)}</div></div>
        <div class="db-info-item"><div class="label">지출</div><div class="value">${fN(c.expenses)}</div></div>`:''}
      </div>
      <div class="btn-group" style="gap:10px;margin-top:12px">
        ${online?'':'<button class="btn" onclick="doReconnect()">다시 연결</button>'}
        <button class="btn gray" onclick="doLogout()">로그아웃</button>
        <button class="btn gray" onclick="showSetup(true)">연결 설정 바꾸기</button>
        <button class="btn gray" onclick="exportConn()" title="직원 컴퓨터에서 연결 설정을 한 번에 불러올 수 있는 파일을 만듭니다">직원 컴퓨터용 연결 파일 만들기</button>
      </div><div id="connMsg"></div>
    </div>
    <div class="card" style="max-width:700px;margin-bottom:20px"><h3>DB 서버 인증서 확인</h3>
      ${st.tls&&st.tls.verified?`<div class="info-box success" style="font-size:.85em">켜짐: DB에 접속할 때마다 서버가 진짜 Supabase인지 인증서로 확인합니다.${st.tls.validTo?`<br>인증서: ${esc(st.tls.subject||'')} · 유효 기간 ${esc(String(st.tls.validTo).slice(0,10))}까지`:''}${st.tls.error?`<br>${esc(st.tls.error)}`:''}</div>`
        :`<div class="info-box warn" style="font-size:.85em">꺼짐: 접속은 암호화되지만, 서버가 진짜 Supabase인지는 확인하지 않습니다. 공용 Wi-Fi 등에서 중간 가로채기를 막으려면 인증서를 등록하세요.<br>
          Supabase 대시보드 → <strong>Project Settings → Database → SSL Configuration → Download certificate</strong>로 받은 파일(<code>prod-ca-....crt</code>)을 고르면 됩니다.</div>`}
      <div class="btn-group" style="gap:10px;margin-top:8px">
        <button class="btn" onclick="chooseCaCert()" ${online?'':'disabled'}>${st.tls&&st.tls.verified?'인증서 바꾸기':'인증서 파일 등록'}</button>
        ${st.tls&&st.tls.verified?'<button class="btn gray" onclick="clearCaCert()">인증서 확인 끄기</button>':''}
      </div><div id="caMsg"></div>
    </div>
    <div class="card" style="max-width:700px;margin-bottom:20px"><h3>Supabase 사용량 <span style="font-weight:normal;font-size:.75em;color:var(--text-muted)">(무료 플랜 한도 기준)</span></h3>
      <div id="usageBox">${online?'<div style="color:var(--text-muted)">불러오는 중...</div>':'<div style="color:var(--text-muted)">온라인일 때 확인할 수 있습니다.</div>'}</div>
      ${online?'<div style="text-align:right;margin-top:8px"><button class="btn gray" onclick="loadUsage()">새로 고침</button></div>':''}
      ${online?`<h4 style="margin:16px 0 6px">쓰지 않는 영수증 사진 정리</h4>
      <div class="info-box" style="font-size:.85em">지운 지출에 붙어 있던 사진처럼, 어디에도 연결되지 않은 사진을 Supabase에서 지웁니다. 로그인할 때 하루에 한 번 자동으로 정리합니다.<br>
        실수로 지운 것을 되살릴 수 있도록 <strong>최근 30일 안에 올렸거나 지운 사진은 남겨 둡니다.</strong> 컴퓨터의 백업 폴더에 받아 둔 사진은 지우지 않습니다.</div>
      <div id="orphanBox" style="font-size:.9em;color:var(--text-muted)">확인하는 중...</div>`:''}
    </div>
    <div class="card" style="max-width:700px;margin-bottom:20px"><h3>로컬 자동 백업</h3>
      <div class="info-box" style="font-size:.85em">데이터는 Supabase에 저장되고, 만약을 대비해 아래 폴더에도 자동으로 사본을 저장합니다. (로그인할 때, 30분마다, 앱을 닫을 때)<br>
        인터넷이 끊기면 이 사본을 <strong>보기 전용</strong>으로 열 수 있습니다. 날짜별 사본은 14일치를 보관하고, 영수증 사진도 함께 저장합니다.</div>
      <div class="db-info-grid">
        <div class="db-info-item" style="grid-column:1/-1"><div class="label">백업 폴더</div><div class="value" style="font-size:.85em;word-break:break-all">${esc(st.backupDir||'')}</div></div>
        <div class="db-info-item"><div class="label">마지막 백업</div><div class="value" id="bkLast">${fTime(st.lastBackup)}</div></div>
      </div>
      <div class="btn-group" style="gap:10px;margin-top:12px">
        <button class="btn" onclick="doBackup()" ${online?'':'disabled'}>지금 백업</button>
        <button class="btn" onclick="chooseBackupDir()">백업 폴더 바꾸기</button>
        <button class="btn gray" onclick="api.backupOpenDir()">백업 폴더 열기</button>
      </div><div id="bkMsg"></div>
    </div>
    <div class="card" style="max-width:700px"><h3>기존 데이터 가져오기</h3>
      <div class="info-box" style="font-size:.85em">이전 버전에서 쓰던 DB 파일(<strong>inventory.sqlite</strong>)이나 로컬 백업 파일(<strong>gyeongyang-backup.sqlite</strong>)의 데이터를 Supabase로 올립니다. 영수증 사진도 함께 올립니다.<br>
        Supabase에 데이터가 <strong>하나도 없을 때만</strong> 할 수 있습니다. (덮어쓰기 방지) 확인 대기 중인 영수증은 옮기지 않습니다.</div>
      <button class="btn" onclick="doImportOld()" ${online&&c&&!(c.catalog||c.customers||c.orders||c.expenses)?'':'disabled'}>파일 선택해서 가져오기</button>
      <div id="impMsg"></div>
    </div>
    <div class="card" style="max-width:900px;margin-top:20px"><h3>변경 기록 <span style="font-weight:normal;font-size:.75em;color:var(--text-muted)">(누가, 언제, 무엇을 바꿨는지)</span></h3>
      <div class="info-box" style="font-size:.85em">실수로 지운 거래처, 제품, 주문, 입금, 지출은 '삭제' 줄의 <strong>[되돌리기]</strong>로 다시 살릴 수 있습니다. 주문은 품목과 입금 기록, 지출은 품목과 영수증 사진, 제품은 재고 기록까지 함께 돌아옵니다.<br>
        다시는 남기고 싶지 않은 항목은 <strong>[완전 삭제]</strong>를 누르세요. 기록에 남은 내용과 영수증 사진까지 지워져서 더는 되돌릴 수 없습니다. (누가 언제 완전 삭제했는지만 남습니다)</div>
      <div style="display:flex;gap:8px;align-items:center;margin-bottom:8px;flex-wrap:wrap">
        <select id="auT" onchange="loadAudit()"><option value="">전체</option>${Object.entries(AUDIT_TABLES).map(([k,v])=>`<option value="${k}">${v}</option>`).join('')}</select>
        <select id="auA" onchange="loadAudit()"><option value="">모든 작업</option><option value="INSERT">추가</option><option value="UPDATE">수정</option><option value="DELETE">삭제 (되돌리기)</option><option value="PURGE">완전 삭제</option></select>
        <input id="auQ" placeholder="사용자 이메일" style="max-width:220px" onkeydown="if(event.key==='Enter')loadAudit()">
        <button class="btn gray" onclick="loadAudit()">보기</button>
      </div>
      <div id="auditBox"><div style="color:var(--text-muted)">불러오는 중...</div></div>
    </div>`;
  if(online){loadUsage();loadOrphans();}
  loadAudit();
}
const AUDIT_TABLES={expenses:'지출',expense_items:'지출 품목',purchase_orders:'주문',po_items:'주문 품목',payment_log:'입금',customers:'거래처',catalog:'제품',stock_moves:'재고',company_info:'회사 정보'};
const AUDIT_ACT={INSERT:['추가','badge-green'],UPDATE:['수정','badge-orange'],DELETE:['삭제','badge-red'],PURGE:['완전 삭제','badge-dark']};
// 되돌리기 버튼을 보여 줄 항목 (품목 줄은 주문이나 지출을 되돌릴 때 함께 돌아옵니다)
const AUDIT_RESTORABLE=new Set(['customers','catalog','purchase_orders','expenses','payment_log','stock_moves']);
// 기록 한 줄의 요약: 어떤 항목인지 + 수정이면 바뀐 칸
// (글자만 돌려주고, 화면에 넣을 때 esc()로 감쌉니다)
function auditLabel(t,d){
  if(!d)return '';
  const j=(...a)=>a.filter(x=>x!==''&&x!=null).join(' · ');
  if(t==='expenses')return j(d.name,fC(d.amount||0),d.date);
  if(t==='purchase_orders')return j('주문 #'+d.id,d.order_date,fC(d.total||0));
  if(t==='po_items')return j('주문 #'+d.po_id,d.product_name,'×'+d.qty);
  if(t==='expense_items')return j('지출 #'+d.expense_id,d.description,fC(d.amount||0));
  if(t==='payment_log')return j('주문 #'+d.po_id+' 입금 '+fC(d.amount||0),d.date);
  if(t==='customers')return j(d.name,d.phone);
  if(t==='catalog')return j(d.name,fC(d.price||0));
  if(t==='stock_moves')return j('제품 #'+d.catalog_id,(d.qty>0?'+':'')+d.qty,STOCK_KIND[d.kind]||d.kind);
  if(t==='company_info')return d.name||'회사 정보';
  return '#'+d.id;
}
const AUDIT_HIDE=new Set(['created_at','gmap_api_key']);
function auditDiff(o,n){
  if(!o||!n)return '';
  const keys=Object.keys(n).filter(k=>!AUDIT_HIDE.has(k)&&JSON.stringify(o[k])!==JSON.stringify(n[k]));
  const sec=Object.keys(n).filter(k=>k==='gmap_api_key'&&o[k]!==n[k]).length?' · Google Maps 키 변경':'';
  return keys.slice(0,6).map(k=>`${esc(k)}: ${esc(String(o[k]??''))} → ${esc(String(n[k]??''))}`).join('<br>')+(keys.length>6?`<br>외 ${keys.length-6}칸`:'')+sec;
}
window.loadAudit=async()=>{
  const box=$('#auditBox');if(!box)return;
  const w=[],p=[];
  const t=$('#auT')?.value,a=$('#auA')?.value,q=$('#auQ')?.value.trim();
  if(t){w.push('table_name=?');p.push(t);}if(a){w.push('action=?');p.push(a);}if(q){w.push('LOWER(actor) LIKE LOWER(?)');p.push(`%${q}%`);}
  const r=await apiQuery(`SELECT id,at,actor,action,table_name,row_id,old_data,new_data FROM audit_log ${w.length?'WHERE '+w.join(' AND '):''} ORDER BY id DESC LIMIT 100`,p);
  if(!r.ok){box.innerHTML=`<div class="info-box warn" style="font-size:.85em">${/audit_log/.test(r.error||'')?'변경 기록 테이블이 없습니다. Supabase SQL Editor에서 최신 setup.sql을 한 번 더 실행하세요.':esc(r.error)}</div>`;return;}
  if(!r.data.length){box.innerHTML='<div style="color:var(--text-muted)">기록이 없습니다.</div>';return;}
  const js=v=>{if(!v)return null;if(typeof v==='string'){try{return JSON.parse(v);}catch(_){return null;}}return v;};
  const online=window._appMode==='online';
  box.innerHTML=`<div style="overflow-x:auto"><table style="font-size:.85em"><tr><th style="width:130px">시각</th><th>사용자</th><th>작업</th><th>항목</th><th>내용</th><th></th></tr>
    ${r.data.map(x=>{const o=js(x.old_data),n=js(x.new_data),[an,ac]=AUDIT_ACT[x.action]||[x.action,''];
      const gone=!o&&!n;
      const btns=online&&x.action==='DELETE'&&o&&AUDIT_RESTORABLE.has(x.table_name)
        ?`<button class="act-btn" onclick="auditRestore(${x.id})">되돌리기</button><button class="act-btn del" onclick="auditPurge(${x.id})">완전 삭제</button>`:'';
      return `<tr><td>${esc(fTime(x.at))}</td><td>${esc(x.actor)}</td><td><span class="badge ${ac}">${esc(an)}</span></td><td>${esc(AUDIT_TABLES[x.table_name]||x.table_name)}</td>
        <td>${gone?`<span style="color:var(--text-muted)">#${esc(x.row_id)} (내용을 완전히 지웠습니다)</span>`:esc(auditLabel(x.table_name,n||o))}${x.action==='UPDATE'?`<div style="color:var(--text-muted);font-size:.9em;margin-top:2px">${auditDiff(o,n)}</div>`:''}</td>
        <td style="white-space:nowrap">${btns}</td></tr>`;}).join('')}
  </table></div><div style="font-size:.78em;color:var(--text-muted);margin-top:4px">최근 100건까지 보여 줍니다.</div>`;
};
window.auditRestore=async(id)=>{
  if(!confirm('지운 항목을 되돌릴까요?\n주문은 품목과 입금 기록, 지출은 품목까지 함께 돌아옵니다.\n(지운 지 30일이 지난 지출은 영수증 사진이 이미 정리되었을 수 있습니다. 그때는 백업 폴더의 사진을 다시 올려 주세요)'))return;
  const r=await api.auditRestore(id);
  if(!r.ok){alert('되돌리지 못했습니다.\n'+(r.error||''));return;}
  const what=AUDIT_TABLES[r.table]||r.table;
  alert(`${what} #${r.id}을(를) 되돌렸습니다.${r.children?` (함께 돌아온 줄 ${r.children}개)`:''}`);
  loadAudit();
};
window.auditPurge=async(id)=>{
  if(!confirm('이 항목을 완전히 지울까요?\n변경 기록에 남은 내용과 영수증 사진까지 지워져서 다시는 되돌릴 수 없습니다.'))return;
  if(!confirm('정말 완전히 지울까요? 이 작업은 취소할 수 없습니다.\n(이미 만들어 둔 로컬 백업 파일에는 최대 14일 동안 남아 있습니다)'))return;
  const r=await api.auditPurge(id);
  if(!r.ok){alert('완전 삭제하지 못했습니다.\n'+(r.error||''));return;}
  alert('완전히 지웠습니다.'+(r.photos?` 영수증 사진 ${r.photos}장도 지웠습니다.`:'')+(r.photoError?`\n(사진 삭제 중 문제: ${r.photoError})`:''));
  loadAudit();
};
const fBytes=b=>b>=1024*1024*1024?(b/1024/1024/1024).toFixed(2)+' GB':b>=1024*1024?(b/1024/1024).toFixed(1)+' MB':Math.round(b/1024)+' KB';
function usageBar(label,used,limit,extra){
  const pct=Math.min(100,used/limit*100),col=pct>=90?'#B93A08':pct>=75?'#D9480F':'#1B7F5A';
  return `<div style="margin:10px 0"><div style="display:flex;justify-content:space-between;font-size:.9em"><span><strong>${label}</strong></span><span>${fBytes(used)} / ${fBytes(limit)} (${pct.toFixed(1)}%)</span></div>
    <div style="height:12px;background:#E3E7F0;border-radius:6px;overflow:hidden;margin-top:4px"><div style="height:100%;width:${Math.max(pct,0.5)}%;background:${col}"></div></div>
    ${extra?`<div style="font-size:.8em;color:var(--text-muted);margin-top:3px">${extra}</div>`:''}</div>`;
}
window.loadOrphans=async()=>{
  const b=$('#orphanBox');if(!b)return;
  const r=await api.receiptOrphans();
  if(!r.ok){b.innerHTML=`<div class="info-box warn" style="font-size:.85em">${esc(r.error)}</div>`;return;}
  b.innerHTML=r.count?`정리할 수 있는 사진: <strong>${fN(r.count)}장</strong> (${fBytes(r.bytes)}) <button class="btn gray" style="margin-left:8px" onclick="cleanupOrphans()">지금 정리하기</button>`:'정리할 사진이 없습니다.';
};
window.cleanupOrphans=async()=>{
  if(!confirm('연결되지 않은 영수증 사진을 Supabase에서 지울까요?\n(지운 지 30일이 지난 것만 지우며, 백업 폴더의 사본은 남습니다)'))return;
  const b=$('#orphanBox');if(b)b.innerHTML='정리하는 중...';
  const r=await api.receiptCleanup();
  if(!r.ok){if(b)b.innerHTML=`<div class="info-box err" style="font-size:.85em">${esc(r.error)}</div>`;return;}
  if(b)b.innerHTML=`사진 ${fN(r.removed)}장 (${fBytes(r.bytes)})을 정리했습니다.`;
  loadUsage();
};
window.loadUsage=async()=>{
  const box=$('#usageBox');if(!box)return;
  const u=await api.cloudUsage();
  if(!u.ok){box.innerHTML=`<div class="info-box warn" style="font-size:.85em">${esc(u.error)}</div>`;return;}
  const avg=u.receiptCount?u.receiptBytes/u.receiptCount:0;
  const left=avg?Math.max(0,Math.floor((u.storageLimit-u.storageBytes)/avg)):0;
  box.innerHTML=usageBar('데이터베이스',u.dbBytes,u.dbLimit,'거래처, 제품, 주문, 지출 등 모든 기록')+
    usageBar('영수증 사진',u.storageBytes,u.storageLimit,`사진 ${fN(u.receiptCount)}장${avg?` · 평균 ${fBytes(avg)}/장 · 지금 크기로 약 ${fN(left)}장 더 저장 가능`:''}`)+
    `<div style="font-size:.78em;color:var(--text-muted)">${esc(fTime(u.at))} 기준, 앱이 DB에서 직접 계산한 값입니다. Supabase 대시보드의 Usage 화면은 몇 시간 단위로 갱신되어 조금 다를 수 있습니다.</div>`+
    (u.storageBytes/u.storageLimit>=0.8||u.dbBytes/u.dbLimit>=0.8?'<div class="info-box warn" style="font-size:.85em;margin-top:8px">무료 한도의 80%를 넘었습니다. 유료 플랜(월 $25)으로 바꾸거나 오래된 사진 정리를 준비하세요. (영수증은 6년 보관 의무가 있으니 지우기 전에 로컬 백업을 확인하세요)</div>':'');
};
window.chooseCaCert=async()=>{
  const m=$('#caMsg');if(m)m.innerHTML='<div class="info-box" style="margin-top:8px">인증서로 접속을 확인하는 중...</div>';
  const r=await api.cloudCaChoose();
  if(r.ok){alert('인증서를 등록했습니다. 이제 DB에 접속할 때마다 서버 인증서를 확인합니다.\n직원 컴퓨터는 연결 파일을 다시 만들어 불러오거나, 같은 인증서 파일을 등록하세요.');loadBackup();}
  else if(m)m.innerHTML=r.error?`<div class="info-box err" style="margin-top:8px">${esc(r.error)}</div>`:'';
};
window.clearCaCert=async()=>{
  if(!confirm('인증서 확인을 끌까요? 접속은 계속 암호화되지만 서버가 진짜인지는 확인하지 않습니다.'))return;
  const r=await api.cloudCaClear();if(r.ok)loadBackup();else alert(r.error);
};
window.doBackup=async()=>{
  const m=$('#bkMsg');if(m)m.innerHTML='<div class="info-box" style="margin-top:8px">백업하는 중... (처음에는 영수증 사진을 내려받느라 시간이 걸릴 수 있습니다)</div>';
  const r=await api.backupNow();
  if(!m)return;
  if(r.ok){m.innerHTML=`<div class="info-box success" style="margin-top:8px">백업했습니다: ${esc(r.file)}${r.photos?` · 영수증 사진 ${r.photos}장 저장`:''}${r.photoErrors?` · 사진 ${r.photoErrors}장은 내려받지 못했습니다`:''}</div>`;const l=$('#bkLast');if(l)l.textContent=fTime(r.at);}
  else m.innerHTML=`<div class="info-box err" style="margin-top:8px">${esc(r.error||'실패')}</div>`;
};
window.chooseBackupDir=async()=>{const r=await api.backupChooseDir();if(r.ok)loadBackup();else if(r.error)alert(r.error);};
window.exportConn=async()=>{
  if(!confirm('연결 파일에는 앱 DB 비밀번호가 들어 있습니다.\n직원 컴퓨터에서 불러온 뒤에는 파일을 지워 주세요. 계속할까요?'))return;
  const r=await api.cloudExportConfig();
  if(r.ok)$('#connMsg').innerHTML=`<div class="info-box success" style="margin-top:8px">저장했습니다: ${esc(r.path)}<br>직원 컴퓨터의 첫 화면에서 [연결 파일 불러오기]로 선택하세요. 직원은 자기 이메일과 비밀번호로 로그인합니다.</div>`;
  else if(r.error)$('#connMsg').innerHTML=`<div class="info-box err" style="margin-top:8px">${esc(r.error)}</div>`;
};
window.doImportOld=async()=>{
  if(!confirm('선택한 파일의 데이터를 Supabase로 올립니다. 계속할까요?'))return;
  const m=$('#impMsg');m.innerHTML='<div class="info-box" style="margin-top:8px">가져오는 중... 영수증 사진이 많으면 몇 분 걸릴 수 있습니다.</div>';
  const r=await api.importOldDb();
  if(r.ok){
    const t=r.tables||{};
    m.innerHTML=`<div class="info-box success" style="margin-top:8px">가져왔습니다. 거래처 ${t.customers||0}, 제품 ${t.catalog||0}, 주문 ${t.purchase_orders||0}, 지출 ${t.expenses||0}건 · 영수증 사진 ${r.receipts.uploaded}장${r.receipts.missing?` (찾지 못한 사진 ${r.receipts.missing}장)`:''}</div>`;
    setTimeout(loadBackup,2500);
  }else m.innerHTML=r.error?`<div class="info-box err" style="margin-top:8px">${esc(r.error)}</div>`:'';
};
window.doLogout=async()=>{
  if(!confirm('로그아웃할까요? (로그아웃 전에 로컬 백업을 한 번 합니다)'))return;
  await api.logout();location.reload();
};
window.doReconnect=async()=>{
  const s=await api.reconnect();
  if(s.mode==='online'){location.reload();return;}
  if(s.networkError&&window._appMode==='offline'){alert('아직 인터넷에 연결할 수 없습니다.');return;}
  const b=document.getElementById('offBar');if(b)b.remove();
  window._appMode=null;
  if(s.networkError)showNoNetwork(s.offlineAvailable);
  else showLogin(s.error?`다시 로그인하세요: ${s.error}`:'다시 로그인하세요.');
};
if(window.api?.onBackupStatus){
  window.api.onBackupStatus(p=>{
    if(p.state==='closing')updBar('앱을 닫기 전에 백업하는 중입니다...','#4A556F');
    if(p.state==='done'){const l=$('#bkLast');if(l)l.textContent=fTime(p.at);}
  });
}

// ============================================================
// 시작 화면: 연결 설정 → 로그인 → (인터넷이 없으면) 오프라인 보기
// ============================================================
function gate(html){
  let g=document.getElementById('gate');
  if(!g){g=document.createElement('div');g.id='gate';document.body.appendChild(g);}
  g.innerHTML=`<div class="gate-box"><div class="gate-logo">나만의 경영박사</div>${html}</div>`;
}
function closeGate(){const g=document.getElementById('gate');if(g)g.remove();}
const gateMsg=(html)=>{const m=$('#gateMsg');if(m)m.innerHTML=html;};

window.showSetup=(fromSettings)=>{
  gate(`<h3>Supabase 연결 설정</h3>
    <div class="info-box" style="font-size:.85em">사장님이 처음 한 번 입력합니다. 직원 컴퓨터는 [연결 파일 불러오기]를 쓰면 편합니다. 자세한 방법은 설치 가이드를 참고하세요.</div>
    <div class="fg"><label>Session pooler 주소 <span style="font-weight:normal;color:var(--text-muted)">(Connect → Session pooler)</span></label><input id="suUri" placeholder="postgresql://postgres.xxxx:[YOUR-PASSWORD]@aws-...pooler.supabase.com:5432/postgres"></div>
    <div class="fg"><label>앱 DB 비밀번호 <span style="font-weight:normal;color:var(--text-muted)">(setup.sql에서 정한 app_desktop 비밀번호)</span></label><input id="suPw" type="password" autocomplete="off"></div>
    <div class="fg"><label>Publishable key <span style="font-weight:normal;color:var(--text-muted)">(Project Settings → API Keys)</span></label><input id="suKey" placeholder="sb_publishable_..."></div>
    <div style="display:flex;gap:8px;justify-content:space-between;margin-top:12px">
      <button class="btn gray" onclick="importConn()">연결 파일 불러오기</button>
      <span>${fromSettings?'<button class="btn gray" onclick="closeGate()">취소</button> ':''}<button class="btn" onclick="setupTest()">연결 테스트</button> <button class="btn" onclick="setupSave()">저장</button></span>
    </div><div id="gateMsg"></div>`);
};
const suConf=()=>({poolerUri:$('#suUri').value.trim(),appPassword:$('#suPw').value,publishableKey:$('#suKey').value.trim()});
window.setupTest=async()=>{gateMsg('<div class="info-box" style="margin-top:10px">확인하는 중...</div>');const r=await api.cloudTest(suConf());gateMsg(r.ok?'<div class="info-box success" style="margin-top:10px">연결되었습니다. 저장을 누르세요.</div>':`<div class="info-box err" style="margin-top:10px">${esc(r.error)}</div>`);};
window.setupSave=async()=>{gateMsg('<div class="info-box" style="margin-top:10px">확인하는 중...</div>');const r=await api.cloudSaveConfig(suConf());if(r.ok)showLogin();else gateMsg(`<div class="info-box err" style="margin-top:10px">${esc(r.error)}</div>`);};
window.importConn=async()=>{const r=await api.cloudImportConfig();if(r.ok){alert('연결 설정을 불러왔습니다.\n보안을 위해 연결 파일은 지워 주세요.');showLogin();}else if(r.error)gateMsg(`<div class="info-box err" style="margin-top:10px">${esc(r.error)}</div>`);};

window.showLogin=(msg)=>{
  gate(`<h3>로그인</h3>
    ${msg?`<div class="info-box warn">${esc(msg)}</div>`:''}
    <div class="fg"><label>이메일</label><input id="liEmail" type="email" autocomplete="username"></div>
    <div class="fg"><label>비밀번호</label><input id="liPw" type="password" autocomplete="current-password" onkeydown="if(event.key==='Enter')doLogin()"></div>
    <div style="display:flex;gap:8px;justify-content:space-between;margin-top:12px">
      <button class="btn gray" onclick="showSetup()">연결 설정 바꾸기</button>
      <button class="btn" onclick="doLogin()" style="padding:10px 30px">로그인</button>
    </div><div id="gateMsg"></div>`);
  setTimeout(()=>$('#liEmail')?.focus(),50);
};
window.doLogin=async()=>{
  gateMsg('<div class="info-box" style="margin-top:10px">로그인하는 중...</div>');
  const r=await api.login($('#liEmail').value,$('#liPw').value);
  if(r.ok){closeGate();enterApp(r);return;}
  if(r.networkError){showNoNetwork(r.offlineAvailable);return;}
  gateMsg(`<div class="info-box err" style="margin-top:10px">${esc(r.error)}${r.certError?'<br><button class="btn gray" style="margin-top:6px" onclick="gateCaOff()">인증서 확인 끄고 다시 시도</button>':''}</div>`);
};
function showNoNetwork(offlineAvailable){
  gate(`<h3>인터넷에 연결할 수 없습니다</h3>
    <div class="info-box warn">Supabase에 접속하지 못했습니다. 인터넷 연결을 확인하세요.${offlineAvailable?'<br>그동안 이 컴퓨터의 마지막 백업을 <strong>보기 전용</strong>으로 열 수 있습니다. (입력과 수정은 할 수 없습니다)':''}</div>
    <div style="display:flex;gap:8px;justify-content:flex-end;margin-top:12px">
      ${offlineAvailable?'<button class="btn" onclick="openOffline()">오프라인으로 보기</button>':''}
      <button class="btn" onclick="startApp()">다시 시도</button>
    </div><div id="gateMsg"></div>`);
}
window.openOffline=async()=>{const r=await api.goOffline();if(r.ok){closeGate();enterApp(r);}else gateMsg(`<div class="info-box err" style="margin-top:10px">${esc(r.error)}</div>`);};

function enterApp(st){
  window._appMode=st.mode;
  const old=document.getElementById('offBar');if(old)old.remove();
  if(st.mode==='offline'){
    const b=document.createElement('div');b.id='offBar';
    b.innerHTML=`오프라인 보기 전용입니다. 마지막 백업: ${esc(fTime(st.lastBackup))} · 입력과 수정은 인터넷이 연결된 뒤에 할 수 있습니다. <button onclick="doReconnect()">다시 연결</button>`;
    document.body.appendChild(b);
  }
  load('dash');
  if(st.mode==='online')checkDbVersion();
}
// 앱만 새 버전으로 바꾸고 Supabase에서 setup.sql을 다시 실행하지 않았으면 알려 줍니다.
async function checkDbVersion(){
  const r=await window.api.query("SELECT m.id,c.note,c.base_name,p.delivered_at FROM stock_moves m LEFT JOIN customers c ON c.id=0 LEFT JOIN purchase_orders p ON p.id=0 LIMIT 1");
  if(r.ok===false&&/stock_moves|note|base_name|delivered_at|does not exist/.test(r.error||''))updBar('이 버전을 쓰려면 Supabase의 SQL Editor에서 새 setup.sql을 한 번 실행해야 합니다. 그 전에는 재고, 거래처, 주문 화면이 제대로 동작하지 않습니다. '+updBtn('닫기','updClose()'),'#B93A08');
}
window.startApp=async()=>{
  const st=await api.appState();
  if(!st.configured)return showSetup();
  if(st.mode==='online'||st.mode==='offline'){closeGate();return enterApp(st);}
  if(st.networkError)return showNoNetwork(st.offlineAvailable);
  showLogin(st.error?`자동 로그인에 실패했습니다: ${st.error}`:'');
  if(st.certError)gateMsg('<div class="info-box warn" style="margin-top:10px"><button class="btn gray" onclick="gateCaOff()">인증서 확인 끄고 다시 시도</button></div>');
};
window.gateCaOff=async()=>{
  if(!confirm('DB 서버 인증서 확인을 끌까요? (접속은 계속 암호화됩니다)\n나중에 백업 · 연결 화면에서 새 인증서를 등록하세요.'))return;
  await api.cloudCaClear();const s=await api.reconnect();
  if(s.mode==='online'){closeGate();enterApp(s);}else showLogin(s.error||'');
};


// ============================================================
// 실시간 반영: 다른 컴퓨터나 휴대폰에서 바뀐 내용을 지금 화면에 반영합니다.
// 입력 중이거나 창(모달)이 열려 있으면 화면을 바꾸지 않고, 아래에 [새로 고침] 안내만 띄웁니다.
// ============================================================
let _curPage='dash';
const PAGE_TABLES={
  dash:[['purchase_orders','expenses','payment_log','customers','catalog','stock_moves'],()=>refreshDash()],
  cust:[['customers'],()=>renderCusts(_custPg)],
  catalog:[['catalog','stock_moves','purchase_orders'],()=>renderCatalog()],
  po:[['purchase_orders','payment_log','customers'],()=>refreshPO(_poPg)],
  receivable:[['purchase_orders','payment_log','customers'],()=>renderReceivable()],
  expense:[['expenses'],()=>refreshExp(_expPg)],
  custReport:[['purchase_orders','customers','payment_log'],()=>refreshCR()],
  taxReport:[['purchase_orders','expenses'],()=>refreshTaxReport()],
  companyInfo:[['company_info'],null],
  backup:[['expenses','purchase_orders','payment_log','customers','catalog','company_info'],()=>loadAudit()]
};
function busyEditing(){
  if($('#mod')?.style.display==='flex')return true;
  const a=document.activeElement;
  return !!(a&&a.closest&&a.closest('#ct')&&/^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName)&&a.type!=='button');
}
function showChangedBar(refresh){
  let b=document.getElementById('chgBar');
  if(!b){b=document.createElement('div');b.id='chgBar';document.body.appendChild(b);}
  b.innerHTML='다른 컴퓨터나 휴대폰에서 바뀐 내용이 있습니다. <button id="chgBtn">새로 고침</button> <button id="chgX" title="닫기">×</button>';
  $('#chgBtn').onclick=()=>{b.remove();if(refresh)refresh();else load(_curPage);};
  $('#chgX').onclick=()=>b.remove();
}
if(window.api?.onDataChanged){
  window.api.onDataChanged(({tables})=>{
    if(window._appMode!=='online')return;
    if(tables.includes('expense_drafts'))refreshAiBadge();
    const ent=PAGE_TABLES[_curPage];if(!ent)return;
    const [watch,refresh]=ent;
    if(!tables.some(t=>watch.includes(t)))return;
    if(!refresh||busyEditing()){showChangedBar(refresh);return;}
    const b=document.getElementById('chgBar');if(b)b.remove();
    try{refresh();}catch(_){}
  });
}

// 앱을 켜 둔 채 날짜가 바뀌면, '오늘까지'로 되어 있던 조회 기간을 새 날짜로 옮깁니다. (안 그러면 오늘 넣은 주문이 목록에 안 보입니다)
let _day=today();
function rollDay(){const t=today();if(t===_day)return;for(const f of Object.values(_f))if(f.to===_day)f.to=t;_day=t;}
function load(p){rollDay();_curPage=p;$('#hdAct').innerHTML='';const na=$('#noteAlert');if(na)na.remove();const b=document.getElementById('chgBar');if(b)b.remove();const ub=document.getElementById('undoBar');if(ub)ub.remove();switch(p){
  case'dash':return loadDash();
  case'cust':return loadCust();
  case'catalog':return loadCatalog();
  case'po':return loadPO();
  case'receivable':return loadReceivable();
  case'expense':return loadExpense();
  case'custReport':return loadCustReport();
  case'taxReport':return loadTaxReport();
  case'companyInfo':return loadCompanyInfo();
  case'backup':return loadBackup();
}}
startApp();

// 위쪽 메뉴의 버전 표시
if(window.api?.getAppVersion){
  window.api.getAppVersion().then(r=>{
    const el=document.getElementById('appVer');
    if(r.version)window._appVersion=r.version;
    if(el&&r.version){
      el.textContent=`v${r.version}`;
      // 버전 표시를 누르면 업데이트를 확인합니다.
      el.title='클릭하면 업데이트를 확인합니다';el.style.cursor='pointer';
      el.onclick=()=>window.api.updateCheck&&window.api.updateCheck();
    }
  });
}
