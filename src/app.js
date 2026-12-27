// 나만의 경영박사 v6.11
// SQL 작성 규칙: 이 파일의 SQL은 Supabase(PostgreSQL)와 오프라인 사본(SQLite)에서 모두 실행됩니다.
// 그래서 두 DB에서 같은 뜻인 문법만 씁니다. 예) 월: SUBSTR(date,1,7) / 검색: LOWER(col) LIKE LOWER(?) / 새 id: INSERT ... RETURNING id
const $=s=>document.querySelector(s);const $$=s=>document.querySelectorAll(s);
// Windows Electron 문제: 브라우저 기본 confirm/alert 창을 닫은 뒤 입력칸에 글자가 안 들어갑니다.
// 같은 사용법(동기식)을 유지하면서 Electron 대화상자로 바꿔 표시합니다. (electron/main.js의 dlg-confirm / dlg-alert)
if(window.api?.confirmSync){window.confirm=m=>window.api.confirmSync(m);window.alert=m=>{window.api.alertSync(m);};}
// DB 저장(apiRun)이 실패하면 알려 줍니다. (오프라인 보기 전용이거나 인터넷이 끊긴 경우 등)
// DB 조회(apiQuery)가 인터넷 문제로 실패하면 화면 아래에 안내 띠를 표시합니다.
const apiQuery=async(sql,params)=>{const r=await window.api.query(sql,params);if(r&&r.ok===false&&/인터넷|Supabase에 접속/.test(r.error||''))showConnLost();return r;};
function showConnLost(){
  if(document.getElementById('offBar')||window._appMode!=='online')return;
  const b=document.createElement('div');b.id='offBar';
  b.innerHTML='인터넷 연결이 끊겼거나 Supabase에 접속할 수 없습니다. <button onclick="doReconnect()">다시 연결 / 오프라인 보기</button>';
  document.body.appendChild(b);
}
const CONFLICT_MSG='다른 사용자 또는 기기에서 이 항목을 먼저 변경하거나 삭제했습니다. 창을 닫고 다시 열어 변경 내용을 확인한 뒤 저장하세요.';
const apiRun=async(sql,params)=>{const r=await window.api.run(sql,params);if(r&&r.ok===false)alert('저장하지 못했습니다.\n'+(r.error||''));return r;};
// 금액: $1,234.50, 마이너스는 −$38.98 (모두 캐나다 달러)
const fC=n=>{const v=Math.round((Number(n)||0)*100)/100;return (v<0?'−$':'$')+Math.abs(v).toLocaleString('en-CA',{minimumFractionDigits:2,maximumFractionDigits:2});};
const fN=n=>Number(n||0).toLocaleString();
// 결제 상태와 결제 방법도 DB 값은 그대로 두고 화면에만 한국어로 표시합니다.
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
  ['8320','식자재·재료 매입 (매출원가)','Purchases (cost of goods sold)'],
  ['8340','직접 인건비 (매출원가)','Direct wage costs (cost of goods sold)'],
  ['8360','외주비 (매출원가)','Subcontracts (cost of goods sold)'],
  ['8450','포장재 및 기타 원가 (매출원가)','Other costs (cost of goods sold)'],
  ['8521','광고선전비','Advertising'],
  ['8523','식대·접대비','Meals and entertainment'],
  ['8590','대손금 (회수 불능 채권)','Bad debts'],
  ['8690','보험료','Insurance'],
  ['8710','이자 및 은행 수수료','Interest and bank charges'],
  ['8760','사업세·면허료·회비','Business taxes, licences and memberships'],
  ['8810','사무용품비 (문구·우편)','Office expenses'],
  ['8811','업무 소모품비 (청소용품 등)','Office stationery and supplies'],
  ['8860','전문가 수수료 (회계·법률)','Professional fees'],
  ['8871','관리비·행정 수수료','Management and administration fees'],
  ['8910','임차료','Rent'],
  ['8960','수선유지비','Repairs and maintenance'],
  ['9060','급여 및 복리후생비','Salaries, wages and benefits'],
  ['9180','재산세','Property taxes'],
  ['9200','출장비','Travel expenses'],
  ['9220','수도광열비·통신비','Utilities'],
  ['9224','장비 연료비 (차량 제외)','Fuel costs (except motor vehicles)'],
  ['9270','기타 비용','Other expenses'],
  ['9275','운반비·배송비','Delivery, freight and express'],
  ['9281','차량유지비','Motor vehicle expenses'],
  ['9936','장비 구입 (감가상각비 CCA)','Capital cost allowance (equipment)'],
  ['9945','자택 사업장 비용','Business-use-of-home expenses']
];
// ===== EXP_CATS END =====
const catL=c=>{const x=EXP_CATS.find(e=>e[0]===c);return x?`${x[0]} ${x[1]}`:(c?String(c):'미분류');};
const catEn=c=>{const x=EXP_CATS.find(e=>e[0]===c);return x?`${x[0]} ${x[2]}`:(c?String(c):'Uncategorized');};
const catOptions=sel=>`<option value="">비용 항목 선택 (미분류)</option>${EXP_CATS.map(e=>`<option value="${e[0]}"${e[0]===sel?' selected':''}>${e[0]} ${esc(e[1])}</option>`).join('')}`;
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
// rows: 기존 지출 (최신순) [{name, note, category}]
// 돌려주는 함수에 {name, merchant}를 넣으면 비슷한 가게의 가장 최근 지출을 찾아 {name, category}를 돌려줍니다.
// 항목은 가게(가맹점)가 비슷한 지출을 먼저 보고, 없으면 지출명이 비슷한 지출을 봅니다.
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
// 기존 지출로 비슷한 가게를 찾는 함수를 만듭니다. (지출명 · 항목 자동 채우기)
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
          <h4>경영 현황</h4><p>기간별 매출, 지출, 순이익과 미수금을 조회합니다. [생산 계획]은 미배달 주문 수량과 현재고를 비교하여 생산이 필요한 수량을 표시합니다. 매출과 지출은 HST를 제외한 금액이며, 매출 HST와 매입 HST는 별도로 집계합니다.</p>
          <h4>주문</h4><p>[새 주문]으로 주문을 등록합니다. 목록에서 거래처 이름을 누르면 그 거래처로 새 주문을 등록할 수 있고, 주문을 선택하면 오른쪽에 상세 내역이 표시되며, [현금 수금] [이체 수금] [체크 수금]을 누르면 잔액 전액이 입금 처리됩니다. 잘못 처리한 경우 화면 하단의 [취소]를 누르세요. 위아래 화살표 키로도 주문을 선택할 수 있습니다.</p><p>주문을 없애야 할 때는 [주문 취소]를 누르세요. 주문 번호와 내용은 남고 매출, 미수금, 재고에서 제외됩니다. 인보이스를 발행하지 않은 가장 최근 주문은 [삭제]할 수 있으며, 그 번호는 다음 주문에 다시 사용됩니다.</p>
          <h4>배달</h4><p>미배달 주문을 배달 예정일 순으로 표시합니다. 이름, 전화, 주소, 주문 번호로 검색할 수 있습니다. 배달을 마친 뒤 [배달 완료]를 누르세요.</p>
          <h4>환불 · 반품</h4><p>주문 상세 화면에서 [환불 · 반품]을 누르고 반품 수량 또는 환불 금액을 입력합니다. 해당 금액은 환불한 날짜의 매출과 매출 HST에서 차감됩니다. 주문 목록에서는 원래 주문에 취소선과 '환불' 또는 '일부 환불'로 표시되며, 원래 주문이 조회 기간에 없으면 환불만 따로 표시됩니다. 매입한 물품을 반품하고 환불받은 경우에는 지출 등록 화면에서 거래 유형을 '매입 환불'로 선택합니다.</p>
          <h4>미수금</h4><p>거래처별 미수금을 집계합니다. 여러 주문을 선택하여 일괄 입금 처리할 수 있으며, 오래된 주문부터 순서대로 충당됩니다.</p>
          <h4>지출</h4><p>지출을 비용 항목(T2125)별로 기록합니다. [영수증 자동 입력]을 이용하면 영수증 사진에서 상호, 날짜, 금액, HST를 자동으로 인식합니다. 휴대폰 앱에서 촬영한 영수증도 이 화면에서 확인합니다.</p>
          <h4>생산재고</h4><p>판매 제품과 단가를 등록하고 제품별 HST 적용 여부를 설정합니다. 생산한 수량은 [생산 입고]로 등록합니다. 현재고에서 미배달 주문 수량을 뺀 가용 재고와 부족 수량을 표시하며, 배달 완료 처리 시 재고가 자동으로 차감됩니다.</p>
          <h4>거래처</h4><p>이름, 전화, 주소, 특이사항을 등록합니다. 동명의 거래처는 A, B, C를 붙여 구분합니다. 특이사항은 해당 거래처의 주문을 등록할 때 알림으로 표시되므로 알레르기 등 주의할 내용을 입력하세요. 주문 이력이 있는 거래처는 삭제할 수 없으며 숨김 처리할 수 있습니다.</p>
          <h4>거래처 분석</h4><p>거래처별 매출과 최다 주문 품목을 분석합니다.</p>
          <h4>세무 자료</h4><p>매출, 비용 항목별 지출(T2125), 매출 HST와 매입 HST를 집계하여 엑셀로 내보냅니다. 공제액과 납부액은 회계사가 산정합니다.</p>
          <h4>배달 경로 최적화</h4><p>Google 지도를 기반으로 배달 순서를 산출합니다. 회사 정보 화면에서 API 키를 먼저 설정해야 합니다.</p>
          <h4>백업 · 연결</h4><p>데이터는 Supabase(온라인 DB)에 저장되어 여러 컴퓨터에서 동시에 사용할 수 있습니다. 지정한 폴더에 사본을 자동으로 저장하며, 인터넷 연결이 끊기면 사본을 보기 전용으로 열람할 수 있습니다.</p>
          <h4>업데이트</h4><p>새 버전이 배포되면 화면 상단에 알림이 표시됩니다. 직접 확인하려면 도움말 메뉴의 '업데이트 확인'이나 오른쪽 위 버전 표시를 누르세요.</p>
        </div>
        <div style="text-align:right;margin-top:16px"><button class="btn gray" onclick="askClose()">닫기</button></div>`, 'modal-lg');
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

function nav(p){if(_curPage==='companyInfo'&&$('#ct [data-dirty]')&&!confirm('회사 정보에 저장하지 않은 내용이 있습니다. 저장하지 않고 이동하시겠습니까?'))return;$$('.nav').forEach(n=>n.classList.toggle('active',n.dataset.p===p));load(p);}
// 저장하지 않은 입력을 지킵니다. 입력 칸이 있는 창은 바깥을 눌러도 닫히지 않고, [취소]나 Esc로 닫을 때 입력한 내용이 있으면 먼저 물어봅니다.
// _mFree: 날짜 조건처럼 잃어도 되는 입력만 있는 창
let _mDirty=false,_mFree=false;
document.addEventListener('input',e=>{const t=e.target;if(!t.closest)return;if(t.closest('#modBox'))_mDirty=true;else if(_curPage==='companyInfo'&&t.closest('#ct'))t.dataset.dirty='1';},true);
const LOSE_MSG='저장하지 않은 내용이 있습니다. 저장하지 않고 닫으시겠습니까?';
window.askClose=()=>{if(_mDirty&&!_mFree&&!confirm(LOSE_MSG))return false;closeM();return true;};
const cleanCard=id=>{const c=$('#'+id)?.closest('.card');if(c)c.querySelectorAll('[data-dirty]').forEach(x=>delete x.dataset.dirty);};
let _mdt=null;
document.addEventListener('DOMContentLoaded',()=>{const mod=$('#mod');mod.addEventListener('mousedown',e=>{_mdt=e.target;});mod.addEventListener('mouseup',e=>{if(e.target===mod&&_mdt===mod&&!$('#modBox input:not([type=hidden]),#modBox select,#modBox textarea'))closeM();_mdt=null;});});
function closeM(){$('#mod').style.display='none';_mDirty=false;}
function openM(h,cls,free){_mDirty=false;_mFree=!!free;const box=$('#modBox');box.className='modal-box'+(cls?' '+cls:'');box.innerHTML=h;$('#mod').style.display='flex';setTimeout(()=>{const f=$('#modBox input:not([type=hidden]):not([disabled])');if(f)f.focus();},100);}

function showLoading(el){if(typeof el==='string')el=$(el);if(el)el.innerHTML='<div class="loading">불러오는 중...</div>';}
function showInlineErr(msg){const box=$('#modBox');if(!box)return;if($('#mod').style.display!=='flex'){const t=document.createElement('div');t.innerHTML=msg;alert(t.textContent);return;}box.scrollTop=0;let e=box.querySelector('.inline-err');if(!e){e=document.createElement('div');e.className='inline-err';box.prepend(e);}e.innerHTML=`<div class="info-box err" style="margin-bottom:12px">${msg}</div>`;setTimeout(()=>{if(e)e.innerHTML='';},8000);}

// 날짜 칸: 연도가 2000~2100년이 아니거나 덜 입력한 날짜는 저장하지 않습니다. (덜 입력하면 값이 빈 것으로 읽혀 날짜 없이 저장될 수 있습니다)
const dateBad=el=>!!el&&(el.validity?.badInput||(el.value&&!/^(20\d\d|2100)-/.test(el.value)));
const DATE_MSG='날짜를 확인하세요. 연도 4자리, 월, 일을 모두 입력해야 합니다.';
function datesOk(...ids){const bad=(ids.length?ids.map(i=>$('#'+i)):[...$$('#modBox input[type=date]')]).find(dateBad);if(!bad)return true;showInlineErr(DATE_MSG);bad.focus();return false;}
function validate(rules){let ok=true;$$('.error').forEach(e=>e.classList.remove('error'));$$('.error-msg').forEach(e=>e.remove());
  for(const{id,label,type,min,max}of rules){const el=$('#'+id);if(!el)continue;let val=el.value,err='';
    if(type==='required'&&!val.trim())err=`${label}을(를) 입력하세요`;
    if(type==='number'){const n=parseFloat(val);if(isNaN(n))err=`${label}: 숫자를 입력하세요`;else if(min!==undefined&&n<min)err=`${label}: ${min} 이상이어야 합니다`;else if(max!==undefined&&n>max)err=`${label}: ${max} 이하여야 합니다`;}
    if(type==='select'&&!val)err=`${label}을(를) 선택하세요`;
    if(type==='date'&&(!val||dateBad(el)))err=dateBad(el)?DATE_MSG:`${label}을(를) 입력하세요`;
    if(err){el.classList.add('error');const m=document.createElement('div');m.className='error-msg';m.innerText=err;el.parentNode.appendChild(m);ok=false;}}return ok;}

if(window.Chart){Chart.defaults.font.family="'IBM Plex Sans KR','Malgun Gothic',sans-serif";Chart.defaults.font.size=13;Chart.defaults.color='#4A556F';Chart.defaults.borderColor='#E3E7F0';}
let _ch=[];function destroyCharts(){_ch.forEach(c=>c.destroy());_ch=[];}
function makeChart(id,cfg){const c=document.getElementById(id);if(!c)return;const ch=new Chart(c,cfg);_ch.push(ch);return ch;}

// 이미 불러온 목록을 페이지로 나눕니다. 지워서 줄어든 경우에는 마지막 페이지를 표시합니다.
function pageOf(list,pg,size=PG){const cur=Math.min(Math.max(pg||1,1),Math.max(Math.ceil(list.length/size),1));return {cur,rows:list.slice((cur-1)*size,cur*size)};}
function renderPager(total,cur,fn,size=PG){const tp=Math.ceil(total/size);if(tp<=1)return `<div class="pager"><span>${fN(total)}건</span></div>`;
  let h='<div class="pager">';h+=`<button ${cur<=1?'disabled':''} onclick="${fn}(1)">«</button><button ${cur<=1?'disabled':''} onclick="${fn}(${cur-1})">‹</button>`;
  const s=Math.max(1,cur-2),e=Math.min(tp,cur+2);for(let i=s;i<=e;i++)h+=`<button class="${i===cur?'active':''}" onclick="${fn}(${i})">${i}</button>`;
  h+=`<button ${cur>=tp?'disabled':''} onclick="${fn}(${cur+1})">›</button><button ${cur>=tp?'disabled':''} onclick="${fn}(${tp})">»</button>`;
  h+=`<span>${fN(total)}건 중 ${(cur-1)*size+1}-${Math.min(cur*size,total)}</span></div>`;return h;}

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

  // 처음에는 8개를 보여 주고, [더 보기]를 누를 때마다 20개씩 더 보여 줍니다.
  const search = async (show) => {
    const val = inp.value.trim();
    if(val.length < 1) { listEl.innerHTML = ''; hideList(); return; }
    const found = await getData(val, show + 1), items = found.slice(0, show), top = show > 8 ? listEl.scrollTop : 0;
    if(inp.value.trim()!==val) return; // 그 사이에 더 입력했으면 이전 검색 결과는 버립니다.
    if(items.length === 0) { listEl.innerHTML = ''; hideList(); return; }
    listEl.innerHTML = items.map((it,i) => `<div class="ac-item" data-idx="${i}">${esc(it.display)}</div>`).join('') + (found.length > show ? '<div class="ac-more">더 보기</div>' : '');
    showList(); listEl.scrollTop = top;
    const more = listEl.querySelector('.ac-more'); if(more) more.addEventListener('mousedown', e => { e.preventDefault(); search(show + 20); });
    listEl.querySelectorAll('.ac-item').forEach((el,i) => {
      el.addEventListener('mousedown', (e) => {
        e.preventDefault();
        onSelect(items[i]);
        listEl.innerHTML = '';
        hideList();
      });
    });
  };
  inp.addEventListener('input', () => search(8));
  inp.addEventListener('blur', () => { setTimeout(hideList, 200); });
  inp.addEventListener('focus', () => { if(listEl.innerHTML) showList(); });
}

// Keyboard shortcuts
document.addEventListener('keydown',e=>{if($('#mod').style.display==='flex'&&e.key==='Escape'&&!e.isComposing&&!$('#noteAlert'))askClose();});

// ============================================================
// 현황 (첫 화면)
// 매출과 지출은 HST를 뺀 금액입니다. HST는 '매출 HST / 매입 HST'로 따로 표시합니다.
// ============================================================
// 전화번호는 숫자만 비교합니다. (4165551234로 416-555-1234를 찾음) 검색어가 숫자 3자리 이상일 때만이고, 아니면 아무것도 맞지 않는 값
const PHONE_D="REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(COALESCE(c.phone,''),'-',''),' ',''),'(',''),')',''),'.',''),'+','')";
const phoneQ=v=>{const d=/^[\d\s().+-]+$/.test(v)?v.replace(/\D/g,''):'';return d.length>=3?'%'+d+'%':'#';};
const PERIODS=[['w','이번 주'],['m','이번 달'],['y','올해'],['c','기간 지정']];
// 기간과, 비교할 지난 기간(같은 날짜까지)을 정합니다.
function dashRange(k){
  const n=new Date(),d=(y,m,x)=>ymd(new Date(y,m,x)),Y=n.getFullYear(),M=n.getMonth(),D=n.getDate();
  if(k==='w'){const off=(n.getDay()+6)%7;return {from:d(Y,M,D-off),to:today(),pf:d(Y,M,D-off-7),pt:d(Y,M,D-7),prev:'지난주'};}
  if(k==='y')return {from:d(Y,0,1),to:today(),pf:d(Y-1,0,1),pt:d(Y-1,M,Math.min(D,new Date(Y-1,M+1,0).getDate())),prev:'작년'};
  if(k==='c')return {from:_f.dash.from,to:_f.dash.to};
  return {from:d(Y,M,1),to:today(),pf:d(Y,M-1,1),pt:d(Y,M-1,Math.min(D,new Date(Y,M,0).getDate())),prev:'지난달'};
}
// 제품별 판매 수량과 매출 (HST와 배달비 제외). 품목 반품은 그 제품에서 빼고, 금액 환불은 원래 주문의 제품에 금액 비율로 나누어 뺍니다.
// 주문 금액을 모두 환불했으면 수량도 뺍니다. 취소한 주문은 w의 조건(ACT_PO_A)으로 제외됩니다. 환불은 환불한 날짜에 반영됩니다.
async function soldItems(w,p){
  const rows=(await apiQuery(`SELECT po.customer_id as cid,pi.product_name as name,SUM(pi.qty) as q,SUM(CASE WHEN po.subtotal<>0 THEN pi.total*1.0*(po.total-po.tax_hst-COALESCE(po.delivery_fee,0))/po.subtotal ELSE pi.total END) as a,COUNT(DISTINCT CASE WHEN po.kind='refund' THEN NULL ELSE po.id END) as n FROM purchase_orders po JOIN po_items pi ON pi.po_id=po.id WHERE ${w} AND pi.product_name<>'금액 환불' GROUP BY po.customer_id,pi.product_name`,p)).data||[];
  const am=(await apiQuery(`SELECT po.id,po.ref_po_id as oid FROM purchase_orders po JOIN po_items pi ON pi.po_id=po.id WHERE ${w} AND po.kind='refund' AND pi.product_name='금액 환불'`,p)).data||[];
  if(am.length){
    const poIds=[...new Set(am.map(x=>Number(x.oid)))],now=new Set(am.map(x=>Number(x.id)));
    const pos=(await apiQuery(`SELECT po.id,po.ref_po_id as oid,po.customer_id as cid,po.total,po.tax_hst,po.subtotal,COALESCE(po.delivery_fee,0) as fee FROM purchase_orders po WHERE po.id IN (${poIds.join(',')}) OR po.ref_po_id IN (${poIds.join(',')}) ORDER BY po.id`)).data||[];
    const its=(await apiQuery(`SELECT pi.id,pi.po_id,pi.product_name as name,pi.qty,pi.total,pi.ref_item_id as rit FROM po_items pi JOIN purchase_orders po ON po.id=pi.po_id WHERE po.id IN (${poIds.join(',')}) OR po.ref_po_id IN (${poIds.join(',')}) ORDER BY pi.id`)).data||[];
    const net=(o,i)=>o.subtotal?i.total*(o.total-o.tax_hst-o.fee)/o.subtotal:i.total;
    for(const o of pos.filter(x=>!x.oid)){
      const left={};for(const i of its)if(i.po_id===o.id)left[i.id]={name:i.name,q:i.qty,a:net(o,i)};
      let rest=o.total;
      for(const r of pos.filter(x=>x.oid===o.id)){
        rest+=r.total;const back=its.filter(i=>i.po_id===r.id&&i.rit);
        if(back.length){for(const i of back)if(left[i.rit]){left[i.rit].q+=i.qty;left[i.rit].a+=net(r,i);}continue;}
        const L=Object.values(left),sum=L.reduce((t,x)=>t+Math.max(x.a,0),0),full=rest<0.005,take=full?sum:Math.min(r.tax_hst-r.total,sum);
        for(const x of L){const a=sum?Math.max(x.a,0)/sum*take:0,q=full?Math.max(x.q,0):0;x.a-=a;x.q-=q;
          if(!now.has(r.id))continue;let row=rows.find(y=>y.cid===o.cid&&y.name===x.name);if(!row)rows.push(row={cid:o.cid,name:x.name,q:0,a:0,n:0});row.a-=a;row.q-=q;}
      }
    }
  }
  return rows.filter(x=>Math.abs(x.q)>0.0005||Math.abs(x.a)>0.004);
}
async function topProducts(from,to){const by={};
  for(const x of await soldItems(ACT_PO_A+" AND po.order_date>=? AND po.order_date<=?",[from,to])){const t=by[x.name]=by[x.name]||{name:x.name,q:0,a:0};t.q+=x.q;t.a+=x.a;}
  return Object.values(by).filter(t=>t.q>0.0005&&t.a>0.004).sort((x,y)=>y.a-x.a).slice(0,6);}
async function loadDash(){destroyCharts();$('#hd').innerText='경영 현황';
  $('#hdAct').innerHTML=`<div class="seg" role="group" aria-label="기간">${PERIODS.map(([k,l])=>`<button data-k="${k}" class="${_f.dash.k===k?'on':''}" onclick="dashPeriod('${k}')">${l}</button>`).join('')}</div>`;
  $('#ct').innerHTML=`<div class="filter-bar ${_f.dash.k==='c'?'':'hidden'}" id="dashCustom">
    <div class="fg"><label>시작일</label><input type="date" max="9999-12-31" id="dFrom" value="${_f.dash.from}" onchange="dashDates()"></div>
    <div class="fg"><label>종료일</label><input type="date" max="9999-12-31" id="dTo" value="${_f.dash.to}" onchange="dashDates()"></div></div>
    <div id="dashC"><div class="loading">불러오는 중...</div></div>`;
  refreshDash();}
window.dashPeriod=k=>{_f.dash.k=k;$$('#hdAct .seg button').forEach(b=>b.classList.toggle('on',b.dataset.k===k));$('#dashCustom').classList.toggle('hidden',k!=='c');refreshDash();};
window.dashDates=()=>{_f.dash.from=$('#dFrom').value||_f.dash.from;_f.dash.to=$('#dTo').value||_f.dash.to;refreshDash();};

// 배달 예정일 글자 (docs/core.js의 dueLabel과 같은 규칙)
function dueText(d){
  if(!d)return {late:false,n:null,text:'날짜 미정'};
  const a=new Date(d+'T12:00:00'),n=Math.round((a-new Date(today()+'T12:00:00'))/86400000);
  const day=`${a.getMonth()+1}월 ${a.getDate()}일 (${'일월화수목금토'[a.getDay()]})`;
  return {late:n<0,n,text:n<0?`${day}, ${-n}일 지연`:n===0?`오늘, ${day}`:n===1?`내일, ${day}`:day};
}
// 미배달 주문과 생산 계획: 아직 배달하지 않은 주문의 제품별 수량에서 현재고를 뺍니다.
// 범위를 좁혀도 늦은 배달과 날짜 미정 주문은 항상 넣습니다.
const MK=[['0','오늘까지'],['7','7일 안'],['all','전체']];
let _mkPg=1;window.dashMkPg=pg=>{_mkPg=pg;drawMake();};
let _mk='all',_mkData={rows:[],stock:[]};
window.dashMake=k=>{_mk=k;_mkPg=1;drawMake();};
const itemText=l=>l.map(i=>esc(i.pname)+' × '+esc(fQ(i.qty))).join(', ');
function drawMake(){const box=$('#dashMk');if(!box)return;
  const orders=[],byId={};
  for(const r of _mkData.rows){let o=byId[r.id];if(!o){o=byId[r.id]={id:r.id,cn:r.cn,cnote:r.cnote,due:dueText(r.dd),items:[]};orders.push(o);}if(r.pname)o.items.push(r);}
  const inR=orders.filter(o=>_mk==='all'||o.due.n===null||o.due.n<=Number(_mk)),out=orders.length-inR.length;
  const need={};
  for(const o of inR)for(const i of o.items){const k=i.cat||'x'+i.pname,s=_mkData.stock.find(x=>x.id===i.cat);
    const n=need[k]=need[k]||{name:s?s.name:i.pname,unit:s?s.unit:'',q:0,have:s?s.on_hand:0,haveU:s?s.haveU||{'':s.on_hand}:{},by:{}};
    n.q+=Number(i.sq??i.qty);const u=i.pu||'';n.by[u]=Math.round(((n.by[u]||0)+Number(i.qty))*1000)/1000;}
  const list=Object.values(need).map(n=>({...n,...stockShort(n.haveU,n.by)})).sort((a,b)=>(b.make>0)-(a.make>0)||a.name.localeCompare(b.name));
  const cell=(n,m,kg)=>Object.keys(n.by).some(u=>u)||Object.keys(n.haveU).some(u=>u)?packLines(m,n.unit):esc(fQ(kg,n.unit));
  const P=pageOf(inR,_mkPg,8);_mkPg=P.cur;
  const seg=`<div class="seg" role="group" aria-label="배달 예정일 범위">${MK.map(([k,l])=>`<button class="${_mk===k?'on':''}" onclick="dashMake('${k}')">${l}</button>`).join('')}</div>`;
  box.innerHTML=`<section class="panel"><div class="ph"><h3>생산 계획</h3>${seg}</div>
      ${list.length?`<table class="plain"><tr><th>제품</th><th class="r">출고 예정</th><th class="r">현재고</th><th class="r">생산 필요</th></tr>${list.map(n=>`<tr><td class="text-bold">${esc(n.name)}</td><td class="r">${cell(n,n.by,n.q)}</td><td class="r">${cell(n,n.haveU,n.have)}</td><td class="r">${n.make>0?`${Object.keys(n.short).some(u=>u)?`<div class="mkw">${packLines(n.short,n.unit)}</div>`:`<b class="mk">${esc(fQ(n.make,n.unit))}</b>`}`:'<span class="text-green">재고 충분</span>'}</td></tr>`).join('')}</table>`:'<p class="empty">미배달 주문이 없습니다.</p>'}
      ${out?`<div class="hint">이후 배달 예정 주문 ${fN(out)}건은 제외했습니다.</div>`:''}<div style="margin-top:8px"><a href="#" onclick="event.preventDefault();nav('catalog')">생산 입고 등록</a></div></section>
    <section class="panel"><div class="ph"><h3>미배달 주문 ${fN(inR.length)}건</h3><a href="#" onclick="event.preventDefault();nav('delivery')">배달 목록 보기</a></div>
      <div class="dlist">${inR.length?P.rows.map(o=>`<button class="drow" onclick="viewPO(${o.id})"><span class="dd ${o.due.late?'text-red':''}">${esc(o.due.text)}</span><span><b>${esc(o.cn||'(거래처 없음)')}</b> ${itemText(o.items)}${o.cnote?`<span class="note-tag dn">${esc(o.cnote)}</span>`:''}</span></button>`).join(''):'<p class="empty">미배달 주문이 없습니다.</p>'}</div>${inR.length>8?renderPager(inR.length,P.cur,'dashMkPg',8):''}</section>`;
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
    topProducts(R.from,R.to),
    apiQuery("SELECT c.id,c.name,SUM(po.total-po.tax_hst) as s FROM purchase_orders po JOIN customers c ON c.id=po.customer_id WHERE "+ACT_PO_A+" AND po.order_date>=? AND po.order_date<=? GROUP BY c.id,c.name HAVING SUM(po.total-po.tax_hst)>0.004 ORDER BY s DESC LIMIT 6",[R.from,R.to]),
    loadStock(),
    apiQuery("SELECT COUNT(*) as c FROM expense_drafts WHERE status='pending'"),
    apiQuery("SELECT po.id,COALESCE(po.delivery_date,'') as dd,c.name as cn,c.note as cnote,pi.catalog_id as cat,pi.product_name as pname,pi.qty,pi.stock_qty as sq,pi.unit as pu FROM purchase_orders po LEFT JOIN customers c ON c.id=po.customer_id LEFT JOIN po_items pi ON pi.po_id=po.id WHERE COALESCE(po.delivered,0)=0 AND "+ACT_PO_A+" ORDER BY CASE WHEN COALESCE(po.delivery_date,'')='' THEN 1 ELSE 0 END,po.delivery_date,po.id,pi.id")]);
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
      ${kpi('순이익',fC(net),R.pf?`${R.prev} 같은 기간 ${fC(pnet)}`:'매출 − 지출, HST 제외','accent','taxReport')}
      ${kpi('미수금',fC(dueSum),`거래처 ${fN(new Set(dues.map(x=>x.cid)).size)}곳, 주문 ${fN(dues.length)}건`,dueSum>0?'owed':'','receivable')}
    </div>
    ${pend?`<div class="info-box warn">확인 대기 중인 영수증이 ${fN(pend)}장 있습니다. <button class="act-btn" onclick="nav('expense');setTimeout(()=>openAiReceipts(),300)">확인하기</button></div>`:''}
    <div class="g11" id="dashMk" style="margin-bottom:16px"></div>
    <div class="g21">
      <section class="panel"><h3>월별 매출과 지출 <small>최근 6개월, HST 제외</small></h3><div style="height:300px"><canvas id="chMo"></canvas></div></section>
      <div class="col">
        <section class="panel"><h3>미수금 ${fC(dueSum)}</h3>
          ${dueSum>0?`<div class="stack">${g.map((v,i)=>v>0?`<i style="flex:${v};background:${['#A9B8F5','#F0A35E','#D9480F'][i]}"></i>`:'').join('')}</div>`:''}
          <div class="kvrow"><span>7일 이내</span><b>${fC(g[0])}</b></div><div class="kvrow"><span>8일에서 30일</span><b>${fC(g[1])}</b></div><div class="kvrow"><span>30일 넘음</span><b class="${g[2]>0?'text-red':''}">${fC(g[2])}</b></div></section>
        <section class="panel"><h3>HST <small>매출 및 지출 금액과 별도 집계</small></h3>
          <div class="kvrow"><span>매출 HST (징수액)</span><b>${fC(rev.h)}</b></div><div class="kvrow"><span>매입 HST (지급액)</span><b>${fC(exp.h)}</b></div></section>
      </div>
    </div>
    <div class="g11">
      <section class="panel"><h3>판매 상위 제품</h3>
        ${top.length?`<table class="plain"><tr><th>제품</th><th class="r">수량</th><th class="r">매출</th></tr>${top.map(t=>`<tr><td class="text-bold">${esc(t.name)}</td><td class="r">${esc(fQ(t.q))}</td><td class="r">${fC(t.a)}</td></tr>`).join('')}</table>`:'<p class="empty">해당 기간에 주문이 없습니다.</p>'}</section>
      <section class="panel"><h3>매출 상위 거래처</h3>
        ${(custs.data||[]).length?custs.data.map(c=>`<div class="barrow"><div><a href="#" onclick="event.preventDefault();openCustReport(${c.id})">${esc(c.name)}</a><b>${fC(c.s)}</b></div><i style="width:${Math.round(c.s/maxC*100)}%"></i></div>`).join(''):'<p class="empty">해당 기간에 주문이 없습니다.</p>'}</section>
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
      <div style="font-size:.8em;color:var(--text-muted);margin-top:4px">GST/HST 등록 사업자인 경우 입력하세요. 인보이스에 자동으로 표시됩니다. 미등록 사업자는 비워 두세요.</div></div>
    <div class="fg"><label>결제 조건 (인보이스에 표시)</label><input id="ciTerms" value="${esc(ci.payment_terms||'')}" placeholder="예: Due on receipt, Net 15, Net 30" list="ciTermsList">
      <datalist id="ciTermsList"><option value="Due on receipt"><option value="Net 7"><option value="Net 15"><option value="Net 30"></datalist>
      <div style="font-size:.8em;color:var(--text-muted);margin-top:4px">대금 지급 기한을 입력합니다. 인보이스는 영문으로 발행되므로 영문 입력을 권장합니다. (Due on receipt = 즉시 지급, Net 15 = 15일 이내)</div></div>
    <div class="fg"><label>메모</label><textarea id="ciNotes">${esc(ci.notes||'')}</textarea></div>
    <div class="fg"><label>기본 HST 세율 (%)</label><input type="number" id="ciHST" value="${ci.tax_hst||0}" step="0.01" min="0">
      <div class="hint">HST 적용 제품에 부과되는 세율이며, 주문별로 수정할 수 있습니다. HST를 징수하지 않는 사업자는 0으로 설정하세요.</div></div>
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
    <div class="info-box" style="font-size:.85em">휴대폰 카메라로 아래 QR 코드를 촬영하면 휴대폰 앱이 열리고 Supabase 연결이 자동으로 설정됩니다. 그다음 각자의 이메일과 비밀번호로 로그인하세요.<br>
      휴대폰에서 영수증을 촬영하면 바로 업로드되어 인식되며, 확인 대기 목록은 휴대폰과 컴퓨터 어디서나 확인하고 저장할 수 있습니다.<br>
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
  const r=await apiRun("UPDATE company_info SET name=?,address=?,contact=?,hst_number=?,payment_terms=?,notes=?,tax_hst=? WHERE id=1",
    [$('#ciName').value,$('#ciAddr').value,$('#ciPhone').value,$('#ciHstNo').value.trim(),$('#ciTerms').value.trim(),$('#ciNotes').value,
     parseFloat($('#ciHST').value)||0]);
  if(r&&r.ok===false)return;
  cleanCard('ciName');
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
  const r=await apiRun("UPDATE company_info SET gmap_api_key=?,store_address=? WHERE id=1",[key,addr]);
  if(r&&r.ok===false)return;
  cleanCard('ciGmapKey');
  $('#ciGmapMsg').innerHTML='<div class="info-box success" style="margin-top:8px">지도 설정을 저장했습니다.</div>';
  setTimeout(()=>{const m=$('#ciGmapMsg');if(m)m.innerHTML='';},2000);
};

// ============================================================
// 배달: 미배달 주문을 예정일 순서로 봅니다. 검색은 날짜와 상관없이 모든 주문에서 찾습니다.
// ============================================================
const DV=[['todo','미배달'],['done','배달 완료'],['all','전체']];
let _dv={k:'todo',sr:'',pg:1},_dvT=null;
async function loadDelivery(){destroyCharts();$('#hd').innerText='배달';
  const gm=(await apiQuery("SELECT gmap_api_key,store_lat FROM company_info WHERE id=1")).data?.[0];
  $('#hdAct').innerHTML=`${gm&&gm.gmap_api_key&&gm.store_lat?`<button class="btn gray" onclick="openDeliveryOptimizer()">배달 경로 최적화</button>`:''}<button class="btn gray" onclick="openDeliveryXlsx()">엑셀로 내보내기</button><button class="btn" onclick="createPO()">새 주문</button>`;
  $('#ct').innerHTML=`<div class="filter-bar"><div class="seg" id="dvSeg" role="group" aria-label="배달 상태">${DV.map(([k,l])=>`<button data-k="${k}" class="${_dv.k===k?'on':''}" onclick="dvKind('${k}')">${l}</button>`).join('')}</div>
      <div class="fg" style="flex:1"><input id="dvSrch" aria-label="배달 검색" placeholder="이름, 전화, 주소, 주문 번호로 검색" value="${esc(_dv.sr)}" autocomplete="off" oninput="dvSearch()"></div></div>
    <div id="dvT"><div class="loading">불러오는 중...</div></div>`;
  refreshDelivery(1);}
window.dvKind=k=>{_dv.k=k;$$('#dvSeg button').forEach(b=>b.classList.toggle('on',b.dataset.k===k));refreshDelivery(1);};
window.dvSearch=()=>{clearTimeout(_dvT);_dvT=setTimeout(()=>refreshDelivery(1),250);};
window.refreshDelivery=async(pg)=>{if(!$('#dvT'))return;_dv.pg=pg||1;_dv.sr=$('#dvSrch').value.trim();
  let w=ACT_PO_A+" AND COALESCE(po.kind,'sale')<>'refund'",p=[];const sr=_dv.sr;
  if(_dv.k!=='all')w+=" AND COALESCE(po.delivered,0)="+(_dv.k==='done'?1:0);
  if(sr){const no=/^#?\d{1,9}$/.test(sr)?Number(sr.replace('#','')):0;w+=" AND (LOWER(c.name) LIKE LOWER(?) OR c.phone LIKE ? OR "+PHONE_D+" LIKE ? OR LOWER(c.address) LIKE LOWER(?) OR LOWER(po.delivery_address) LIKE LOWER(?) OR po.order_no=?)";p.push('%'+sr+'%','%'+sr+'%',phoneQ(sr),'%'+sr+'%','%'+sr+'%',no);}
  const ord=_dv.k==='todo'?"CASE WHEN COALESCE(po.delivery_date,'')='' THEN 1 ELSE 0 END,po.delivery_date,CASE WHEN COALESCE(po.delivery_time,'')='' THEN '99:99' ELSE po.delivery_time END,po.id":"CASE WHEN COALESCE(po.delivery_date,'')='' THEN po.order_date ELSE po.delivery_date END DESC,po.id DESC";
  const tot=(await apiQuery(`SELECT COUNT(*) as n FROM purchase_orders po LEFT JOIN customers c ON c.id=po.customer_id WHERE ${w}`,p)).data?.[0]?.n||0;
  _dv.pg=Math.min(_dv.pg,Math.max(Math.ceil(tot/PG),1));
  const off=(_dv.pg-1)*PG,orderBy=ord;
  const rows=(await apiQuery(`SELECT po.id,po.order_no,po.delivery_date,po.order_date,po.total,po.paid_amount,po.delivered,po.note,po.delivery_time,po.order_source,CASE WHEN COALESCE(po.delivery_address,'')<>COALESCE(c.address,'') THEN COALESCE(po.delivery_address,'') ELSE '' END AS taddr,c.name as cn,c.phone,COALESCE(NULLIF(po.delivery_address,''),c.address) AS address,c.note as cnote FROM purchase_orders po LEFT JOIN customers c ON c.id=po.customer_id WHERE ${w} ORDER BY ${orderBy} LIMIT ${PG} OFFSET ${off}`,p)).data||[];
  const by={},poIds=rows.map(r=>r.id);
  if(rows.length)for(const i of (await apiQuery(`SELECT po_id,product_name as pname,qty FROM po_items WHERE po_id IN (${poIds.join(',')}) ORDER BY id`)).data||[])(by[i.po_id]=by[i.po_id]||[]).push(i);
  if(!$('#dvT'))return;
  $('#dvT').innerHTML=`<table class="list"><tr><th>배달 예정일</th><th>거래처</th><th>주소, 전화</th><th>품목</th><th class="r">잔액</th><th></th></tr>
    ${rows.map(o=>{const rem=r2(Math.max(o.total-o.paid_amount,0)),due=dueText(o.delivery_date);return `<tr onclick="viewPO(${o.id})">
      <td class="text-bold ${due.late&&!o.delivered?'text-red':''}">${esc(o.delivered?o.delivery_date||'-':due.text)}${o.delivery_time?`<div class="muted">${esc(o.delivery_time)}</div>`:''}</td>
      <td><b>${esc(o.cn||'(거래처 없음)')}</b> <span class="muted">주문 ${o.order_no}${o.order_source?' · '+esc(o.order_source):''}</span>${o.cnote?`<div class="note-tag">${esc(o.cnote)}</div>`:''}${o.note?`<div class="muted">${esc(o.note)}</div>`:''}</td>
      <td>${o.taddr?'<span class="badge badge-orange">임시 배송 주소</span> ':''}${esc(o.address||'-')}<div class="muted">${esc(o.phone||'')}</div></td><td>${itemText(by[o.id]||[])}</td>
      <td class="r">${rem>0?`<b class="text-red">${fC(rem)}</b>`:'<span class="muted">완납</span>'}</td>
      <td class="acts" onclick="event.stopPropagation()">${rem>0?`<button class="act-btn" onclick="togglePayStatus(${o.id})">입금</button>`:''}<button class="act-btn ${o.delivered?'done':'pri'}" onclick="toggleDelivered(${o.id},${o.delivered?1:0})" title="${o.delivered?'누르면 배달 완료를 취소합니다.':''}">${o.delivered?'✓ 배달 완료':'배달 완료'}</button></td></tr>`;}).join('')
      ||`<tr><td colspan="6" class="empty">${sr?'검색 결과가 없습니다.':'미배달 주문이 없습니다.'}</td></tr>`}</table>${renderPager(tot,_dv.pg,'refreshDelivery')}`;
};

// 배달 목록 엑셀: 배달 예정일로 고른 주문을 품목마다 한 줄로 내보냅니다. (파일은 electron/delivery-xlsx.js가 만듭니다)
window.openDeliveryXlsx=()=>{openM(`<h3>배달 목록 엑셀로 내보내기</h3>
    <div class="fg-row"><div class="fg"><label>배달 날짜 (부터)</label><input type="date" max="9999-12-31" id="dxF" value="${today()}" onchange="dxCount()"></div><div class="fg"><label>배달 날짜 (까지)</label><input type="date" max="9999-12-31" id="dxT" value="${today()}" onchange="dxCount()"></div></div>
    <label class="chk" style="display:flex;gap:6px;margin:4px 0 12px;cursor:pointer"><input type="checkbox" id="dxAll" onchange="dxCount()"> 배달을 완료한 주문도 포함</label>
    <div id="dxMsg"></div><div class="hint">고객의 이름, 전화번호, 주소가 들어 있는 파일입니다. 배달 담당자에게만 전달하세요.</div>
    <div class="m-foot"><button class="btn gray" onclick="askClose()">취소</button><button class="btn" id="dxGo" onclick="saveDeliveryXlsx()">엑셀 저장</button></div>`,'',true);dxCount();};
// 전액 환불한 주문은 배달하지 않으므로 뺍니다.
const DX_W="COALESCE(po.kind,'sale')<>'refund' AND (po.total=0 OR po.total+COALESCE((SELECT SUM(r.total) FROM purchase_orders r WHERE r.ref_po_id=po.id),0)>0.004) AND ";
const dxWhere=()=>{const w=DX_W+ACT_PO_A+" AND po.delivery_date>=? AND po.delivery_date<=?"+($('#dxAll').checked?'':' AND COALESCE(po.delivered,0)=0');return {w,p:[$('#dxF').value,$('#dxT').value]};};
window.dxCount=async()=>{const {w,p}=dxWhere(),n=Number((await apiQuery(`SELECT COUNT(*) as n FROM purchase_orders po WHERE ${w}`,p)).data?.[0]?.n)||0;
  const un=Number((await apiQuery("SELECT COUNT(*) as n FROM purchase_orders po WHERE "+ACT_PO_A+" AND COALESCE(po.kind,'sale')<>'refund' AND COALESCE(po.delivered,0)=0 AND COALESCE(po.delivery_date,'')=''")).data?.[0]?.n)||0;
  if(!$('#dxMsg'))return;$('#dxGo').disabled=!n;
  $('#dxMsg').innerHTML=`<div class="info-box ${n?'':'warn'}">${n?`주문 <b>${fN(n)}건</b>을 내보냅니다.`:'선택한 날짜에 배달할 주문이 없습니다.'}${un?`<br>배달 예정일을 정하지 않은 미배달 주문 ${fN(un)}건은 포함되지 않습니다.`:''}</div>`;};
window.saveDeliveryXlsx=async()=>{const {w,p}=dxWhere();
  const rows=(await apiQuery(`SELECT po.id,po.order_date,po.delivery_date,po.delivery_time,po.delivered,po.total,po.paid_amount,po.subtotal,po.discount,po.discount_type,po.delivery_fee,po.tax_hst,po.order_source,po.payment_method,po.note,c.name as cn,c.phone,COALESCE(NULLIF(po.delivery_address,''),c.address) AS address,CASE WHEN COALESCE(po.delivery_address,'')<>COALESCE(c.address,'') THEN COALESCE(po.delivery_address,'') ELSE '' END AS taddr,c.note as cnote FROM purchase_orders po LEFT JOIN customers c ON c.id=po.customer_id WHERE ${w} ORDER BY po.delivery_date,CASE WHEN COALESCE(po.delivery_time,'')='' THEN '99:99' ELSE po.delivery_time END,po.id`,p)).data||[];
  if(!rows.length)return dxCount();
  const by={},poIds=rows.map(r=>r.id);
  for(const i of (await apiQuery(`SELECT po_id,product_name as name,qty,unit,total FROM po_items WHERE po_id IN (${poIds.join(',')}) ORDER BY id`)).data||[])(by[i.po_id]=by[i.po_id]||[]).push({name:i.name,qty:i.qty,unit:i.unit||'',kg:i.unit?Math.round(unitKg(i.unit)*1000)/1000:null,total:i.total});
  const orders=rows.map(o=>{const due=r2(Math.max(o.total-o.paid_amount,0)),disc=o.discount_type==='%'?r2(o.subtotal*o.discount/100):r2(o.discount);
    return {done:!!o.delivered,name:o.cn||'',phone:o.phone||'',address:o.address||'',temp:!!o.taddr,orderDate:o.order_date,date:o.delivery_date,time:o.delivery_time||'',fee:o.delivery_fee||0,tax:o.tax_hst||0,due,source:o.order_source||'',
      note:[due>0?methodL(o.payment_method):'입금 완료',disc>0?'할인 '+fC(disc):'',o.note,o.cnote].filter(Boolean).join(' / '),items:by[o.id]||[]};});
  const r=await api.exportDeliveryXlsx({from:p[0],to:p[1],orders});
  if(r.ok)closeM();else if(r.error)alert('엑셀 파일을 저장하지 못했습니다.\n같은 이름의 파일이 엑셀에서 열려 있으면 닫고 다시 시도하세요.\n\n'+r.error);};

// ============================================================
// 미수금: 거래처별로 미수금을 모아 보고, 여러 주문을 한 번에 입금합니다.
// 한 번에 입금하면 오래된 주문부터 순서대로 충당됩니다. (DB 함수 pay_orders)
// ============================================================
async function loadReceivable(){destroyCharts();$('#hd').innerText='미수금';
  $('#ct').innerHTML=`<div class="info-box">거래처별 미수금 현황입니다. 거래처를 누르면 주문 내역이 표시되고, 선택한 주문을 일괄 입금 처리할 수 있습니다. 입금액은 오래된 주문부터 충당됩니다.</div>
    <div class="filter-bar"><div class="fg" style="flex:1"><label>검색 (거래처 이름, 전화)</label><input id="rcvSrch" placeholder="거래처 검색" oninput="renderReceivable(1)"></div></div>
    <div id="rcvSum"></div><div id="rcvList"><div class="loading">불러오는 중...</div></div>`;
  renderReceivable();}
const _rcvOpen=new Set();
let _rcvPg=1;
window.renderReceivable=async(pg)=>{if(pg)_rcvPg=pg;
  const box=$('#rcvList');if(!box)return;
  const s=$('#rcvSrch')?.value.trim()||'';
  let w="po.payment_status IN ('Unpaid','Partial') AND po.total-po.paid_amount>0.004",p=[];
  if(s){w+=" AND (LOWER(c.name) LIKE LOWER(?) OR c.phone LIKE ? OR "+PHONE_D+" LIKE ?)";p.push('%'+s+'%','%'+s+'%',phoneQ(s));}
  const rows=(await apiQuery(`SELECT po.id,po.order_no,po.order_date,po.delivery_date,po.total,po.paid_amount,c.id AS cid,c.name,c.phone FROM purchase_orders po JOIN customers c ON c.id=po.customer_id WHERE ${w} ORDER BY c.name,po.order_date,po.id`,p)).data||[];
  const groups=[];const byId={};
  for(const r of rows){let g=byId[r.cid];if(!g){g=byId[r.cid]={cid:r.cid,name:r.name,phone:r.phone,orders:[],owed:0,oldest:r.order_date};groups.push(g);}
    const rem=Math.round((r.total-r.paid_amount)*100)/100;g.orders.push({...r,rem});g.owed=Math.round((g.owed+rem)*100)/100;if(r.order_date<g.oldest)g.oldest=r.order_date;}
  groups.sort((a,b)=>a.oldest.localeCompare(b.oldest));
  const total=Math.round(groups.reduce((t,g)=>t+g.owed,0)*100)/100;
  const days=d=>{const n=Math.floor((new Date(today())-new Date(d))/86400000);return n<=0?'오늘':n+'일 전';};
  $('#rcvSum').innerHTML=`<div class="summary-row"><div class="summary-item"><div class="label">미수금 합계</div><div class="value text-red">${fC(total)}</div></div><div class="summary-item"><div class="label">거래처</div><div class="value">${fN(groups.length)}곳</div></div><div class="summary-item"><div class="label">주문</div><div class="value">${fN(rows.length)}건</div></div></div>`;
  if(!groups.length){box.innerHTML='<div class="info-box success">미수금이 없습니다.</div>';return;}
  const P=pageOf(groups,_rcvPg);_rcvPg=P.cur;
  box.innerHTML=P.rows.map(g=>{const open=_rcvOpen.has(g.cid);return `<div class="rcv-card">
    <div class="rcv-head" onclick="rcvToggle(${g.cid})">
      <div><span class="text-bold">${esc(g.name)}</span> <span style="color:var(--text-muted);font-size:.85em">${esc(g.phone||'')}</span>
        <div style="font-size:.82em;color:var(--text-muted)">주문 ${g.orders.length}건 · 가장 오래된 주문 ${esc(g.oldest)} (${days(g.oldest)})</div></div>
      <div style="text-align:right"><div class="rcv-owed">${fC(g.owed)}</div><div style="font-size:.8em;color:var(--text-muted)">${open?'▲ 접기':'▼ 펼치기'}</div></div>
    </div>
    ${open?`<div class="rcv-body">
      <table><tr><th style="width:30px"><input type="checkbox" checked onchange="rcvAll(${g.cid},this.checked)"></th><th>주문</th><th>주문일</th><th>배달일</th><th>합계</th><th>입금액</th><th>잔액</th></tr>
      ${g.orders.map(o=>`<tr><td><input type="checkbox" class="rcvChk${g.cid}" value="${o.id}" data-rem="${o.rem}" checked onchange="rcvSum(${g.cid})"></td><td><a href="#" onclick="event.preventDefault();viewPO(${o.id})">${o.order_no}</a></td><td>${esc(o.order_date)}</td><td>${esc(o.delivery_date||'-')}</td><td>${fC(o.total)}</td><td>${fC(o.paid_amount)}</td><td class="text-red text-bold">${fC(o.rem)}</td></tr>`).join('')}</table>
      <div class="rcv-pay">
        <div class="fg" style="margin:0"><label>입금액 ($)</label><input type="number" id="rcvAmt${g.cid}" value="${g.owed.toFixed(2)}" step="0.01" min="0" style="width:130px"></div>
        <div class="fg" style="margin:0"><label>날짜</label><input type="date" max="9999-12-31" id="rcvDate${g.cid}" value="${today()}"></div>
        <div class="fg" style="margin:0;flex:1"><label>메모 (선택)</label><input id="rcvNote${g.cid}" placeholder="예: 12월분 일괄 입금"></div>
        ${PAY_METHODS.map((m,i)=>`<button class="btn ${i?'navy':''}" onclick="rcvPay(${g.cid},'${m}')">${m} 수금</button>`).join('')}
      </div></div>`:''}
  </div>`;}).join('')+renderPager(groups.length,P.cur,'renderReceivable');
};
window.rcvToggle=cid=>{if(_rcvOpen.has(cid))_rcvOpen.delete(cid);else _rcvOpen.add(cid);renderReceivable();};
window.rcvAll=(cid,on)=>{$$('.rcvChk'+cid).forEach(c=>c.checked=on);rcvSum(cid);};
// 고른 주문의 잔액 합계를 금액 칸에 넣습니다.
window.rcvSum=cid=>{const t=[...$$('.rcvChk'+cid)].filter(c=>c.checked).reduce((s,c)=>s+Number(c.dataset.rem),0);const a=$('#rcvAmt'+cid);if(a)a.value=(Math.round(t*100)/100).toFixed(2);};
window.rcvPay=async(cid,method)=>{
  const ids=[...$$('.rcvChk'+cid)].filter(c=>c.checked).map(c=>Number(c.value));
  if(!ids.length){alert('입금할 주문을 선택하세요.');return;}
  if(!datesOk('rcvDate'+cid))return;
  const amt=Math.round((parseFloat($('#rcvAmt'+cid).value)||0)*100)/100;
  if(amt<=0){alert('입금액을 입력하세요.');return;}
  const owed=Math.round([...$$('.rcvChk'+cid)].filter(c=>c.checked).reduce((s,c)=>s+Number(c.dataset.rem),0)*100)/100;
  if(amt-owed>0.004&&!confirm(`선택한 주문의 잔액은 ${fC(owed)}인데 ${fC(amt)}를 입력했습니다.\n${fC(Math.round((amt-owed)*100)/100)}는 가장 최근 주문의 초과 입금으로 기록됩니다. 저장하시겠습니까?`))return;
  const r=await api.payOrders(ids,amt,$('#rcvDate'+cid).value,payNote(method,$('#rcvNote'+cid).value));
  if(!r.ok){alert('입금을 처리하지 못했습니다.\n'+(r.error||''));return;}
  renderReceivable();
  const pays=r.payments||[];
  showUndo(`${method} ${fC(amt)}을 주문 ${new Set(pays.map(x=>x.po_id)).size}건에 배분하여 입금 처리했습니다.`,async()=>{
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
      <div class="fg" style="justify-content:flex-end"><label class="chk"><input type="checkbox" id="custHidF" onchange="renderCusts()"> 숨김 거래처 포함</label></div>
    </div>
    <div id="cuT"><div class="loading">불러오는 중...</div></div>`;renderCusts(1);}
let _custPg=1;
window.renderCusts=async(pg)=>{const box=$('#cuT');if(!box)return;_custPg=pg||1;
  const s=$('#custSrch')?.value.trim()||'',showHid=!!$('#custHidF')?.checked;
  let w='1=1',p=[];
  if(!showHid)w+=" AND c.active=1";
  if(s){w+=" AND (LOWER(c.name) LIKE LOWER(?) OR c.phone LIKE ? OR "+PHONE_D+" LIKE ? OR LOWER(c.address) LIKE LOWER(?))";p.push('%'+s+'%','%'+s+'%',phoneQ(s),'%'+s+'%');}
  const tot=(await apiQuery(`SELECT COUNT(*) as c FROM customers c WHERE ${w}`,p)).data[0]?.c||0;
  const off=(_custPg-1)*PG;
  const cs=(await apiQuery(`SELECT c.* FROM customers c WHERE ${w} ORDER BY c.name LIMIT ${PG} OFFSET ${off}`,p)).data;
  box.innerHTML=`<table><tr><th>이름</th><th>전화</th><th>주소</th><th>특이사항</th><th></th></tr>
    ${cs.length===0?'<tr><td colspan="5" class="empty">거래처가 없습니다.</td></tr>':''}
    ${cs.map(c=>`<tr${c.active?'':' style="opacity:.55"'}>
      <td class="text-bold">${esc(c.name)}${c.active?'':' <span class="badge">숨김</span>'}</td>
      <td>${esc(c.phone||'-')}</td>
      <td>${esc(c.address||'-')}</td>
      <td>${c.note?`<span class="note-tag">${esc(c.note)}</span>`:'-'}</td>
      <td class="acts"><button class="act-btn" onclick="openCustReport(${c.id})">리포트</button><button class="act-btn" onclick="editCust(${c.id})">수정</button>${c.active?`<button class="act-btn" onclick="setCustActive(${c.id},0)" title="목록과 주문 등록 화면에서 숨깁니다. 주문 이력은 유지됩니다.">숨기기</button>`:`<button class="act-btn" onclick="setCustActive(${c.id},1)">숨김 해제</button>`}<button class="act-btn del" onclick="delCust(${c.id})">삭제</button></td>
    </tr>`).join('')}</table>${renderPager(tot,_custPg,'renderCusts')}`;
};
const custForm=c=>`<div class="fg"><label>이름 *</label><input id="cuN" value="${esc(c.base_name||c.name||'')}"></div>
    <div class="fg"><label>전화</label><input id="cuP" value="${esc(c.phone||'')}"></div>
    <div class="fg"><label>주소</label><input id="cuA" value="${esc(c.address||'')}"></div>
    <div class="fg"><label>특이사항</label><textarea id="cuNote" placeholder="예: 땅콩 알레르기, 맵지 않게">${esc(c.note||'')}</textarea><div class="hint">주문 등록 시 알림으로 표시되며, 인보이스에는 표시되지 않습니다.</div></div>`;
window.addCust=()=>openM(`<h3>거래처 추가</h3>${custForm({})}
    <div class="m-foot"><button class="btn gray" onclick="askClose()">취소</button><button class="btn" onclick="saveCust()">저장</button></div>`);
window.saveCust=async()=>{
  if(!validate([{id:'cuN',label:'이름',type:'required'}]))return;
  if(await registerCust()){closeM();renderCusts(1);}
};
// custForm에 적은 거래처를 등록합니다. (거래처 화면과 새 주문이 같이 사용) 등록하지 않았으면 null
async function registerCust(){
  const d={name:$('#cuN').value,phone:$('#cuP').value,address:$('#cuA').value,note:$('#cuNote').value};
  let r=await api.addCustomer(d);
  if(r.ok&&r.needConfirm){
    const same=r.same.map(x=>[x.name,x.phone,x.address].filter(Boolean).join(', ')).join('\n');
    if(!confirm('같은 이름의 거래처가 이미 있습니다.\n\n'+same+'\n\n별도의 거래처인 경우 이름 뒤에 A, B, C를 붙여 구분합니다. 신규 등록하시겠습니까?'))return null;
    r=await api.addCustomer({...d,confirm:true});
  }
  if(!r.ok){showInlineErr('저장하지 못했습니다: '+esc(r.error||'알 수 없는 오류'));return null;}
  return {...d,id:r.id,name:r.name};
}
window.editCust=async(id)=>{
  const c=(await apiQuery("SELECT * FROM customers WHERE id=?",[id])).data[0];
  if(!c){alert('거래처를 찾지 못했습니다. (다른 기기에서 삭제되었을 수 있습니다)');return;}
  openM(`<h3>거래처 수정</h3>
    ${c.base_name&&c.base_name!==c.name?`<div class="info-box">동명의 거래처가 있어 화면에는 <strong>${esc(c.name)}</strong>(으)로 표시됩니다.</div>`:''}
    ${custForm(c)}<input type="hidden" id="editVer" value="${c.row_version??''}">
    <div class="m-foot"><button class="btn gray" onclick="askClose()">취소</button><button class="btn" onclick="updateCust(${id})">저장</button></div>`);
};
window.updateCust=async(id)=>{
  if(!validate([{id:'cuN',label:'이름',type:'required'}]))return;
  const r=await api.updateCustomer({id,name:$('#cuN').value,phone:$('#cuP').value,address:$('#cuA').value,note:$('#cuNote').value,version:$('#editVer')?.value});
  if(!r.ok){showInlineErr(esc(r.error||'저장하지 못했습니다'));return;}
  closeM();renderCusts(_custPg);
};
// 거래처 특이사항 알림: 주문을 넣을 때 화면 가운데에 띄웁니다. (알레르기 등 놓치면 안 되는 내용)
function showCustNote(name,note){
  const old=$('#noteAlert');if(old)old.remove();
  if(!note||!String(note).trim())return;
  const d=document.createElement('div');d.id='noteAlert';
  d.innerHTML=`<div role="alertdialog" aria-label="거래처 특이사항"><div class="nl">${esc(name)} 님 특이사항</div><div class="nt">${esc(note)}</div><button class="btn" id="noteOk">확인했습니다</button></div>`;
  document.body.appendChild(d);const b=$('#noteOk');b.onclick=()=>d.remove();b.focus();
}
window.setCustActive=async(id,on)=>{
  if(!on&&!confirm('이 거래처를 숨김 처리하시겠습니까?\n거래처 목록과 주문 등록 화면에 표시되지 않습니다. 기존 주문과 보고서에는 그대로 유지되며, 언제든 다시 표시할 수 있습니다.'))return;
  await apiRun("UPDATE customers SET active=? WHERE id=?",[on?1:0,id]);renderCusts(_custPg);
};
// 주문이 있는 거래처는 삭제할 수 없습니다. (DB에서도 막혀 있음) 대신 숨기기를 권합니다.
window.delCust=async(id)=>{
  const c=(await apiQuery("SELECT name,(SELECT COUNT(*) FROM purchase_orders WHERE customer_id=?) AS n FROM customers WHERE id=?",[id,id])).data[0];
  if(!c)return;
  if(c.n>0){
    if(confirm("'"+c.name+"' 거래처에는 주문이 "+c.n+`건 있어서 삭제할 수 없습니다.\n삭제하면 해당 주문의 거래처 정보를 확인할 수 없게 됩니다.\n\n대신 숨김 처리하시겠습니까? (기존 주문과 보고서에는 그대로 유지됩니다)`)){await apiRun("UPDATE customers SET active=0 WHERE id=?",[id]);renderCusts(_custPg);}
    return;
  }
  if(!confirm("'"+c.name+"' 거래처를 삭제하시겠습니까?\n(삭제 후 15일 동안 백업 · 연결의 변경 기록에서 복원할 수 있습니다)"))return;
  // 확인하는 사이에 다른 사람이 주문을 넣었으면 삭제하지 않습니다.
  const r=await apiRun("DELETE FROM customers WHERE id=? AND NOT EXISTS (SELECT 1 FROM purchase_orders WHERE customer_id=?)",[id,id]);
  if(r.ok&&!r.changes){alert('이 거래처에 새 주문이 등록되어 삭제하지 않았습니다. 숨김 처리를 이용하세요.');renderCusts(_custPg);return;}
  if(r.ok)loadCust();
};

// ============================================================
// 생산재고
// 현재고(stock_moves의 합) − 미배달 주문 = 남는 것. 마이너스면 그만큼 더 만들어야 합니다.
// 배달 완료 처리하면 재고에서 자동으로 빠집니다. (DB의 stock_sync_po)
// ============================================================
const fQ=(q,u)=>{const n=Math.round((Number(q)||0)*1000)/1000;return n.toLocaleString('en-CA',{maximumFractionDigits:3})+(u||'');};
// 판매 단위. 주문할 때 고르고, 단위별 단가는 catalog.prices(JSON 글자)에 둡니다. 재고는 kg로 환산합니다. (DB의 unit_kg)
const UNITS=['400g','800g','1kg','1.5kg','1.8kg','2kg','3kg','4kg','5kg','10kg','20kg','30lb'];
const pricesOf=c=>{try{return JSON.parse(c&&c.prices||'{}')||{};}catch(e){return {};}};
const unitPrice=(c,u)=>!c?'':u?(pricesOf(c)[u]??''):(c.price>0?c.price:'');
// ===== STOCK MATH START =====
// 단위의 무게(kg). 단위가 없으면 1. (DB의 unit_kg와 같은 규칙)
function unitKg(u) { const m = /^([0-9]+(?:\.[0-9]+)?)\s*(kg|g|lb)$/i.exec(String(u || '').trim()); return m ? Number(m[1]) * { kg: 1, g: 0.001, lb: 0.45359237 }[m[2].toLowerCase()] : 1; }
// 목록(UNITS)의 순서대로. 목록에 없는 것은 그 뒤, 무게가 없는 것은 맨 뒤
const unitOrder = u => !u ? 1e9 : UNITS.includes(u) ? UNITS.indexOf(u) : 1000 + unitKg(u);
const unitSort = (a, b) => unitOrder(a) - unitOrder(b);
// 단위별 현재고(have)와 출고 예정(need)을 비교합니다. 같은 단위끼리 비교하고, 모자란 만큼은 단위 없이 등록된 재고(kg)로 채웁니다.
// 돌려주는 값: short = 더 만들어야 할 단위별 개수, make = 그 무게(kg)
function stockShort(have, need) {
  const r3 = n => Math.round(n * 1000) / 1000, short = {}; let make = 0, bulk = Math.max((have[''] || 0) - (need[''] || 0), 0);
  for (const u of Object.keys(need).sort(unitSort)) {
    let s = r3((need[u] || 0) - (have[u] || 0)); if (!(s > 0)) continue;
    if (u && bulk > 0) { const c = Math.min(bulk / unitKg(u), s); bulk -= c * unitKg(u); s = r3(s - c); if (s > 0) s = Math.ceil(s); }
    if (s > 0) { short[u] = s; make += s * unitKg(u); }
  }
  return { short, make: r3(make) };
}
// ===== STOCK MATH END =====
// 무게별 개수를 글자로. 예: '400g 5개, 1kg 3개' (무게가 없는 것은 수량 그대로)
const packText=(m,unit)=>Object.keys(m||{}).filter(u=>m[u]).sort(unitSort).map(u=>u?u+' '+fQ(m[u])+'개':fQ(m[u],unit)).join(', ');
// 무게별로 한 줄씩. 합계는 표시하지 않습니다. (무게가 다르면 서로 바꿔 쓸 수 없으므로)
const packLines=(m,unit)=>{const k=Object.keys(m||{}).filter(u=>m[u]).sort(unitSort);return k.length?`<div class="wl">${k.map(u=>`<span>${esc(u||(unit?'무게 미지정':''))}</span><b>${esc(u?fQ(m[u])+'개':fQ(m[u],unit))}</b>`).join('')}</div>`:'-';};
const byUnit=c=>(c.unit==='kg'&&!(c.price>0))||[...Object.keys(c.haveU),...Object.keys(c.needU)].some(u=>u);
async function loadStock(search){
  const p=[];let w='1=1';if(search){w='LOWER(c.name) LIKE LOWER(?)';p.push('%'+search+'%');}
  const [r,mv,rs]=await Promise.all([apiQuery(`SELECT c.* FROM catalog c WHERE ${w} ORDER BY c.name`,p),
    apiQuery("SELECT catalog_id as id,COALESCE(unit,'') as u,SUM(unit_qty) as q,SUM(qty) as kg,COUNT(*) as n FROM stock_moves GROUP BY catalog_id,COALESCE(unit,'')"),
    apiQuery("SELECT pi.catalog_id as id,COALESCE(pi.unit,'') as u,SUM(pi.qty) as q,SUM(pi.stock_qty) as kg FROM po_items pi JOIN purchase_orders po ON po.id=pi.po_id WHERE pi.catalog_id IS NOT NULL AND COALESCE(po.delivered,0)=0 AND "+ACT_PO_A+" GROUP BY pi.catalog_id,COALESCE(pi.unit,'')")]);
  const r3=n=>Math.round(n*1000)/1000,by={};const at=id=>by[id]=by[id]||{haveU:{},needU:{},on_hand:0,reserved:0,moves:0};
  for(const m of mv.data||[]){const x=at(m.id);x.haveU[m.u]=r3(Number(m.q));x.on_hand=r3(x.on_hand+Number(m.kg));x.moves+=Number(m.n);}
  for(const m of rs.data||[]){const x=at(m.id);x.needU[m.u]=r3(Number(m.q));x.reserved=r3(x.reserved+Number(m.kg));}
  return (r.data||[]).map(c=>{const x=at(c.id);return {...c,...x,...stockShort(x.haveU,x.needU),free:r3(x.on_hand-x.reserved)};});
}
async function loadCatalog(){destroyCharts();$('#hd').innerText='생산재고';
  $('#hdAct').innerHTML=`<button class="btn" onclick="addCatalog()">제품 추가</button>`;
  $('#ct').innerHTML=`<div class="info-box">생산한 수량은 [생산 입고]에서 무게별로 등록합니다. 현재고와 미배달 주문을 무게별로 비교하여 부족 수량을 표시하며, 배달 완료 처리 시 재고가 자동으로 차감됩니다.</div>
    <div class="filter-bar"><div class="seg" id="catSeg" role="group" aria-label="보기"><button data-k="list" class="${_catView==='list'?'on':''}" onclick="catView('list')">제품 목록</button><button data-k="price" class="${_catView==='price'?'on':''}" onclick="catView('price')">무게별 단가표</button></div>
      <div class="fg" style="flex:1"><input id="catSrch" aria-label="제품 검색" placeholder="제품 이름 검색" oninput="renderCatalog(1)"></div></div>
    <div id="catT"><div class="loading">불러오는 중...</div></div>`;renderCatalog();}
let _catPg=1,_catView='list';
window.catView=k=>{_catView=k;$$('#catSeg button').forEach(b=>b.classList.toggle('on',b.dataset.k===k));renderCatalog(1);};
window.renderCatalog=async(pg)=>{const box=$('#catT');if(!box)return;if(pg)_catPg=pg;
  const cs=await loadStock($('#catSrch')?.value.trim());
  const P=pageOf(cs,_catPg);_catPg=P.cur;
  if(_catView==='price'){box.innerHTML=priceGrid(P.rows)+renderPager(cs.length,P.cur,'renderCatalog');return;}
  const priceText=c=>{const v=Object.values(pricesOf(c)).map(Number),lo=Math.min(...v),hi=Math.max(...v);return v.length?(lo===hi?fC(lo):fC(lo)+' ~ '+fC(hi)):c.price>0?fC(c.price):'<span class="badge badge-orange">미등록</span>';};
  const st=c=>c.make>0?`<span class="badge badge-red">${esc(packText(c.short,c.unit))} 부족</span>`:c.moves||c.reserved?`<span class="badge badge-green">${byUnit(c)?'재고 충분':esc(fQ(c.free,c.unit))+' 가용'}</span>`:'<span class="muted">이력 없음</span>';
  const qc=(c,n,kg,m)=>byUnit(c)?packLines(m,c.unit):n?esc(fQ(kg,c.unit)):'-';
  box.innerHTML=`<table><tr><th>제품</th><th class="r">단가</th><th>HST</th><th class="r">현재고</th><th class="r">미배달 주문</th><th>상태</th><th>메모</th><th></th></tr>
    ${cs.length===0?'<tr><td colspan="8" class="empty">등록한 제품이 없습니다.</td></tr>':''}
    ${P.rows.map(c=>`<tr>
      <td class="text-bold">${esc(c.name)}</td>
      <td class="r">${priceText(c)}</td>
      <td><button class="act-btn" onclick="toggleTaxable(${c.id},${c.taxable?0:1})" title="누르면 변경되며, 이후 등록하는 주문부터 적용됩니다.">${c.taxable?'적용':'미적용'}</button></td>
      <td class="r">${qc(c,c.moves,c.on_hand,c.haveU)}</td>
      <td class="r">${qc(c,c.reserved,c.reserved,c.needU)}</td>
      <td>${st(c)}</td>
      <td>${esc(c.note||'')}</td>
      <td class="acts"><button class="act-btn pri" onclick="stockMake(${c.id})">생산 입고</button><button class="act-btn" onclick="stockLog(${c.id})">재고 기록</button><button class="act-btn" onclick="editCatalog(${c.id})">수정</button><button class="act-btn del" onclick="delCatalog(${c.id})">삭제</button></td>
    </tr>`).join('')}</table>${renderPager(cs.length,P.cur,'renderCatalog')}`;
};
// 단위별 단가표: 칸을 고치고 다음 칸으로 옮기면 바로 저장합니다. 비워 두면 '단가 미등록'이고, 주문할 때 직접 입력합니다.
const priceGrid=cs=>`<div class="hint" style="margin-bottom:8px">칸에 단가를 입력하면 자동으로 저장됩니다. 비워 둔 무게는 주문을 등록할 때 단가를 직접 입력합니다. <span id="pgMsg" class="text-green"></span></div>
  <div style="overflow-x:auto"><table class="pgrid"><tr><th>제품</th>${UNITS.map(u=>`<th class="r">${u}</th>`).join('')}</tr>
  ${cs.map(c=>{const p=pricesOf(c);return `<tr><td class="text-bold">${esc(c.name)}</td>${UNITS.map(u=>`<td><input type="number" min="0" step="0.01" value="${Number(p[u])>=0?Number(p[u]):''}" data-u="${u}" aria-label="${u} 단가" onchange="setUnitPrice(${c.id},this)"></td>`).join('')}</tr>`;}).join('')||`<tr><td colspan="${UNITS.length+1}" class="empty">등록한 제품이 없습니다.</td></tr>`}</table></div>`;
let _pgQ=Promise.resolve(); // 같은 제품의 칸을 연달아 고쳐도 순서대로 저장합니다.
window.setUnitPrice=(id,el)=>{const u=el.dataset.u,v=el.value.trim();if(v!==''&&!(Number(v)>=0)){el.classList.add('bad');return;}el.classList.remove('bad');
  return _pgQ=_pgQ.then(async()=>{const c=(await apiQuery("SELECT prices FROM catalog WHERE id=?",[id])).data?.[0];if(!c)return;
    const p=pricesOf(c);if(v==='')delete p[u];else p[u]=r2(v);
    const r=await apiRun("UPDATE catalog SET prices=? WHERE id=?",[JSON.stringify(p),id]);const m=$('#pgMsg');if(m)m.textContent=r&&r.ok!==false?'저장했습니다.':'';}).catch(()=>{});};
window.toggleTaxable=async(id,on)=>{const r=await apiRun("UPDATE catalog SET taxable=? WHERE id=?",[on?1:0,id]);if(r&&r.ok===false)alert(r.error);renderCatalog();};
const taxChk=on=>`<div class="fg"><label class="chk"><input type="checkbox" id="catTax" ${on?'checked':''}> HST 적용 제품</label><div class="hint">HST 과세 대상 제품만 선택하세요. 변경 사항은 이후 등록하는 주문부터 적용되며, 기존 주문에는 영향을 주지 않습니다.</div></div>`;
// 재고 등록 창: 생산 입고(make), 재고 실사 조정(set), 기타 출고(use). 무게로 파는 제품은 무게 종류마다 칸이 있고 개수(1개, 2개)를 넣습니다.
const STK={make:['생산 입고','입고 처리'],set:['재고 실사 조정','조정'],use:['기타 출고','출고 처리']};
const stockUnits=c=>byUnit(c)?[...new Set([...UNITS,...Object.keys(c.haveU),...Object.keys(c.needU)])].filter(u=>u||c.haveU['']).sort(unitSort):[''];
window.stockMake=async(id,kind='make')=>{
  const c=(await loadStock()).find(x=>x.id===id);if(!c)return;const [title,btn]=STK[kind],multi=byUnit(c);
  const val=u=>kind==='set'?(c.haveU[u]||0):kind==='make'?(c.short[u]||''):'';
  const n=(m,u)=>u?fQ(m[u]||0)+'개':fQ(m[u]||0,c.unit);
  openM(`<h3>${esc(c.name)}: ${title}</h3>
    ${multi?`<div class="hint" style="margin-bottom:10px">${kind==='set'?'실제로 세어 본 개수를 무게별로 입력하세요.':'무게별로 개수를 입력하세요. 해당 없는 무게는 비워 둡니다.'}${kind==='make'&&c.make>0?' 부족한 개수가 미리 입력되어 있으니 실제 생산한 개수로 수정하세요.':''}</div>`:''}
    <div class="wgrid ${multi?'':'one'}">${stockUnits(c).map((u,i)=>`<div class="wcard ${c.short[u]?'need':''}"><b>${esc(multi?u||'무게 미지정 (kg)':'수량'+(c.unit?` (${c.unit})`:''))}</b>
      <div class="muted">현재고 ${esc(n(c.haveU,u))}<br>미배달 ${esc(n(c.needU,u))}</div>
      <div class="stp"><button type="button" onclick="stStep(this,-1)" aria-label="${esc(u)} 줄이기">−</button><input type="number" class="stU" ${i?'':'id="stQ"'} data-u="${esc(u)}" data-have="${c.haveU[u]||0}" min="0" step="${u?1:'any'}" placeholder="0" value="${val(u)}" aria-label="${esc(u)} 개수" onkeydown="if(event.key==='Enter')saveStock(${id},'${kind}')"><button type="button" onclick="stStep(this,1)" aria-label="${esc(u)} 늘리기">+</button></div></div>`).join('')}</div>
    ${kind==='use'?'<div class="fg" style="margin-top:12px"><label>이유</label><input id="stWhy" placeholder="예: 폐기, 자가 소비"></div>':''}
    <div class="m-foot"><button class="btn gray" onclick="askClose()">취소</button><button class="btn" onclick="saveStock(${id},'${kind}')">${btn}</button></div>`,multi?'modal-lg':'');
};
window.stStep=(b,d)=>{const i=b.parentNode.querySelector('input');i.value=Math.max((parseFloat(i.value)||0)+d,0)||'';if(i.value===''&&d<0)i.value=0;};
window.saveStock=async(id,kind)=>{
  const inps=[...$$('.stU')];
  if(inps.some(i=>i.value!==''&&!(parseFloat(i.value)>=0))){showInlineErr('개수는 0 이상이어야 합니다.');return;}
  const frac=inps.find(i=>i.dataset.u&&parseFloat(i.value)!==Number(i.dataset.have)&&(parseFloat(i.value)||0)%1!==0);
  if(frac){showInlineErr(`${esc(frac.dataset.u)}: 개수는 1, 2처럼 정수로 입력하세요.`);return;}
  const rows=inps.filter(i=>kind==='set'?i.value!==''&&parseFloat(i.value)!==Number(i.dataset.have):parseFloat(i.value)>0).map(i=>({unit:i.dataset.u,qty:parseFloat(i.value)}));
  if(!rows.length){showInlineErr(kind==='set'?'변경된 수량이 없습니다.':'수량을 입력하세요.');return;}
  const r=await api.addStock(id,kind,rows,kind==='use'?($('#stWhy')?.value||''):'');
  if(!r.ok){showInlineErr(esc(r.error||'저장하지 못했습니다'));return;}
  const c=(await loadStock()).find(x=>x.id===id)||{};
  closeM();renderCatalog();
  if(r.moveIds.length)showUndo((c.name||'')+': '+(kind==='set'?'재고 조정 ':kind==='use'?'기타 출고 ':'생산 입고 ')+packText(Object.fromEntries(rows.map(x=>[x.unit,x.qty])),c.unit)+(rows.some(x=>x.qty)?'':'0개'),()=>api.deleteStockMoves(r.moveIds));
};
const STOCK_KIND={make:'생산 입고',use:'기타 출고',set:'실사 조정',sale:'배달',return:'반품 입고'};
// 재고 기록: 위에는 무게별 현황, 아래에는 언제 무엇이 몇 개 들어오고 나갔는지. 무게를 골라서 볼 수 있습니다.
let _logId=0,_logU='all';
window.stockLogPg=pg=>stockLog(_logId,pg);
window.stockLogUnit=u=>{_logU=u;stockLog(_logId,1);};
window.stockLog=async(id,pg=1)=>{if(id!==_logId)_logU='all';_logId=id;
  const c=(await loadStock()).find(x=>x.id===id);if(!c)return;const multi=byUnit(c),all=_logU==='all'?1:0,u0=all?'':_logU;
  const ms=(await apiQuery("SELECT m.*,cu.name AS cn,COALESCE(po.order_no,(SELECT r.order_no FROM purchase_orders r WHERE r.id=po.ref_po_id)) AS ono FROM stock_moves m LEFT JOIN purchase_orders po ON po.id=m.po_id LEFT JOIN customers cu ON cu.id=po.customer_id WHERE m.catalog_id=? AND (?=1 OR COALESCE(m.unit,'')=?) ORDER BY m.id DESC LIMIT 10 OFFSET ?",[id,all,u0,(pg-1)*10])).data||[];
  const mtot=(await apiQuery("SELECT COUNT(*) as c FROM stock_moves WHERE catalog_id=? AND (?=1 OR COALESCE(unit,'')=?)",[id,all,u0])).data?.[0]?.c||0;
  const used=stockUnits(c).filter(u=>c.haveU[u]||c.needU[u]),n=(m,u)=>m[u]?esc(u?fQ(m[u])+'개':fQ(m[u],c.unit)):'-',label=u=>esc(u||(multi?'무게 미지정':'수량'));
  const opts=[...new Set([...stockUnits(c),''])].filter(u=>u||c.haveU['']!==undefined);
  openM(`<h3>${esc(c.name)} 재고 기록</h3>
    <table class="plain"><tr><th>${multi?'무게':''}</th><th class="r">현재고</th><th class="r">미배달 주문</th><th class="r">부족</th></tr>
      ${used.map(u=>`<tr><td class="text-bold">${label(u)}</td><td class="r text-bold">${n(c.haveU,u)}</td><td class="r">${n(c.needU,u)}</td><td class="r">${c.short[u]?`<b class="text-red">${n(c.short,u)}</b>`:'-'}</td></tr>`).join('')||'<tr><td colspan="4" class="empty">현재고와 미배달 주문이 없습니다.</td></tr>'}</table>
    <div style="display:flex;gap:8px;margin:14px 0;align-items:center"><button class="btn" onclick="stockMake(${id})">생산 입고</button><button class="btn gray" onclick="stockMake(${id},'set')">재고 실사 조정</button><button class="btn gray" onclick="stockMake(${id},'use')">기타 출고</button>
      ${multi?`<select id="logU" aria-label="무게별로 보기" style="margin-left:auto;width:auto" onchange="stockLogUnit(this.value)"><option value="all">전체 무게</option>${opts.map(u=>`<option value="${esc(u)}" ${!all&&u===_logU?'selected':''}>${label(u)}</option>`).join('')}</select>`:''}</div>
    <table><tr><th>날짜</th><th>내용</th>${multi?'<th>무게</th>':''}<th class="r">수량</th></tr>
      ${ms.length?ms.map(m=>`<tr><td>${esc(fTime(m.created_at))}</td><td>${esc(STOCK_KIND[m.kind]||m.kind)}${m.po_id?` · 주문 ${m.ono} ${esc(m.cn||'')}`:''}${m.note?` · ${esc(m.note)}`:''}</td>${multi?`<td>${label(m.unit)}</td>`:''}<td class="r text-bold">${m.qty>0?'+':'−'}${esc(m.unit?fQ(Math.abs(m.unit_qty))+'개':fQ(Math.abs(m.qty),c.unit))}</td></tr>`).join(''):`<tr><td colspan="4" class="empty">아직 기록이 없습니다.</td></tr>`}</table>${renderPager(mtot,pg,'stockLogPg',10)}
    <div class="m-foot"><button class="btn gray" onclick="askClose()">닫기</button></div>`,'modal-lg',true);
};

const catForm=c=>{const p=pricesOf(c);return `<div class="fg"><label>제품 이름 *</label><input id="catN" value="${esc(c?c.name:'')}"></div>
  <div class="fg"><label>무게별 단가 ($)</label><div class="ugrid">${UNITS.map(u=>`<label>${u}<input type="number" class="catUP" data-u="${u}" min="0" step="0.01" value="${Number(p[u])>=0?Number(p[u]):''}"></label>`).join('')}</div><div class="hint">판매하는 무게만 입력하세요. 비워 둔 무게는 주문을 등록할 때 단가를 직접 입력합니다.</div></div>
  <div class="fg"><label>기본 단가 ($, 무게로 나누지 않는 제품만)</label><input type="number" id="catP" value="${c&&c.price>0?c.price:''}" step="0.01" min="0" style="max-width:200px"></div>
  ${taxChk(!!(c&&c.taxable))}<div class="fg"><label>메모</label><textarea id="catNote">${esc(c?c.note:'')}</textarea></div>`;};
const catVals=old=>{const p={};$$('.catUP').forEach(i=>{if(i.value!==''&&Number(i.value)>=0)p[i.dataset.u]=r2(i.value);});const price=parseFloat($('#catP').value)||0;
  return [$('#catN').value.trim(),price,$('#catNote').value,price>0?(old||''):'kg',$('#catTax').checked?1:0,JSON.stringify(p)];};
const catOk=()=>validate([{id:'catN',label:'제품 이름',type:'required'}])&&(!(Number($('#catP').value)<0)&&![...$$('.catUP')].some(i=>Number(i.value)<0)||(showInlineErr('단가는 0 이상이어야 합니다.'),false));
window.addCatalog=()=>openM(`<h3>제품 추가</h3>${catForm(null)}
  <div style="text-align:right;margin-top:16px"><button class="btn gray" onclick="askClose()" style="margin-right:8px">취소</button><button class="btn" onclick="saveCatalog()">저장</button></div>`);

window.saveCatalog=async()=>{
  if(!catOk())return;
  const r=await apiRun("INSERT INTO catalog (name,price,note,unit,taxable,prices) VALUES (?,?,?,?,?,?)",catVals());
  if(r&&r.ok===false)return; // 저장하지 못하면 창을 닫지 않습니다. (입력한 내용 유지)
  closeM();renderCatalog();
};

window.editCatalog=async(id)=>{
  const c=(await apiQuery("SELECT * FROM catalog WHERE id=?",[id])).data[0];
  openM(`<h3>제품 수정</h3>${catForm(c)}<input type="hidden" id="editVer" value="${c.row_version??''}"><input type="hidden" id="catOldU" value="${esc(c.unit||'')}">
    <div style="text-align:right;margin-top:16px"><button class="btn gray" onclick="askClose()" style="margin-right:8px">취소</button><button class="btn" onclick="updateCatalog(${id})">저장</button></div>`);
};

window.updateCatalog=async(id)=>{
  if(!catOk())return;
  const ver=$('#editVer')?.value,v=catVals($('#catOldU').value);
  const r=ver?await apiRun("UPDATE catalog SET name=?,price=?,note=?,unit=?,taxable=?,prices=? WHERE id=? AND row_version=?",[...v,id,ver])
    :await apiRun("UPDATE catalog SET name=?,price=?,note=?,unit=?,taxable=?,prices=? WHERE id=?",[...v,id]);
  if(r.ok===false)return;
  if(!r.changes){showInlineErr(CONFLICT_MSG);return;}
  closeM();renderCatalog();
};
window.delCatalog=async(id)=>{if(!confirm('이 제품을 삭제하시겠습니까? (기존 주문의 제품명과 단가는 그대로 유지됩니다)\n(삭제 후 15일 동안 백업 · 연결의 변경 기록에서 복원할 수 있습니다)'))return;await apiRun("DELETE FROM catalog WHERE id=?",[id]);renderCatalog();};

let _poPg=1;let _poSort='date_desc';let _poUndeliv=false;let _poProds=[];let _poItems=[];
// ============================================================
// 주문: 왼쪽 목록에서 선택하면 오른쪽에 자세한 내용과 입금 버튼이 나옵니다.
// ============================================================
let _poSel=null;
async function loadPO(){destroyCharts();$('#hd').innerText='주문';
  const gm=(await apiQuery("SELECT gmap_api_key,store_lat FROM company_info WHERE id=1")).data[0];
  $('#hdAct').innerHTML=`${gm&&gm.gmap_api_key&&gm.store_lat?`<button class="btn gray" onclick="openDeliveryOptimizer()">배달 경로 최적화</button>`:''}<button class="btn" onclick="createPO()">새 주문</button>`;
  $('#ct').innerHTML=`<div class="md"><div class="md-l">
    <div class="filter-bar">
      <div class="fg"><label>시작일</label><input type="date" max="9999-12-31" id="poFrom" value="${_f.po.from}" onchange="refreshPO(1)"></div>
      <div class="fg"><label>종료일</label><input type="date" max="9999-12-31" id="poTo" value="${_f.po.to}" onchange="refreshPO(1)"></div>
      <div class="fg" style="flex:1"><label>검색</label><input id="poSrch" placeholder="이름, 전화, 주문 번호" value="${esc(_f.po.sr)}" autocomplete="off" oninput="poSearch()"></div>
      <div class="fg"><label>정렬</label><select id="poSortSel" onchange="_poSort=this.value;refreshPO(1)">
        ${[['date_desc','주문일 최신 순'],['date_asc','주문일 오래된 순'],['del_asc','배달일 빠른 순'],['del_desc','배달일 늦은 순']].map(([k,l])=>`<option value="${k}"${_poSort===k?' selected':''}>${l}</option>`).join('')}
      </select></div>
      <button class="btn ${_poUndeliv?'':'gray'}" id="poUndelBtn" onclick="_poUndeliv=!_poUndeliv;this.className='btn '+(_poUndeliv?'':'gray');refreshPO(1)">미배달만</button>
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
  // [미배달만]은 날짜와 상관없이 배달해야 하는 주문을 모두 표시합니다.
  let w=_poUndeliv?"1=1":"po.order_date>=? AND po.order_date<=?",p=_poUndeliv?[]:[from,to];
  if(sr){const no=/^#?\d{1,9}$/.test(sr)?Number(sr.replace('#','')):0;
    w+=" AND (LOWER(c.name) LIKE LOWER(?) OR c.phone LIKE ? OR "+PHONE_D+" LIKE ? OR po.order_no=? OR po.ref_po_id IN (SELECT r.id FROM purchase_orders r WHERE r.order_no=?))";p.push('%'+sr+'%','%'+sr+'%',phoneQ(sr),no,no);}
  if(_poUndeliv){w+=" AND COALESCE(po.delivered,0)=0 AND "+ACT_PO_A;}
  const sortMap={date_desc:'po.order_date DESC,po.id DESC',date_asc:'po.order_date ASC,po.id ASC',del_asc:"CASE WHEN po.delivery_date='' OR po.delivery_date IS NULL THEN 1 ELSE 0 END,po.delivery_date ASC,po.id ASC",del_desc:"CASE WHEN po.delivery_date='' OR po.delivery_date IS NULL THEN 1 ELSE 0 END,po.delivery_date DESC,po.id DESC"};
  const orderBy=sortMap[_poSort]||sortMap.date_desc;
  const sm=(await apiQuery(`SELECT COALESCE(SUM(po.total-po.tax_hst),0) as t,COALESCE(SUM(po.tax_hst),0) as h,COALESCE(SUM(CASE WHEN po.kind='refund' THEN 0 ELSE 1 END),0) as n,COALESCE(SUM(CASE WHEN po.kind='refund' THEN po.total-po.tax_hst ELSE 0 END),0) as rf FROM purchase_orders po LEFT JOIN customers c ON po.customer_id=c.id WHERE ${w} AND ${ACT_PO_A}`,p)).data[0]||{t:0,h:0,n:0};
  // 환불은 원래 주문 줄에 표시합니다. 원래 주문이 조회 기간에 없을 때만 따로 한 줄로 표시합니다. (그래야 목록과 위의 합계가 맞습니다)
  if(!_poUndeliv){w+=" AND (COALESCE(po.kind,'sale')<>'refund' OR NOT EXISTS (SELECT 1 FROM purchase_orders o WHERE o.id=po.ref_po_id AND o.order_date>=? AND o.order_date<=?))";p.push(from,to);}
  const tot=(await apiQuery(`SELECT COUNT(*) as cnt FROM purchase_orders po LEFT JOIN customers c ON po.customer_id=c.id WHERE ${w}`,p)).data[0]?.cnt||0;
  const off=(_poPg-1)*PG;
  const pos=(await apiQuery(`SELECT po.*,COALESCE(po.order_no,(SELECT r.order_no FROM purchase_orders r WHERE r.id=po.ref_po_id)) AS ono,c.name as cn FROM purchase_orders po LEFT JOIN customers c ON po.customer_id=c.id WHERE ${w} ORDER BY ${orderBy} LIMIT ${PG} OFFSET ${off}`,p)).data||[];
  const poIds=pos.map(po=>po.id);
  const itemsByPo={},rfBy={};
  if(poIds.length>0){
    const allItems=(await apiQuery(`SELECT pi.po_id,pi.product_name,pi.qty FROM po_items pi WHERE pi.po_id IN (${poIds.join(',')}) ORDER BY pi.id`,[])).data;
    for(const it of allItems)(itemsByPo[it.po_id]=itemsByPo[it.po_id]||[]).push(it);
    for(const x of (await apiQuery(`SELECT po.ref_po_id as rid,SUM(po.total) as t,MAX(po.order_date) as d FROM purchase_orders po WHERE po.ref_po_id IN (${poIds.join(',')}) GROUP BY po.ref_po_id`)).data||[])rfBy[x.rid]=x;
  }
  if(!$('#poT'))return;
  _poRows=poIds;
  if(!poIds.includes(_poSel))_poSel=poIds[0]||null;
  const st=(l,v)=>`<span>${l} <b>${v}</b></span>`;
  $('#poT').innerHTML=`<div class="sumline">${st('주문',fN(sm.n)+'건')}${st('매출',fC(sm.t))}${st('매출 HST',fC(sm.h))}${sm.rf<0?st('환불 (매출에서 차감됨)',fC(sm.rf)):''}</div>
    <table class="list" id="poList"><tr><th>번호</th><th>주문일</th><th>배달일</th><th>거래처</th><th>품목</th><th class="r">합계</th><th class="r">잔액</th><th>배달</th></tr>
    ${pos.map(po=>{const off=po.payment_status==='Cancelled'||['canceled','cancelled','rejected','missed'].includes(po.order_status||'');
      const rem=Math.max(Math.round((po.total-(po.paid_amount||0))*100)/100,0);const dlv=po.delivered?1:0;const rf=po.kind==='refund';
      const back=rfBy[po.id],left=back?Math.round((po.total+back.t)*100)/100:0,full=!!back&&left<0.005;
      const items=(itemsByPo[po.id]||[]).map(it=>`${esc(it.product_name)} ${esc(fQ(it.qty))}`).join(', ');
      return `<tr data-id="${po.id}" class="${po.id===_poSel?'sel':''}${off||full?' off':''}" onclick="selectPO(${po.id})">
        <td class="muted no">${rf?`<span title="주문 ${po.ono}의 환불">↳ ${po.ono}</span>`:po.ono}</td><td>${esc(po.order_date)}</td><td>${esc(po.delivery_date||'-')}</td><td class="text-bold">${po.customer_id&&po.cn?`<a href="#" class="cn" title="이 거래처로 새 주문 등록" onclick="event.preventDefault();event.stopPropagation();createPO(${po.customer_id})">${esc(po.cn)}</a>`:'-'}</td>
        <td class="ell">${items||'-'}</td><td class="r text-bold">${back&&!full?`<s class="muted">${fC(po.total)}</s><br>${fC(left)}`:fC(po.total)}</td>
        <td class="r">${rf?'<span class="badge badge-orange">환불</span>':off?'<span class="badge badge-dark">취소됨</span>':back?`<span class="badge badge-orange">${full?'환불':'일부 환불'}</span><div class="muted">${esc(back.d)}</div>${rem>0?`<b class="text-red">${fC(rem)}</b>`:''}`:rem>0?`<b class="text-red">${fC(rem)}</b>`:'<span class="muted">완료</span>'}</td>
        <td>${off||rf?'':`<button class="act-btn ${dlv?'done':''}" onclick="event.stopPropagation();toggleDelivered(${po.id},${dlv})" title="${dlv?'누르면 배달 완료를 취소합니다.':'누르면 배달 완료로 처리합니다.'}">${dlv?'✓ 배달 완료':'미배달'}</button>`}</td></tr>`;}).join('')
      ||`<tr><td colspan="8" class="empty">${sr&&!_poUndeliv?'해당 기간에 검색 결과가 없습니다. 시작일을 조정해 보세요.':'주문이 없습니다.'}</td></tr>`}</table>${renderPager(tot,_poPg,'refreshPO')}`;
  renderPoSide();
};
window.selectPO=id=>{_poSel=id;$$('#poList tr').forEach(t=>t.classList.toggle('sel',Number(t.dataset.id)===id));renderPoSide();};
// 위아래 화살표로 주문을 선택합니다. (입력 칸이나 창이 열려 있을 때는 제외)
document.addEventListener('keydown',e=>{
  if(_curPage!=='po'||!['ArrowUp','ArrowDown'].includes(e.key)||$('#mod').style.display==='flex'||/^(INPUT|SELECT|TEXTAREA)$/.test(document.activeElement?.tagName||''))return;
  const i=_poRows.indexOf(_poSel),n=_poRows[i+(e.key==='ArrowDown'?1:-1)];if(!n)return;
  e.preventDefault();selectPO(n);document.querySelector(`#poList tr[data-id="${n}"]`)?.scrollIntoView({block:'nearest'});
});
async function renderPoSide(){const box=$('#poSide');if(!box)return;const id=_poSel;
  if(!id){box.innerHTML='<p class="empty">주문을 선택하면 상세 내역이 표시됩니다.</p>';return;}
  const h=await poDetailHtml(id);if(_poSel===id&&$('#poSide'))$('#poSide').innerHTML=h||'<p class="empty">주문을 찾지 못했습니다.</p>';}
// 입금 버튼 3개: 누르면 잔액 전액을 당일 날짜로 기록합니다.
const PAY_METHODS=['현금','이체','체크'];
const payBtns=(id,rem)=>`<div class="pay3">${PAY_METHODS.map((m,i)=>`<button class="btn ${['','navy','navy'][i]}" onclick="quickPay(${id},'${m}',${rem})">${m} 수금</button>`).join('')}</div>`;
async function poDetailHtml(id){
  const po=(await apiQuery("SELECT po.*,COALESCE(po.order_no,(SELECT r.order_no FROM purchase_orders r WHERE r.id=po.ref_po_id)) AS ono,(SELECT MAX(x.order_no) FROM purchase_orders x) AS last_no,c.name as cn,c.phone as cph,c.address as caddr,c.note as cnote FROM purchase_orders po LEFT JOIN customers c ON po.customer_id=c.id WHERE po.id=?",[id])).data[0];
  if(!po)return '';
  const items=(await apiQuery("SELECT * FROM po_items WHERE po_id=? ORDER BY id",[id])).data;
  const logs=(await apiQuery("SELECT * FROM payment_log WHERE po_id=? ORDER BY date,id",[id])).data;
  const disType=po.discount_type||'$',discAmt=disType==='%'?(po.subtotal*po.discount/100):po.discount;
  const rem=Math.max(Math.round((po.total-(po.paid_amount||0))*100)/100,0),cancelled=po.payment_status==='Cancelled';
  const row=(l,v,c)=>`<div class="kvrow ${c||''}"><span>${l}</span><b>${v}</b></div>`;
  if(po.kind==='refund')return `<div class="muted">주문 ${po.ono} 환불 · 날짜 ${esc(po.order_date)}</div><h2>${esc(po.cn||'(거래처 없음)')}</h2>
    <div class="info-box warn">주문 <a href="#" onclick="event.preventDefault();viewPO(${po.ref_po_id})">${po.ono}</a>의 환불 내역입니다. 매출과 매출 HST에서 차감됩니다.</div>
    ${po.note?`<div class="info-box">이유: ${esc(po.note)}</div>`:''}
    <div>${items.map(it=>row(`${esc(it.product_name)} <em>${it.ref_item_id?esc(fQ(-it.qty))+' × '+fC(it.price):''}</em>`,fC(it.total))).join('')}
      ${po.discount<0?row('할인 차감',fC(-po.discount)):''}${po.delivery_fee<0?row('배달비',fC(po.delivery_fee)):''}${po.tax_hst<0?row('HST',fC(po.tax_hst)):''}${row('환불 합계',fC(po.total),'strong')}
      ${logs.map(l=>row(`${esc(l.date)} <em>${esc(l.note||'')}</em>`,fC(-l.amount))).join('')}</div>
    ${po.restock?'<div class="muted">반품된 제품을 재고에 입고 처리했습니다.</div>':''}
    <div class="side-foot"><button class="btn gray del" onclick="delRefund(${id})">환불 기록 삭제</button></div>`;
  const rfs=(await apiQuery("SELECT id,order_date,total,note FROM purchase_orders WHERE ref_po_id=? ORDER BY id",[id])).data||[];
  return `<div class="muted">주문 ${po.ono} · 주문일 ${esc(po.order_date)} · 배달 예정일 ${esc(po.delivery_date||'미정')} ${esc(po.delivery_time||'')}${po.order_source?' · '+esc(po.order_source):''}</div>
    <h2>${esc(po.cn||'(거래처 없음)')}</h2>
    <div>${esc(po.cph||'전화 없음')}<br>${esc(po.caddr||'주소 없음')}</div>
    ${po.delivery_address&&po.delivery_address!==po.caddr?`<div class="info-box warn"><b>임시 배송 주소</b> ${esc(po.delivery_address)}</div>`:''}
    ${po.cnote?`<div class="note-box"><b>거래처 특이사항</b> ${esc(po.cnote)}</div>`:''}
    ${po.note?`<div class="info-box">주문 메모: ${esc(po.note)}</div>`:''}
    <div>${items.map(it=>row(`${esc(it.product_name)} <em>${esc(fQ(it.qty))} × ${fC(it.price)}${po.tax_hst_rate>0&&!it.taxable?' · HST 미적용':''}</em>`,fC(it.total))).join('')}
      ${po.discount>0?row(`할인${disType==='%'?' '+po.discount+'%':''}`,'−'+fC(discAmt)):''}
      ${po.delivery_fee>0?row('배달비',fC(po.delivery_fee)):''}
      ${(po.tax_hst||0)>0?row(`HST ${po.tax_hst_rate||0}%`,fC(po.tax_hst)):''}
      ${row('합계',fC(po.total),'strong')}
      ${logs.map(l=>`<div class="kvrow"><span>${esc(l.date)} ${l.refund_id?'':'입금'}${l.note?` <em>${esc(l.note)}</em>`:''}</span><b>−${fC(l.amount)} ${l.refund_id?'':`<button class="act-btn del" onclick="delPayLog(${id},${l.id})" aria-label="입금 기록 삭제" title="입금 기록 삭제">×</button>`}</b></div>`).join('')}
      ${rfs.map(x=>row(`<a href="#" onclick="event.preventDefault();viewPO(${x.id})">${esc(x.order_date)} 환불</a>${x.note?` <em>${esc(x.note)}</em>`:''}`,`<span class="text-red">${fC(x.total)}</span>`)).join('')}</div>
    ${cancelled?'<div class="info-box warn">취소된 주문입니다.</div>':`<div class="due"><span>잔액</span><b class="${rem>0?'text-red':''}">${fC(rem)}</b></div>
    ${rem>0?payBtns(id,rem)+`<button class="btn gray" onclick="togglePayStatus(${id},true)">부분 입금 · 입금일 지정</button>`:'<div class="info-box success">입금이 완료되었습니다.</div>'}`}
    ${cancelled?'':`<button class="btn gray" style="width:100%;margin-top:8px" onclick="toggleDelivered(${id},${po.delivered?1:0})">${po.delivered?'배달 완료 취소':'배달 완료 처리'}</button><button class="btn gray" style="width:100%;margin-top:8px" onclick="openRefund(${id})">환불 · 반품</button>`}
    <div class="side-foot"><button class="btn gray" onclick="genInvoice(${id})">${po.invoice_date?'인보이스 다시 출력':'인보이스 만들기'}</button><button class="btn gray" onclick="editPO(${id})">수정</button>${cancelled?`<button class="btn gray" onclick="cancelPO(${id},${po.ono},false)">취소 해제</button>`:`<button class="btn gray del" onclick="cancelPO(${id},${po.ono},true)">주문 취소</button>`}${Number(po.ono)===Number(po.last_no)&&!po.invoice_date&&!rfs.length?`<button class="btn gray del" onclick="delPO(${id},${po.ono})">삭제</button>`:''}</div>
    ${po.invoice_date?`<div class="muted">인보이스 발행일 ${esc(po.invoice_date)}</div>`:''}`;
}
window.viewPO=async(id)=>{const h=await poDetailHtml(id);if(h)openM(`<div class="po-view">${h}</div><div class="m-foot"><button class="btn gray" onclick="askClose()">닫기</button></div>`);};

// ============================================================
// 환불 · 반품: 금액은 DB 함수 refund_po가 계산합니다. 입력하는 동안에는 저장하지 않고 계산만 해서 표시합니다.
// ============================================================
let _rfTimer=null;
window.openRefund=async(id)=>{
  const po=(await apiQuery("SELECT po.id,po.order_no,po.total,po.delivered,c.name as cn FROM purchase_orders po LEFT JOIN customers c ON c.id=po.customer_id WHERE po.id=?",[id])).data[0];if(!po)return;
  const items=(await apiQuery("SELECT i.id,i.product_name,i.price,i.qty+COALESCE((SELECT SUM(r.qty) FROM po_items r WHERE r.ref_item_id=i.id),0) AS remain,CASE WHEN COALESCE(i.unit,'')='' THEN c.unit ELSE '' END AS unit FROM po_items i LEFT JOIN catalog c ON c.id=i.catalog_id WHERE i.po_id=? ORDER BY i.id",[id])).data;
  openM(`<h3>환불 · 반품: ${esc(po.cn||'')} 주문 ${po.order_no}</h3>
    ${po.delivered?'':'<div class="info-box">미배달 주문은 금액 환불만 가능합니다. 품목이나 수량을 변경하려면 이 창을 닫고 [수정]을 이용하세요.</div>'}
    <div class="seg ${po.delivered?'':'hidden'}" style="margin-bottom:14px;width:max-content" role="group"><button id="rfT1" class="on" onclick="rfMode('items')">품목 반품</button><button id="rfT2" onclick="rfMode('amount')">금액 환불</button></div>
    <div id="rfItems"><table><tr><th>제품</th><th class="r">단가</th><th class="r">반품 가능 수량</th><th>반품 수량</th></tr>
      ${items.map(i=>`<tr><td class="text-bold">${esc(i.product_name)}</td><td class="r">${fC(i.price)}</td><td class="r">${esc(fQ(i.remain,i.unit))}</td><td><input type="number" class="rfQ" data-id="${i.id}" min="0" max="${i.remain}" step="any" ${i.remain>0?'':'disabled'} style="width:110px" oninput="rfCalc()"></td></tr>`).join('')}</table>
      <label class="chk" style="display:flex;gap:6px;margin:10px 0;cursor:pointer"><input type="checkbox" id="rfStock"> 반품 제품을 재고로 입고 (재판매 가능한 경우)</label></div>
    <div id="rfAmtBox" class="hidden"><div class="fg"><label>환불 금액 ($, HST 포함)</label><input type="number" id="rfAmt" min="0" step="0.01" oninput="rfCalc()"></div></div>
    <div class="fg-row"><div class="fg"><label>날짜</label><input type="date" max="9999-12-31" id="rfDate" value="${today()}"></div><div class="fg" style="flex:2"><label>이유 (선택)</label><input id="rfNote" placeholder="예: 제품 불량, 오배송"></div></div>
    <div id="rfSum"></div>
    <div class="m-foot"><button class="btn gray" onclick="askClose()">취소</button>${PAY_METHODS.map((m,i)=>`<button class="btn ${i?'navy':''}" onclick="saveRefund(${id},'${m}')">${m} 환불</button>`).join('')}</div>
    <div class="hint" style="text-align:right">미수금이 있으면 환불액에서 우선 상계합니다. 고객 지급액이 $0.00이면 결제 수단은 기록되지 않습니다.</div>`);
  window._rf={id,no:po.order_no,mode:'items'};if(!po.delivered)rfMode('amount');
};
window.rfMode=m=>{window._rf.mode=m;$('#rfT1').classList.toggle('on',m==='items');$('#rfT2').classList.toggle('on',m!=='items');$('#rfItems').classList.toggle('hidden',m!=='items');$('#rfAmtBox').classList.toggle('hidden',m==='items');rfCalc();};
const rfData=()=>({poId:window._rf.id,date:$('#rfDate').value,note:$('#rfNote').value,restock:window._rf.mode==='items'&&$('#rfStock').checked,
  items:window._rf.mode==='items'?[...$$('.rfQ')].map(i=>({itemId:Number(i.dataset.id),qty:parseFloat(i.value)||0})).filter(i=>i.qty!==0):[],amount:window._rf.mode==='amount'?parseFloat($('#rfAmt').value)||0:0});
const rfEmpty=d=>window._rf.mode==='items'?!d.items.length:!(d.amount>0);
window.rfCalc=()=>{clearTimeout(_rfTimer);_rfTimer=setTimeout(async()=>{
  const box=$('#rfSum');if(!box)return;const d=rfData();if(rfEmpty(d)){box.innerHTML='';return;}
  const r=await api.refundPO({...d,dry:true});if(!$('#rfSum'))return;
  $('#rfSum').innerHTML=r.ok?`<div class="sale-items-total">환불 <strong>${fC(r.total)}</strong>${r.hst>0?` (HST ${fC(r.hst)} 포함)`:''}<br>${r.offset>0?`미수금 상계 ${fC(r.offset)} · `:''}고객 지급액 <strong>${fC(r.cash)}</strong></div>`:`<div class="info-box err">${esc(r.error)}</div>`;
},250);};
window.saveRefund=async(id,method)=>{
  if(!datesOk('rfDate'))return;
  const d=rfData();if(rfEmpty(d)){showInlineErr(window._rf.mode==='items'?'반품 수량을 입력하세요.':'환불 금액을 입력하세요.');return;}
  const r=await api.refundPO({...d,method});
  if(!r.ok){showInlineErr(esc(r.error||'저장하지 못했습니다'));return;}
  closeM();refreshPage();
  showUndo(`주문 ${window._rf.no}: 환불 ${fC(r.total)}을 기록했습니다.`,()=>api.deletePO(r.id));
};
window.delRefund=async(id)=>{if(!confirm('이 환불 기록을 삭제하시겠습니까? 매출과 잔액이 환불 이전으로 복원됩니다.'))return;
  const r=await api.deletePO(id);if(!r.ok){alert(r.error);return;}closeM();refreshPage();};

// cid: 주문 목록에서 거래처 이름을 눌렀을 때, 그 거래처를 미리 선택합니다.
window.createPO=async(cid)=>{
  const pre=cid?(await apiQuery("SELECT id,name,note FROM customers WHERE id=?",[cid])).data[0]:null;
  _poProds=(await apiQuery("SELECT * FROM catalog ORDER BY name")).data;
  _poItems=[{catId:'',name:'',qty:1,price:'',unit:'',taxable:0}];
  const ci=(await apiQuery("SELECT tax_hst FROM company_info WHERE id=1")).data[0]||{},extra=await poExtraHtml(null);
  openM(`<h3>새 주문</h3>
    <div class="fg"><label>거래처 *</label>
      <div style="position:relative"><input id="poCust" placeholder="거래처 이름이나 전화로 검색" autocomplete="off"><input type="hidden" id="poCustId">
      </div>
      <button type="button" class="act-btn" style="margin-top:6px" onclick="poNewCust()">신규 거래처 등록</button>
    </div>
    <div id="poNewBox" class="hidden sale-item" style="display:block">${custForm({})}
      <div style="text-align:right"><button type="button" class="btn gray" onclick="$('#poNewBox').classList.add('hidden')" style="margin-right:8px">취소</button><button type="button" class="btn" onclick="poSaveCust()">거래처 등록</button></div></div>
    <div id="poCustInfo"></div>
    <div class="fg-row"><div class="fg"><label>주문일 *</label><input type="date" max="9999-12-31" id="poDate" value="${today()}"></div><div class="fg"><label>배달 예정일</label><input type="date" max="9999-12-31" id="poDel" value=""></div></div>
    ${extra}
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
    <div style="text-align:right;margin-top:16px"><button class="btn gray" onclick="askClose()" style="margin-right:8px">취소</button><button class="btn" id="savePOBtn" onclick="savePO()">주문 등록</button></div>`,'modal-lg');

  setTimeout(setupPoCust,100);
  renderPOItems();
  if(pre)pickPoCust(pre);
};
function pickPoCust(c,quiet){$('#poCust').value=c.name;$('#poCustId').value=c.id;$('#poNewBox')?.classList.add('hidden');showCustPOSummary(c.id);if(!quiet)showCustNote(c.name,c.note);}
window.poNewCust=()=>{const v=$('#poCustId').value?'':$('#poCust').value.trim();$('#poNewBox').classList.remove('hidden');
  if(v)$(/^[\d\s()+-]+$/.test(v)?'#cuP':'#cuN').value=v;$('#cuN').focus();};
window.poSaveCust=async()=>{if(!validate([{id:'cuN',label:'이름',type:'required'}]))return false;
  const c=await registerCust();if(!c)return false;pickPoCust(c,true);return true;}; // 방금 직접 적은 특이사항은 알림으로 다시 띄우지 않습니다.

// 거래처 고르기 (이름이나 전화로 검색). 선택하면 기존 주문 요약이 나오고, 노트가 있으면 알림이 뜹니다.
function setupPoCust(){
  setupAutocomplete('poCust',async(val,limit)=>{
    const cs=(await apiQuery("SELECT c.id,c.name,c.phone,c.address,c.note FROM customers c WHERE c.active=1 AND (LOWER(c.name) LIKE LOWER(?) OR c.phone LIKE ? OR REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(COALESCE(c.phone,''),'-',''),' ',''),'(',''),')',''),'.',''),'+','') LIKE ?) ORDER BY c.name,c.id LIMIT ?",['%'+val+'%','%'+val+'%',phoneQ(val),limit])).data||[];
    if(!cs.length&&$('#poCustInfo')&&!$('#poCustId').value)$('#poCustInfo').innerHTML=`<div class="info-box warn">검색 결과가 없습니다.${$('#poNewBox')?' 처음 주문하는 거래처는 [신규 거래처 등록]을 누르세요.':''}</div>`;
    return cs.map(c=>({display:[c.name,c.phone,c.address].filter(Boolean).join(' · '),...c}));
  },c=>pickPoCust(c));
  // 이름을 고쳐 적으면 앞서 선택한 거래처를 해제합니다. (화면에 적힌 이름과 다른 거래처로 저장되지 않도록)
  $('#poCust')?.addEventListener('input',()=>{$('#poCustId').value='';$('#poCustInfo').innerHTML='';});
}
async function showCustPOSummary(id){
  const c=(await apiQuery("SELECT name,note,address FROM customers WHERE id=?",[id])).data[0];if(!c)return;
  const t=(await apiQuery("SELECT COALESCE(SUM(CASE WHEN kind='refund' THEN 0 ELSE 1 END),0) as cnt,COALESCE(SUM(total-tax_hst),0) as rev,COALESCE(SUM(CASE WHEN total>paid_amount THEN total-paid_amount ELSE 0 END),0) as due,MAX(CASE WHEN kind='refund' THEN NULL ELSE order_date END) as last FROM purchase_orders WHERE "+ACT_PO+" AND customer_id=?",[id])).data[0];
  const top=(await soldItems(ACT_PO_A+" AND po.customer_id=?",[id])).filter(x=>x.q>0).sort((a,b)=>b.q-a.q).slice(0,3);
  const topText=top.map(x=>esc(x.name)+' '+esc(fQ(x.q))).join(', ');
  const el=$('#poCustInfo');if(!el)return;
  el.innerHTML=`${c.note?`<div class="note-box"><b>거래처 특이사항</b> ${esc(c.note)}</div>`:''}
    <div class="info-box">${t.cnt?`기존 주문 ${fN(t.cnt)}번, 매출 ${fC(t.rev)}, 마지막 주문 ${esc(t.last)}`:'첫 주문입니다.'}${t.due>0.004?` · <b class="text-red">미수금 ${fC(t.due)}</b>`:''}
    ${top.length?`<br>주요 주문 품목: ${topText}`:''}</div>`;
}

window.addPOItem=()=>{_poItems.push({catId:'',name:'',qty:1,price:'',unit:'',taxable:0});renderPOItems();};
window.rmPOItem=i=>{_poItems.splice(i,1);if(!_poItems.length)_poItems=[{catId:'',name:'',qty:1,price:'',unit:'',taxable:0}];renderPOItems();};

function renderPOItems(){
  const opts=it=>_poProds.map(p=>`<option value="${p.id}" ${String(p.id)===String(it.catId)?'selected':''}>${esc(p.name)}</option>`).join('');
  const uopts=it=>{const c=_poProds.find(p=>String(p.id)===String(it.catId)),list=it.unit&&!UNITS.includes(it.unit)?[it.unit,...UNITS]:UNITS;
    return `<option value="">${c&&!(c.price>0)?'무게 선택':'무게 없음'}</option>`+list.map(u=>`<option ${u===it.unit?'selected':''}>${esc(u)}</option>`).join('');};
  let h='';_poItems.forEach((it,i)=>{
    h+=`<div class="sale-item">
      <div class="fg"><label>제품</label><select class="itCat" onchange="poItemSel(${i},this)">${!it.catId&&it.name?`<option value="">${esc(it.name)} (삭제된 제품)</option>`:'<option value="">선택하세요</option>'}${opts(it)}</select></div>
      <div class="fg" style="max-width:112px"><label>무게</label><select class="itUnit" onchange="poItemUnit(${i},this.value)" ${it.catId||it.name?'':'disabled'}>${uopts(it)}</select></div>
      <div class="fg" style="max-width:80px"><label>수량</label><input type="number" value="${it.qty}" min="0.001" step="any" title="소수 가능 (예: 0.5, 1.25)" oninput="poItemQty(${i},this.value)"></div>
      <div class="fg" style="max-width:120px"><label>단가 ($)</label><input type="number" value="${it.price}" placeholder="입력" step="0.01" min="0" oninput="poItemPrice(${i},this.value)"></div>
      <label class="chk ln-tax" title="이 품목의 HST 적용 여부입니다."><input type="checkbox" ${it.taxable===0?'':'checked'} onchange="_poItems[${i}].taxable=this.checked?1:0;calcPOTotal()"> HST</label>
      <button class="remove-btn" onclick="rmPOItem(${i})" title="품목 삭제">×</button>
    </div>`;
  });
  const area=$('#poItemsArea');if(area)area.innerHTML=h;
  calcPOTotal();
}

window.poItemSel=(i,sel)=>{
  const it=_poItems[i],pr=_poProds.find(p=>p.id==sel.value);it.catId=sel.value;it.unit='';it.name=pr?pr.name:'';it.price=unitPrice(pr,'');it.taxable=pr&&pr.taxable?1:0;
  renderPOItems();
};
// 단위를 고르면 단가표의 단가를 넣습니다. 등록하지 않은 단위는 비워 두고 직접 입력합니다.
window.poItemUnit=(i,u)=>{const it=_poItems[i],pr=_poProds.find(p=>p.id==it.catId);it.unit=u;if(pr){it.name=u?pr.name+' '+u:pr.name;it.price=unitPrice(pr,u);}renderPOItems();};
window.poItemQty=(i,v)=>{const q=Math.round((parseFloat(v)||0)*1000)/1000;_poItems[i].qty=q>0?q:0;calcPOTotal();};
window.poItemPrice=(i,v)=>{_poItems[i].price=v===''?'':parseFloat(v)||0;calcPOTotal();};

// 주문 경로 목록. 직접 입력한 경로도 다음부터 목록에 나옵니다. (docs/core.js의 ORDER_SOURCES와 같아야 합니다)
const ORDER_SOURCES = ['카카오', '인스타', '고향폰 오픈챗', '고향폰 카카오'];
// 배달 정보 입력 칸 (새 주문과 주문 수정이 같이 사용)
async function poExtraHtml(po){
  const used=((await apiQuery("SELECT DISTINCT order_source AS s FROM purchase_orders WHERE COALESCE(order_source,'')<>'' ORDER BY order_source")).data||[]).map(x=>x.s),cur=po?.order_source||'';
  return `<div class="fg-row"><div class="fg"><label>배달 시간</label><input type="time" id="poTime" value="${esc(po?po.delivery_time||'':'10:00')}"></div>
      <div class="fg"><label>배달비 ($)</label><input type="number" id="poFee" value="${po?.delivery_fee||0}" step="0.01" min="0" oninput="calcPOTotal()"></div>
      <div class="fg"><label>주문 경로</label><select id="poSrc" onchange="$('#poSrcT').classList.toggle('hidden',this.value!=='*');if(this.value==='*')$('#poSrcT').focus()"><option value="">선택 안 함</option>${[...new Set([...ORDER_SOURCES,...used,cur])].filter(Boolean).map(s=>`<option value="${esc(s)}" ${s===cur?'selected':''}>${esc(s)}</option>`).join('')}<option value="*">직접 입력</option></select><input id="poSrcT" class="hidden" style="margin-top:6px" placeholder="예: 전화"></div></div>
    <div class="fg"><label>임시 배송 주소 (이 주문만 다른 곳으로 배달할 때)</label><input id="poAddr" value="${esc(po?.delivery_address||'')}" placeholder="비워 두면 거래처 주소로 배달합니다. 거래처의 원래 주소는 바뀌지 않습니다."></div>`;
}
function calcPOTotal(){
  const disType=$('#poDisType')?.value||'$';
  const disVal=parseFloat($('#poDis')?.value)||0;
  const hstR=parseFloat($('#poHST')?.value)||0;
  let sum=0,tsum=0;_poItems.forEach(it=>{const a=r2(it.qty*(it.price||0));sum=r2(sum+a);if(it.taxable!==0)tsum=r2(tsum+a);});
  const discAmt=disType==='%'?r2(sum*disVal/100):r2(disVal);
  const net=r2(sum-discAmt);
  const fee=r2(parseFloat($('#poFee')?.value)||0);
  const hstAmt=sum?r2(r2(tsum-(discAmt-fee)*tsum/sum)*hstR/100):0; // 배달비의 HST도 과세 품목의 비율을 따릅니다.
  const total=r2(net+fee+hstAmt);
  const el=$('#poTotalArea');
  if(!el)return;
  el.innerHTML=`<div class="sale-items-total">소계 ${fC(sum)}${discAmt>0?` − 할인 ${disType==='%'?disVal+'% = ':''}${fC(discAmt)}`:''}${fee>0?` + 배달비 ${fC(fee)}`:''}${hstR>0?` + HST ${hstR}% ${fC(hstAmt)}`:''} = <strong>합계 ${fC(total)}</strong></div>`;
}

// PO 저장은 main 프로세스에서 한 트랜잭션으로 처리합니다. (electron/po-service.js)
function collectPO(id){
  return {id:id||null,customerId:$('#poCustId').value,orderDate:$('#poDate').value,deliveryDate:$('#poDel').value||'',
    discount:parseFloat($('#poDis').value)||0,discountType:$('#poDisType').value||'$',
    gstRate:0,pstRate:0,hstRate:parseFloat($('#poHST').value)||0,
    paymentMethod:$('#poPay').value,note:$('#poNote').value||'',deliveryTime:$('#poTime').value||'',deliveryFee:parseFloat($('#poFee').value)||0,orderSource:$('#poSrc').value==='*'?$('#poSrcT').value.trim():$('#poSrc').value,deliveryAddress:$('#poAddr').value.trim(),cancelled:!!$('#poCancel')?.checked,version:id?($('#editVer')?.value??null):null,
    items:_poItems.map(it=>({catId:it.catId,name:it.name,qty:it.qty,price:it.price,unit:it.unit||'',taxable:it.taxable===0?0:1}))};
}
async function submitPO(id){
  if(!validate([{id:'poDate',label:'주문일',type:'date'},...($('#poDel').value||dateBad($('#poDel'))?[{id:'poDel',label:'배달 예정일',type:'date'}]:[])]))return;
  const newC=!$('#poCustId').value&&$('#poNewBox')&&!$('#poNewBox').classList.contains('hidden')&&$('#cuN').value.trim();
  if(!$('#poCustId').value&&!newC){showInlineErr('거래처를 선택하세요. 처음 주문하는 거래처는 [신규 거래처 등록]을 누르세요.');return;}
  if(!_poItems.some(it=>it.catId||it.name)){showInlineErr('품목을 1개 이상 입력하세요.');return;}
  if(_poItems.some(it=>(it.catId||it.name)&&!(it.qty>0))){showInlineErr('수량이 입력되지 않은 품목이 있습니다. 수량을 입력하거나 품목을 삭제하세요.');return;}
  const np=_poItems.find(it=>(it.catId||it.name)&&it.price==='');
  if(np){showInlineErr(np.catId&&!np.unit?`${esc(np.name)}: 무게를 선택하세요.`:`${esc(np.name)}: 단가를 입력하세요.`);return;}
  const btn=$('#savePOBtn');if(btn)btn.disabled=true;
  try{
    if(newC&&!await poSaveCust())return; // 신규 거래처를 적어 둔 채로 [주문 등록]을 누르면 거래처부터 등록합니다.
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
  if((await apiQuery("SELECT COUNT(*) as n FROM purchase_orders WHERE ref_po_id=?",[id])).data?.[0]?.n>0){alert('환불이 등록된 주문입니다.\n수정하려면 환불 기록을 먼저 삭제하세요.');return;}
  const items=(await apiQuery("SELECT * FROM po_items WHERE po_id=? ORDER BY id",[id])).data;
  _poItems=items.map(it=>({catId:String(it.catalog_id||''),name:it.product_name,qty:it.qty,price:it.price,unit:it.unit||'',taxable:it.taxable?1:0}));
  if(!_poItems.length)_poItems=[{catId:'',name:'',qty:1,price:'',unit:'',taxable:0}];
  const dt=po.discount_type||'$',payOpts=methodOpts(po.payment_method),extra=await poExtraHtml(po);

  openM(`<h3>주문 ${po.order_no} 수정</h3><input type="hidden" id="editVer" value="${po.row_version??''}">
    ${po.invoice_date?`<div class="info-box" style="font-size:.85em">이 주문은 ${esc(po.invoice_date)}에 인보이스를 발행했습니다. 금액이나 품목을 수정하면 인보이스를 다시 발행하여 거래처에 전달하세요. (발행일은 처음 날짜로 유지됩니다)</div>`:''}
    <div class="fg"><label>거래처</label>
      <div style="position:relative"><input id="poCust" value="${esc(po.cn||'')}" autocomplete="off"><input type="hidden" id="poCustId" value="${po.customer_id||''}"></div>
    </div>
    <div id="poCustInfo"></div>
    <div class="fg-row"><div class="fg"><label>주문일</label><input type="date" max="9999-12-31" id="poDate" value="${esc(po.order_date)}"></div><div class="fg"><label>배달 예정일</label><input type="date" max="9999-12-31" id="poDel" value="${esc(po.delivery_date||'')}"></div></div>
    ${extra}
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
    <div class="fg"><label><input type="checkbox" id="poCancel" ${po.payment_status==='Cancelled'?'checked':''} style="width:auto;margin-right:6px">주문 취소 (매출과 세무 자료에서 제외)</label><div style="font-size:.8em;color:var(--text-muted)">입금 상태(미입금, 일부 입금, 입금 완료)는 입금 기록으로 자동 계산됩니다.</div></div>
    <div class="fg"><label>메모</label><input id="poNote" value="${esc(po.note)}"></div>
    <div style="text-align:right;margin-top:16px"><button class="btn gray" onclick="askClose()" style="margin-right:8px">취소</button><button class="btn" id="savePOBtn" onclick="updatePO(${id})">저장</button></div>`,'modal-lg');

  setTimeout(setupPoCust,100);
  if(po.customer_id)showCustPOSummary(po.customer_id);
  renderPOItems();
};

window.updatePO=id=>submitPO(id);

window.delPO=async(id,no)=>{if(!confirm('주문 '+no+'번을 삭제하시겠습니까? 품목과 입금 기록도 함께 삭제되고, 이 번호는 다음 주문에 다시 사용됩니다.\n(삭제 후 15일 동안 백업 · 연결의 변경 기록에서 복원할 수 있습니다)'))return;
  const r=await api.deletePO(id);if(!r.ok)alert(r.error);closeM();refreshPage();};

// 주문 취소: 번호와 내용은 남기고 매출, 미수금, 재고, 배달 목록에서 제외합니다. (중간 번호가 비지 않도록 삭제 대신 사용)
window.cancelPO=async(id,no,on)=>{if(on&&!confirm('주문 '+no+'번을 취소하시겠습니까?\n주문은 "취소됨"으로 남고 매출, 미수금, 재고에서 제외됩니다.'))return;
  const r=await api.cancelPO(id,on);if(!r.ok){alert(r.error);return;}closeM();refreshPage();
  if(on)showUndo('주문 '+no+'번을 취소했습니다.',()=>api.cancelPO(id,false));};

// Payment status management — click badge to record payment
window.toggleDelivered=async(id,cur)=>{
  await apiRun("UPDATE purchase_orders SET delivered=? WHERE id=?",[cur?0:1,id]);
  if($('#modBox .po-view')&&$('#mod').style.display==='flex')closeM();
  refreshPage();
};

window.togglePayStatus=async(id,partial)=>{
  const po=(await apiQuery("SELECT po.order_no,po.total,po.paid_amount,po.payment_status,c.name AS cname FROM purchase_orders po LEFT JOIN customers c ON c.id=po.customer_id WHERE po.id=?",[id])).data[0];
  if(!po)return;
  const cur=po.payment_status||'Unpaid';
  const paid=po.paid_amount||0;const remaining=Math.max(Math.round((po.total-paid)*100)/100,0);
  const logs=(await apiQuery("SELECT * FROM payment_log WHERE po_id=? ORDER BY date DESC,id DESC",[id])).data;
  let logHtml='';
  if(logs.length>0){
    logHtml=`<h4 style="margin:16px 0 8px;color:var(--text-muted)">입금 기록</h4>
      <table><tr><th>날짜</th><th>금액</th><th>메모</th><th></th></tr>
      ${logs.map(l=>`<tr><td>${esc(l.date)}</td><td class="text-green text-bold">${fC(l.amount)}</td><td>${esc(l.note||'-')}</td><td>${l.refund_id?'':`<button class="act-btn del" onclick="delPayLog(${id},${l.id})" title="입금 기록 삭제">×</button>`}</td></tr>`).join('')}</table>`;
  }
  const cancelled=cur==='Cancelled';
  openM(`<h3>입금 · 주문 ${po.order_no}${po.cname?` · ${esc(po.cname)}`:''}</h3>
    <div class="db-info-grid">
      <div class="db-info-item"><div class="label">합계</div><div class="value">${fC(po.total)}</div></div>
      <div class="db-info-item"><div class="label">누적 입금액</div><div class="value text-green">${fC(paid)}</div></div>
      <div class="db-info-item"><div class="label">잔액</div><div class="value text-red">${fC(remaining)}</div></div>
      <div class="db-info-item"><div class="label">상태</div><div class="value">${esc(payL(cur))}</div></div>
    </div>
    ${cancelled?'<div class="info-box warn">취소된 주문입니다. 입금을 기록해도 상태는 "취소됨"으로 남습니다.</div>':''}
    ${remaining>0?`
    ${payBtns(id,remaining)}
    <div style="font-size:.82em;color:var(--text-muted);margin:6px 0 2px">버튼을 누르면 당일 날짜로 입금 처리됩니다. 잘못 처리한 경우 화면 하단의 [취소]를 누르세요.</div>`
    :'<div class="info-box success" style="margin:10px 0">입금이 완료되었습니다.</div>'}
    <div style="margin-top:10px"><a href="#" onclick="event.preventDefault();$('#payPartial').classList.toggle('hidden');$('#payAmt').focus()">${remaining>0?'부분 입금 · 입금일 지정':'추가 입금 등록'}</a></div>
    <div id="payPartial" class="${partial?'':'hidden'}" style="margin-top:8px;padding:12px;border:1px solid var(--border);border-radius:8px">
      <div class="fg-row">
        <div class="fg"><label>입금액 ($) *</label><input type="number" id="payAmt" value="${remaining>0?remaining.toFixed(2):''}" step="0.01" min="0"></div>
        <div class="fg"><label>날짜 *</label><input type="date" max="9999-12-31" id="payDate" value="${today()}"></div>
      </div>
      <div class="fg"><label>메모 (선택)</label><input id="payNote" placeholder="예: 잔액은 다음 주 입금 예정"></div>
      <div style="display:flex;gap:8px;justify-content:flex-end">
        ${PAY_METHODS.map((m,i)=>`<button class="btn ${i?'navy':''}" onclick="applyPayment(${id},'${m}')">${m}${i?'로':'으로'} 기록</button>`).join('')}
      </div>
    </div>
    ${logHtml}
    <div style="text-align:right;margin-top:14px"><button class="btn gray" onclick="askClose()">닫기</button></div>`);
};
// 입금 메모: 받은 방법(현금/이체/체크) + 사용자가 적은 메모
const payNote=(method,note)=>[method,String(note||'').trim()].filter(Boolean).join(' · ');
// 한 번에 끝나는 입금: 잔액 전액을 당일 날짜로 기록합니다.
window.quickPay=async(id,method,amt)=>{
  // 그 사이에 다른 기기에서 입금했으면 두 번 기록하지 않습니다.
  const now=(await apiQuery("SELECT order_no,total-paid_amount as rem FROM purchase_orders WHERE id=?",[id])).data?.[0];
  if(!now||Math.abs(now.rem-amt)>0.004){alert(now?`잔액이 ${fC(Math.max(now.rem,0))}(으)로 변경되었습니다. 다른 기기에서 먼저 처리했을 수 있습니다.\n확인한 뒤 다시 처리하세요.`:'주문을 찾지 못했습니다. (다른 기기에서 삭제되었을 수 있습니다)');closeM();refreshPage();return;}
  const r=await api.addPayment(id,amt,today(),payNote(method,''));
  if(!r.ok){showInlineErr(esc(r.error||'처리하지 못했습니다'));return;}
  closeM();refreshPage();
  showUndo(`주문 ${now.order_no}: ${method} ${fC(amt)}을 기록했습니다.`,()=>api.deletePayment(id,r.logId));
};
window.applyPayment=async(id,method)=>{
  const amt=parseFloat($('#payAmt').value)||0;
  if(amt<=0){showInlineErr('입금액을 입력하세요.');return;}
  const date=$('#payDate').value;
  if(!datesOk('payDate'))return;
  if(!date){showInlineErr('날짜를 입력하세요.');return;}
  // 남은 금액보다 많이 입력하면 한 번 더 확인합니다. (자릿수를 잘못 쳤을 때를 막기 위해)
  const po=(await apiQuery("SELECT order_no,total,paid_amount FROM purchase_orders WHERE id=?",[id])).data[0];
  if(po){const remain=Math.round(((po.total||0)-(po.paid_amount||0))*100)/100;
    if(amt-remain>0.004&&!confirm(remain>0?`잔액은 ${fC(remain)}인데 ${fC(amt)}를 입력했습니다.\n${fC(Math.round((amt-remain)*100)/100)}가 초과 입금으로 기록됩니다. 저장하시겠습니까?`:`이미 입금이 완료된 주문입니다. ${fC(amt)}를 추가로 등록하시겠습니까?`))return;}
  const r=await api.addPayment(id,amt,date,payNote(method,$('#payNote').value));
  if(!r.ok){showInlineErr(esc(r.error||'처리하지 못했습니다'));return;}
  closeM();refreshPage();
  showUndo(`주문 ${po?.order_no??''}: ${method} ${fC(amt)}을 기록했습니다.${r.remaining>0?` (잔액 ${fC(r.remaining)})`:''}`,()=>api.deletePayment(id,r.logId));
};
// 저장한 뒤 지금 보고 있는 화면을 새로 고칩니다.
function refreshPage(){const e=PAGE_TABLES[_curPage];if(e&&e[1])e[1]();}
// 방금 한 일을 되돌리는 [취소] 띠. 다음 기록을 하거나 10초가 지나면 사라집니다.
// (사라진 뒤에도 주문의 입금 기록에서 삭제할 수 있습니다)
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
  if(!confirm('이 입금 기록을 삭제하시겠습니까?\n(삭제 후 15일 동안 백업 · 연결의 변경 기록에서 복원할 수 있습니다)'))return;
  const r=await api.deletePayment(poId,logId);
  if(!r.ok){alert(r.error);return;}
  refreshPage();
  if($('#mod').style.display==='flex'){if($('#modBox .po-view'))viewPO(poId);else togglePayStatus(poId);}
};

// 인보이스 PDF (거래처에 보내는 문서라서 영어로 만듭니다. 이름은 A, B, C를 뺀 원래 이름)
window.genInvoice=async(id)=>{
  const po=(await apiQuery("SELECT po.*,COALESCE(c.base_name,c.name) as cn,c.phone as cph,c.address as caddr FROM purchase_orders po LEFT JOIN customers c ON po.customer_id=c.id WHERE po.id=?",[id])).data[0];
  if(!po)return;
  const items=(await apiQuery("SELECT pi.* FROM po_items pi WHERE pi.po_id=? ORDER BY pi.id",[id])).data;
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
      <div><div class="inv-title">INVOICE</div><div style="margin-top:5px;color:#4A556F">Invoice #${po.order_no} | Invoice Date: ${esc(issued)}${reprint?` <span style="font-size:11px">(Reprinted ${esc(reprint)})</span>`:''}
      </div></div>
      <div class="inv-company"><strong>${esc(ci.name||'My Business')}</strong><br>${esc(ci.address||'')}<br>${esc(ci.contact||'')}${ci.hst_number?`<br>GST/HST No. ${esc(ci.hst_number)}`:''}</div>
    </div>
    <div class="inv-meta">
      <div class="inv-meta-box"><div class="inv-meta-label">Bill To</div><div class="inv-meta-val">${esc(po.cn)}</div><div style="font-size:12px;color:#555;margin-top:4px">${esc(po.cph||'')}<br>${esc(po.caddr||'')}</div></div>
      <div class="inv-meta-box"><div class="inv-meta-label">Order Date</div><div class="inv-meta-val">${esc(po.order_date)}</div></div>
      <div class="inv-meta-box"><div class="inv-meta-label">Delivery Date</div><div class="inv-meta-val">${esc(po.delivery_date||'TBD')}</div>${po.delivery_address&&po.delivery_address!==po.caddr?`<div style="font-size:12px;color:#555;margin-top:4px">Deliver to: ${esc(po.delivery_address)}</div>`:''}</div>
      <div class="inv-meta-box"><div class="inv-meta-label">Payment</div><div class="inv-meta-val">${esc(po.payment_method)}</div>${ci.payment_terms?`<div style="font-size:12px;color:#555;margin-top:4px">Terms: ${esc(ci.payment_terms)}</div>`:''}</div>
    </div>
    <table>
      <tr><th>#</th><th>Product</th><th class="text-right">Qty</th><th class="text-right">Unit Price</th><th class="text-right">Subtotal</th></tr>
      ${items.map((it,i)=>`<tr><td>${i+1}</td><td>${esc(it.product_name)}${po.tax_hst>0&&!it.taxable?' <span style="color:#4A556F;font-size:11px">(no HST)</span>':''}</td><td class="text-right">${it.qty}</td><td class="text-right">${fC(it.price)}</td><td class="text-right">${fC(it.total)}</td></tr>`).join('')}
    </table>
    <div class="totals">
      <div class="totals-row"><span>Subtotal</span><span>${fC(po.subtotal)}</span></div>
      ${po.discount>0?`<div class="totals-row disc"><span>Discount${disType==='%'?' ('+po.discount+'%)':''}</span><span>−${fC(discAmt)}</span></div>`:''}
      ${po.delivery_fee>0?`<div class="totals-row"><span>Delivery Fee</span><span>${fC(po.delivery_fee)}</span></div>`:''}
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
      <div class="fg"><label>시작일</label><input type="date" max="9999-12-31" id="expFrom" value="${_f.exp.from}"></div>
      <div class="fg"><label>종료일</label><input type="date" max="9999-12-31" id="expTo" value="${_f.exp.to}"></div>
      <div class="fg" style="flex:1"><label>검색 (지출명)</label><input id="expSrch" placeholder="지출명" value="${esc(_f.exp.sr)}"></div>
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
    ${`<div class="info-box" style="font-size:.85em"><strong>컴퓨터에서 사진 선택</strong>: 영수증 사진을 선택합니다. Ctrl이나 Shift를 누른 채 클릭하면 여러 장을 한 번에 선택할 수 있고, 한 장씩 차례로 인식합니다.<br>
      휴대폰 앱에서 촬영한 영수증도 이 목록에 나타납니다. 확인 대기 목록은 휴대폰과 다른 컴퓨터에서도 이어서 확인할 수 있습니다.<br>
      인식 결과를 확인하고 저장하면 지출이 만들어지고 영수증 사진이 함께 연결됩니다. 이번 달 사용 ${usage.count} / ${usage.limit}장</div>
    <div style="display:flex;gap:8px;margin-bottom:10px"><button class="btn" onclick="aiImport()">컴퓨터에서 사진 선택 (여러 장 가능)</button><button class="btn gray" onclick="renderAiDrafts()" title="휴대폰에서 등록한 영수증을 불러옵니다">새로 고침</button></div>`}
    <div id="aiProg"></div><div id="aiRes"></div>
    <div id="aiDrafts"><div class="loading">불러오는 중...</div></div>
    <div style="text-align:right;margin-top:12px"><button class="btn gray" onclick="if(askClose()){refreshExp(1);refreshAiBadge()}">닫기</button></div>`,'modal-lg');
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
let _aiPg=1;window.aiPage=pg=>{_aiPg=pg;renderAiDrafts();};
async function renderAiDrafts(){
  const el=$('#aiDrafts');if(!el)return;
  const r=await api.aiDraftsList();
  if(!r.ok){el.innerHTML=`<div class="info-box err">${esc(r.error)}</div>`;return;}
  if(!r.drafts.length){el.innerHTML='<p style="color:var(--text-muted);text-align:center;padding:16px">확인 대기 중인 영수증이 없습니다.</p>';return;}
  const dtot=r.drafts.length,DP=pageOf(r.drafts,_aiPg,10);_aiPg=DP.cur;r.drafts=DP.rows;
  const head=`<div style="display:flex;justify-content:space-between;align-items:center;margin:4px 0 8px"><strong>확인 대기 ${dtot}건</strong><button class="btn gray" onclick="aiCancelAll()" title="확인 대기 중인 영수증의 가져오기를 모두 취소합니다">전체 가져오기 취소</button></div>`;
  for(const d of r.drafts){let it=[];try{it=JSON.parse(d.items_json||'[]')||[];}catch(e){}_aiItems[d.id]=it;}
  // 같은 가게(지출명)로 마지막에 고른 항목을 미리 채웁니다.
  // 비슷한 가게의 기존 지출로 지출명과 항목을 미리 채웁니다. (예: 'H MART #123'은 'H Mart'와 같은 가게)
  _aiSug=await loadSuggester();
  const nameOf=d=>{const n=d.name||d.merchant||'';if(n&&n!==d.merchant)return n;return _aiSug({merchant:d.merchant}).name||n;};
  const catOf=d=>_aiSug({name:nameOf(d),merchant:d.merchant}).category;
  el.innerHTML=head+r.drafts.map(d=>`<div class="card ai-card" style="margin-bottom:10px;display:flex;gap:12px;align-items:flex-start" id="aiCard${d.id}">
    <div style="width:120px;flex-shrink:0;text-align:center">${d.thumb?`<img src="${esc(d.thumb)}" style="max-width:120px;max-height:160px;border-radius:6px;cursor:pointer" onclick="api.aiDraftOpen(${d.id})">`:`<button class="btn gray" onclick="api.aiDraftOpen(${d.id})">원본 보기</button>`}
      <div style="font-size:.75em;color:var(--text-muted);word-break:break-all;margin-top:4px">${esc(d.source_name)}</div></div>
    <div style="flex:1;min-width:0">
      ${d.error?`<div class="info-box err" style="font-size:.85em">${esc(d.error)}<br>직접 입력해서 저장하거나 <button class="btn gray" style="padding:2px 10px;font-size:.95em" onclick="aiRetry(${d.id})">다시 인식</button>을 누르세요.</div>`
        :(!d.merchant&&!d.subtotal&&!d.warnings?`<div class="info-box" style="font-size:.85em">아직 인식 결과가 없습니다. (휴대폰에서 방금 등록했다면 잠시 후 새로 고침) <button class="btn gray" style="padding:2px 10px;font-size:.95em" onclick="aiRetry(${d.id})">다시 인식</button></div>`:'')}
      ${d.warnings?`<div class="info-box warn" style="font-size:.85em">${esc(d.warnings).replace(/\n/g,'<br>')}</div>`:''}
      <div class="fg-row">
        <div class="fg"><label>지출명 *</label><input id="aiN${d.id}" value="${esc(nameOf(d))}" onchange="aiNameChanged(${d.id})"></div>
        <div class="fg"><label>비용 항목 (T2125)</label><select id="aiC${d.id}">${catOptions(catOf(d))}</select></div>
        <div class="fg"><label>날짜 *</label><input type="date" max="9999-12-31" id="aiDt${d.id}" value="${esc(d.date)}"></div>
      </div>
      <div class="fg-row">
        <div class="fg"><label>금액 (세금 제외)</label><input type="number" step="0.01" id="aiA${d.id}" value="${d.subtotal}" oninput="aiTotal(${d.id})"></div>
        <div class="fg"><label>HST %</label><input type="number" step="0.01" id="aiR${d.id}" value="${d.hst_rate}" oninput="aiRecalc(${d.id})"></div>
        <div class="fg"><label>HST ($)</label><input type="number" step="0.01" id="aiT${d.id}" value="${d.tax}" oninput="aiTotal(${d.id})"></div>
      </div>
      <div style="font-size:.9em;margin:-4px 0 8px">입력 합계: <strong id="aiSum${d.id}"></strong> <span id="aiSumChk${d.id}"></span></div>
      <details class="fg"><summary style="cursor:pointer;font-size:.85em;color:var(--text-muted)">품목 <span id="aiItN${d.id}"></span> (기록용, 세금 계산에 미반영)</summary><div id="aiIt${d.id}" style="margin-top:6px"></div></details>
      <div class="fg"><label>메모</label><input id="aiNo${d.id}" value="${esc(d.merchant?'가맹점: '+d.merchant:'')}"></div>
      <div style="display:flex;gap:8px;justify-content:space-between;align-items:center">
        <span style="font-size:.85em;color:var(--text-muted)">영수증 합계: <strong id="aiRT${d.id}" data-v="${Number(d.total)||0}">${fC(d.total)}</strong></span>
        <span><button class="btn gray" onclick="aiCancel(${d.id})" title="등록한 사진과 인식 결과를 삭제합니다. 나중에 같은 사진을 다시 가져올 수 있습니다">가져오기 취소</button> <button class="btn" onclick="aiSave(${d.id})">저장</button></span>
      </div>
    </div></div>`).join('');
  if(dtot>10)el.insertAdjacentHTML('beforeend',renderPager(dtot,DP.cur,'aiPage',10));
  r.drafts.forEach(d=>{aiItemsRender(d.id);aiTotal(d.id);});
}
// HST %를 바꾸면 세전 금액에 세율을 곱해 HST 금액을 다시 계산합니다.
window.aiRecalc=id=>{
  const a=parseFloat($('#aiA'+id).value)||0,r=parseFloat($('#aiR'+id).value)||0;
  $('#aiT'+id).value=r2(a*r/100).toFixed(2);aiTotal(id);
};
// 세전 금액 + HST가 영수증 합계와 같은지 표시합니다.
window.aiTotal=id=>{
  const a=parseFloat($('#aiA'+id)?.value)||0,t=parseFloat($('#aiT'+id)?.value)||0,rt=Number($('#aiRT'+id)?.dataset.v)||0;
  const sum=r2(a+t),el=$('#aiSum'+id),ck=$('#aiSumChk'+id);if(!el)return;
  el.textContent=fC(sum);
  ck.innerHTML=!rt?'':(Math.abs(sum-rt)<0.015?'<span class="text-green">영수증 합계와 같음</span>':`<span class="text-red">영수증 합계(${fC(rt)})와 ${fC(r2(sum-rt))} 차이</span>`);
  aiItemSum(id);
};

// ---- 품목 라인 (기록용) ----
const _aiItems={};
// 소수 계산 오차(예: 1.005가 1.00499…로 저장됨) 때문에 DB와 1센트 어긋나지 않도록 아주 작은 값을 더해 반올림합니다.
const r2=n=>{const v=Number(n)||0;return Math.sign(v)*Math.round(Math.abs(v)*100+1e-6)/100;};
window.aiItemsRender=id=>{
  const box=$('#aiIt'+id);if(!box)return;
  const items=_aiItems[id]||[];
  const n=$('#aiItN'+id);if(n)n.textContent=`${items.length}줄`;
box.innerHTML=`<div style="overflow-x:auto"><table style="font-size:.85em;table-layout:fixed;width:100%"><tr><th style="width:28px">#</th><th>품목</th><th style="width:70px">수량</th><th style="width:90px">단가</th><th style="width:95px">금액</th><th style="width:40px"></th></tr>
    ${items.length===0?'<tr><td colspan="6" style="text-align:center;color:var(--text-muted)">인식된 품목이 없습니다.</td></tr>':''}
    ${items.map((it,k)=>`<tr>
      <td>${k+1}</td>
      <td><input value="${esc(it.description)}" oninput="aiItemSet(${id},${k},'description',this.value)" style="padding:4px;width:100%;box-sizing:border-box"></td>
      <td><input type="number" step="any" value="${it.qty}" oninput="aiItemSet(${id},${k},'qty',this.value)" style="padding:4px;width:100%;box-sizing:border-box"></td>
      <td><input type="number" step="0.01" id="aiU${id}_${k}" value="${it.unitPrice||0}" oninput="aiItemSet(${id},${k},'unitPrice',this.value)" style="padding:4px;width:100%;box-sizing:border-box"></td>
      <td><input type="number" step="0.01" id="aiM${id}_${k}" value="${it.amount}" oninput="aiItemSet(${id},${k},'amount',this.value)" style="padding:4px;width:100%;box-sizing:border-box"></td>
      <td><button class="act-btn del" onclick="aiItemDel(${id},${k})" title="항목 삭제 (중복 인식된 품목 등)">×</button></td>
    </tr>`).join('')}</table></div>
    <div style="display:flex;justify-content:space-between;align-items:center;margin-top:6px;font-size:.85em">
      <span id="aiItSum${id}"></span>
      <button class="act-btn" onclick="aiItemAdd(${id})">+ 품목 추가</button>
    </div>`;
  aiItemSum(id);
};
// 수량이나 단가를 바꾸면 금액을, 금액을 바꾸면 단가를 다시 계산합니다. (지출 수정 화면과 같은 규칙)
window.aiItemSet=(id,k,f,v)=>{
  const it=(_aiItems[id]||[])[k];if(!it)return;
  if(f==='description'){it.description=v;return;}
  it[f]=f==='qty'?Math.round((parseFloat(v)||0)*1000)/1000:r2(v);
  if(f!=='amount'){it.amount=r2((Number(it.qty)||0)*(Number(it.unitPrice)||0));const a=$(`#aiM${id}_${k}`);if(a)a.value=it.amount;}
  else if(it.qty){it.unitPrice=r2(it.amount/it.qty);const u=$(`#aiU${id}_${k}`);if(u)u.value=it.unitPrice;}
  aiItemSum(id);
};
window.aiItemSum=id=>{const el=$('#aiItSum'+id);if(!el)return;const l=_aiItems[id]||[],sum=r2(l.reduce((s,i)=>s+(Number(i.amount)||0),0)),diff=r2(sum-(parseFloat($('#aiA'+id)?.value)||0));
  el.innerHTML=`품목 합계 <strong>${fC(sum)}</strong>${l.length&&Math.abs(diff)>0.005?` · 세전 금액과 <span class="text-red">${fC(diff)}</span> 차이 <button class="act-btn" onclick="aiUseSum(${id})">세전 금액에 반영</button>`:''}`;};
window.aiUseSum=id=>{$('#aiA'+id).value=r2((_aiItems[id]||[]).reduce((s,i)=>s+(Number(i.amount)||0),0)).toFixed(2);aiTotal(id);aiItemSum(id);};
window.aiItemAdd=id=>{(_aiItems[id]=_aiItems[id]||[]).push({description:'',qty:1,unitPrice:0,amount:0});aiItemsRender(id);};
window.aiItemDel=(id,k)=>{(_aiItems[id]||[]).splice(k,1);aiItemsRender(id);};
let _aiSug=()=>({name:'',category:''});
window.aiNameChanged=async(id)=>{const sel=$('#aiC'+id);if(!sel||sel.value)return;const c=_aiSug({name:$('#aiN'+id)?.value,merchant:merchantOf($('#aiNo'+id)?.value)}).category;if(c&&!sel.value)sel.value=c;};
window.aiSave=async(id)=>{
  if(!datesOk('aiDt'+id))return;
  const r=await api.aiDraftSave(id,{name:$('#aiN'+id).value,category:$('#aiC'+id)?.value||'',date:$('#aiDt'+id).value,amount:$('#aiA'+id).value,hstRate:$('#aiR'+id).value,tax:$('#aiT'+id).value,note:$('#aiNo'+id).value,items:_aiItems[id]||[]});
  if(!r.ok){showInlineErr(esc(r.error));return;}
  const c=$('#aiCard'+id);if(c)c.remove();
  if(!document.querySelector('.ai-card')){_mDirty=false;renderAiDrafts();}
  refreshAiBadge();
};
window.aiCancel=async(id)=>{
  if(!confirm('이 영수증 가져오기를 취소하시겠습니까?\n등록한 사진과 인식 결과를 삭제합니다. (컴퓨터의 원본 사진은 유지됩니다)'))return;
  const r=await api.aiDraftCancel(id);
  if(!r.ok){showInlineErr(esc(r.error||'취소하지 못했습니다'));return;}
  renderAiDrafts();refreshAiBadge();
};
window.aiCancelAll=async()=>{
  if(!confirm('확인 대기 중인 영수증의 가져오기를 모두 취소하시겠습니까?'))return;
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

  $('#expT').innerHTML=`<div class="summary-row"><div class="summary-item"><div class="label">지출 합계 (HST 제외)</div><div class="value">${fC(sm.t)}</div></div><div class="summary-item"><div class="label">매입 HST</div><div class="value">${fC(sm.h)}</div></div><div class="summary-item"><div class="label">건수</div><div class="value">${fN(tot)}</div></div></div>
    <table><tr><th>날짜</th><th>지출명</th><th>항목</th><th>금액</th><th>HST</th><th>합계</th><th>메모</th><th>영수증</th><th>관리</th></tr>
    ${exps.length===0?'<tr><td colspan="9" style="text-align:center;color:var(--text-muted)">지출 내역이 없습니다.</td></tr>':''}
    ${exps.map(e=>`<tr>
      <td>${esc(e.date)}</td>
      <td class="text-bold">${esc(e.name)}${e.amount<0||e.tax_hst<0?' <span class="badge badge-green">매입 환불</span>':''}${e.item_cnt?` <button class="act-btn" onclick="viewExpItems(${e.id})" title="영수증 품목 보기">품목 ${e.item_cnt}</button>`:''}</td>
      <td style="font-size:.85em">${e.category?esc(catL(e.category)):'<span class="badge badge-orange">미분류</span>'}</td>
      <td>${fC(e.amount)}</td>
      <td>${e.tax_hst?fC(e.tax_hst):'-'}</td>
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
    ${Math.abs(sum-e.amount)>0.005?`<div class="info-box warn" style="font-size:.85em;margin-top:8px">품목 합계(${fC(sum)})와 지출 금액(${fC(e.amount)})이 다릅니다. 영수증의 할인 또는 누락된 품목이 원인일 수 있습니다.</div>`:''}
    <div style="text-align:right;margin-top:14px"><button class="btn gray" onclick="askClose()">닫기</button></div>`,'modal-lg');
};

window.openReceipt=async(rel)=>{const r=await api.openReceipt(rel);if(!r.ok)alert(r.error);};

// ---- Expense 입력/수정 (품목 라인 포함) ----
// 품목은 '무엇을 샀는지' 기록용이고, 세금은 HST 금액(영수증의 HST 총액)만 씁니다.
let _expItems=[];
let _expReceipts=[];
async function openExpenseModal(id){
  const e=id?(await apiQuery("SELECT * FROM expenses WHERE id=?",[id])).data[0]:null;
  if(id&&!e){alert('지출 내역을 찾지 못했습니다. (다른 기기에서 삭제되었을 수 있습니다)');return;}
  const ci=e?{}:((await apiQuery("SELECT tax_hst FROM company_info WHERE id=1")).data[0]||{});
  _expItems=id?(await apiQuery("SELECT description,qty,unit_price,amount,taxable,hst FROM expense_items WHERE expense_id=? ORDER BY line_no,id",[id])).data.map(i=>({...i})):[];
  _expReceipts=e&&e.receipt_path?e.receipt_path.split('|').filter(p=>p).map(p=>({path:p,filename:p.split(/[\\/]/).pop()})):[];
  const back=!!e&&(e.amount<0||e.tax_hst<0);
  const amt=e?Math.abs(e.amount):0,hst=e?Math.abs(e.tax_hst||0):0,rate=e?(e.tax_hst_rate||0):0,hstR=r2(amt*rate/100)===r2(hst)?rate:0,stdR=ci.tax_hst||0;
  const stdBtn=stdR>0?`<button type="button" class="act-btn" style="margin-top:6px" onclick="$('#expHST').value=${stdR};expRateChanged()">전액 과세 ${stdR}% 적용</button>`:'';
  openM(`<h3>${id?'지출 수정':'지출 등록'}</h3><input type="hidden" id="editVer" value="${e?(e.row_version??''):''}">
    <div class="fg"><label>거래 유형</label><select id="expBack" style="max-width:320px" onchange="calcExpTotal()"><option value="">지출</option><option value="1" ${back?'selected':''}>매입 환불 (반품 등으로 환불받은 금액)</option></select></div>
    <div class="fg-row"><div class="fg" style="flex:2"><label>지출명 *</label><input id="expN" value="${esc(e?e.name:'')}" onchange="expNameChanged()"></div>
      <div class="fg" style="flex:2"><label>비용 항목 (T2125)</label><select id="expCat">${catOptions(e?e.category||'':'')}</select></div></div>
    <div class="fg-row">
      <div class="fg"><label>금액 ($, 세금 제외) *</label><input type="number" id="expA" value="${amt||''}" step="0.01" oninput="expAmtChanged()"></div>
      <div class="fg"><label>날짜 *</label><input type="date" max="9999-12-31" id="expD" value="${esc(e?e.date:today())}"></div>
    </div>
    <div class="fg-row">
      <div class="fg"><label>HST (%)</label><input type="number" id="expHST" value="${hstR||''}" placeholder="0" step="0.01" min="0" oninput="expRateChanged()">${stdBtn}</div>
      <div class="fg"><label>HST ($)</label><input type="number" id="expHSTAmt" value="${id?Number(hst).toFixed(2):r2(amt*hstR/100).toFixed(2)}" step="0.01" min="0" oninput="expHstTyped()"><div class="hint">영수증에 표시된 HST 금액을 입력하세요. 기본 식료품처럼 HST가 없는 매입은 0으로 둡니다.</div></div>
    </div>
    <div id="expTotalArea"></div>
    <details class="fg" id="expItemsBox" ${_expItems.length?'open':''}><summary style="cursor:pointer;font-weight:bold;font-size:.9em">품목 <span id="expItemsN"></span> <span style="font-weight:normal;color:var(--text-muted)">(선택 · 기록용, 세금 계산에 미반영)</span></summary><div id="expItems" style="margin-top:6px"></div></details>
    <div class="fg"><label>메모</label><input id="expNote" value="${esc(e?e.note:'')}"></div>
    <div class="fg"><label>영수증 사진 (${_expReceipts.length}장)</label>
      <div style="display:flex;gap:8px;align-items:center">
        <input id="expReceipt" readonly value="${esc(_expReceipts.map(f=>f.filename).join(', '))}" placeholder="선택한 파일이 없습니다" style="flex:1">
        ${_expReceipts.length?`<button class="btn gray" onclick="openExpReceipts()" title="영수증 사진 열기">보기</button>`:''}
        <button class="btn" onclick="uploadExpReceipt()">사진 첨부</button>
      </div>
    </div>
    <input type="hidden" id="expReceiptPath" value="${esc(e?(e.receipt_path||''):'')}">
    <div style="text-align:right;margin-top:16px"><button class="btn gray" onclick="askClose()" style="margin-right:8px">취소</button><button class="btn" onclick="saveExpense(${id||0})">저장</button></div>`,'modal-lg');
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

// HST %나 금액을 바꾸면 HST 금액을 세전 금액 × 세율로 다시 계산합니다. HST 금액은 직접 수정할 수도 있습니다.
window.expRateChanged=()=>{
  const amt=parseFloat($('#expA')?.value)||0,r=parseFloat($('#expHST')?.value)||0;
  $('#expHSTAmt').value=r2(amt*r/100).toFixed(2);calcExpTotal();
};
// 금액을 수정하면: 세율을 정해 두었을 때만 HST를 다시 계산합니다. 직접 입력한 HST 금액은 바꾸지 않습니다.
window.expAmtChanged=()=>{if((parseFloat($('#expHST')?.value)||0)>0)expRateChanged();else calcExpTotal();};
// HST 금액을 직접 수정하면 세율은 비웁니다. (과세와 비과세가 섞인 영수증은 세율로 계산하면 틀립니다)
window.expHstTyped=()=>{$('#expHST').value='';calcExpTotal();};
window.calcExpTotal=()=>{
  const amt=parseFloat($('#expA')?.value)||0,hst=parseFloat($('#expHSTAmt')?.value)||0;
  const el=$('#expTotalArea');
  if(el)el.innerHTML=`<div class="sale-items-total" style="margin-bottom:8px">금액 ${fC(amt)}${hst>0?` + HST ${fC(hst)}`:''} = <strong>${$('#expBack')?.value?'환불 합계':'합계'} ${fC(r2(amt+hst))}</strong>${$('#expBack')?.value?'<br>지출 합계와 매입 HST에서 차감됩니다.':''}</div>`;
  expItemsSum();
};

function renderExpItems(){
  const box=$('#expItems');if(!box)return;
  const n=$('#expItemsN');if(n)n.textContent=_expItems.length?`${_expItems.length}줄`:'';
  box.innerHTML=`<div style="overflow-x:auto"><table style="font-size:.85em;table-layout:fixed;width:100%"><tr><th style="width:28px">#</th><th>품목</th><th style="width:70px">수량</th><th style="width:90px">단가</th><th style="width:95px">금액</th><th style="width:40px"></th></tr>
    ${_expItems.length?'':'<tr><td colspan="6" style="text-align:center;color:var(--text-muted)">등록된 품목이 없습니다. 필요한 경우 품목을 추가하세요.</td></tr>'}
    ${_expItems.map((it,k)=>`<tr>
      <td>${k+1}</td>
      <td><input value="${esc(it.description)}" oninput="expItemSet(${k},'description',this.value)" style="padding:4px;width:100%;box-sizing:border-box"></td>
      <td><input type="number" step="0.01" value="${it.qty}" oninput="expItemSet(${k},'qty',this.value)" style="padding:4px;width:100%;box-sizing:border-box"></td>
      <td><input type="number" step="0.01" value="${it.unit_price}" oninput="expItemSet(${k},'unit_price',this.value)" style="padding:4px;width:100%;box-sizing:border-box" id="expIU${k}"></td>
      <td><input type="number" step="0.01" value="${it.amount}" oninput="expItemSet(${k},'amount',this.value)" style="padding:4px;width:100%;box-sizing:border-box" id="expIA${k}"></td>
      <td><button class="act-btn del" onclick="expItemDel(${k})" title="품목 삭제">×</button></td>
    </tr>`).join('')}</table></div>
    <div style="display:flex;justify-content:space-between;align-items:center;margin-top:6px;font-size:.85em">
      <span id="expItemsSum"></span>
      <button class="act-btn" onclick="expItemAdd()">+ 품목 추가</button>
    </div>`;
  expItemsSum();
}
// 수량이나 단가를 바꾸면 금액을, 금액을 바꾸면 단가를 다시 계산합니다. (표를 다시 그리지 않아 입력 중 커서가 유지됩니다)
window.expItemSet=(k,f,v)=>{
  const it=_expItems[k];if(!it)return;
  if(f==='description'){it.description=v;return;}
  it[f]=f==='qty'?Math.round((parseFloat(v)||0)*1000)/1000:r2(v);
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
  el.innerHTML=`품목 합계 <strong>${fC(sum)}</strong>${Math.abs(diff)>0.005?` · 금액과 <span class="text-red">${fC(diff)}</span> 차이 (할인 또는 누락 품목) <button class="act-btn" onclick="expUseLineSum()">금액을 품목 합계로 바꾸기</button>`:' · <span class="text-green">금액과 같음</span>'}`;
}
window.expUseLineSum=()=>{$('#expA').value=r2(_expItems.reduce((s,i)=>s+(Number(i.amount)||0),0)).toFixed(2);expAmtChanged();};

// 지출명을 바꾸면, 항목이 비어 있을 때 비슷한 가게나 이름으로 마지막에 고른 항목을 채웁니다.
window.expNameChanged=async()=>{
  const sel=$('#expCat');if(!sel||sel.value)return;
  const c=(await loadSuggester())({name:$('#expN')?.value,merchant:merchantOf($('#expNote')?.value)}).category;if(c&&!sel.value)sel.value=c;
};
window.saveExpense=async(id)=>{
  if(!validate([{id:'expN',label:'지출명',type:'required'},{id:'expA',label:'금액',type:'number',min:0},{id:'expD',label:'날짜',type:'date'}]))return;
  const r=await api.saveExpense({id,name:$('#expN').value,category:$('#expCat')?.value||'',amount:$('#expA').value,date:$('#expD').value,note:$('#expNote').value,receiptPath:$('#expReceiptPath').value||'',
    gstRate:0,pstRate:0,hstRate:$('#expHST').value,hst:$('#expHSTAmt').value,refund:!!$('#expBack').value,items:_expItems,version:id?($('#editVer')?.value||null):null});
  if(!r.ok){showInlineErr(esc(r.error||'저장하지 못했습니다'));return;}
  closeM();if(_curPage==='expense')refreshExp(id?_expPg:1);else refreshPage();
};

window.delExpense=async(id)=>{if(!confirm('이 지출 내역을 삭제하시겠습니까?\n연결된 영수증 사진은 15일간 보관한 뒤 자동으로 삭제됩니다.\n(삭제 후 15일 동안 백업 · 연결의 변경 기록에서 복원할 수 있습니다)'))return;await apiRun("DELETE FROM expenses WHERE id=?",[id]);refreshExp(1);};

// ============================================================
// 거래처 분석: 거래처별 매출과 최다 주문 품목
// ============================================================
async function loadCustReport(){destroyCharts();$('#hd').innerText='거래처 분석';$('#hdAct').innerHTML='';
  const cs=(await apiQuery("SELECT id,name FROM customers ORDER BY name")).data;
  $('#ct').innerHTML=`<div class="filter-bar">
    <div class="fg" style="flex:1"><label>거래처</label><select id="crC" onchange="refreshCR()"><option value="">전체 거래처</option>${cs.map(c=>`<option value="${c.id}" ${_f.cr.cid==c.id?'selected':''}>${esc(c.name)}</option>`).join('')}</select></div>
    <div class="fg"><label>시작일</label><input type="date" max="9999-12-31" id="crF" value="${_f.cr.from}" onchange="refreshCR()"></div>
    <div class="fg"><label>종료일</label><input type="date" max="9999-12-31" id="crT" value="${_f.cr.to}" onchange="refreshCR()"></div>
  </div><div id="crBody"><div class="loading">불러오는 중...</div></div>`;refreshCR();}
window.openCustReport=id=>{_f.cr.cid=id;nav('custReport');};

let _crPg=1;
window.crPage=pg=>refreshCR(pg);
window.refreshCR=async(pg)=>{if(!$('#crBody'))return;destroyCharts();_crPg=pg||1;
  _f.cr.cid=$('#crC').value;_f.cr.from=$('#crF').value;_f.cr.to=$('#crT').value;
  const {cid,from,to}=_f.cr;
  let df=ACT_PO_A,p=[];
  if(cid){df+=' AND po.customer_id=?';p.push(cid);}
  if(from){df+=' AND po.order_date>=?';p.push(from);}
  if(to){df+=' AND po.order_date<=?';p.push(to);}
  const sum=(await apiQuery(`SELECT COALESCE(SUM(po.total-po.tax_hst),0) as r,COALESCE(SUM(po.tax_hst),0) as h,COALESCE(SUM(CASE WHEN po.total>po.paid_amount THEN po.total-po.paid_amount ELSE 0 END),0) as due,COALESCE(SUM(CASE WHEN po.kind='refund' THEN 0 ELSE 1 END),0) as c,MAX(CASE WHEN po.kind='refund' THEN NULL ELSE po.order_date END) as last FROM purchase_orders po WHERE ${df}`,p)).data[0];
  const mo=(await apiQuery(`SELECT SUBSTR(po.order_date,1,7) as m,SUM(po.total-po.tax_hst) as s FROM purchase_orders po WHERE ${df} GROUP BY SUBSTR(po.order_date,1,7) ORDER BY m DESC LIMIT 12`,p)).data.reverse();
  // 거래처별 음식 (많이 시킨 순서)
  const foods=(await soldItems(df,p)).sort((a,b)=>b.q-a.q||b.a-a.a);
  const kpi=(l,v,s,c)=>`<div class="kpi"><span class="kl">${l}</span><span class="kv ${c||''}">${v}</span><span class="ks">${s}</span></div>`;
  let body='';
  if(cid){
    const c=(await apiQuery("SELECT * FROM customers WHERE id=?",[cid])).data[0]||{};
    const P=pageOf(foods,_crPg);const top=foods.find(f=>f.q>0);const max=Math.max(1,...foods.map(f=>f.q));
    body=`<div class="kpis">${kpi('최다 주문 품목',top?esc(top.name):'-',top?`${esc(fQ(top.q))}, 주문 ${fN(top.n)}번`:'주문이 없습니다','accent sm')}${kpi('매출 (HST 제외)',fC(sum.r),'매출 HST '+fC(sum.h))}${kpi('주문',fN(sum.c)+'번',sum.last?'마지막 주문 '+esc(sum.last):'')}${kpi('미수금',fC(sum.due>0?sum.due:0),'해당 기간 기준',sum.due>0.004?'owed':'')}</div>
      <section class="panel" style="margin-bottom:16px"><h3>${esc(c.name||'')}</h3><div>${esc(c.phone||'전화 없음')} · ${esc(c.address||'주소 없음')}</div>${c.note?`<div class="note-box" style="margin-top:10px"><b>특이사항</b> ${esc(c.note)}</div>`:''}</section>
      <div class="g11"><section class="panel"><h3>주문 품목</h3>${foods.length?`<table class="plain"><tr><th>품목</th><th class="r">수량</th><th class="r">주문 횟수</th><th class="r">매출</th></tr>${P.rows.map(f=>`<tr><td class="text-bold">${esc(f.name)}<div class="mini-bar"><i style="width:${Math.max(Math.round(f.q/max*100),0)}%"></i></div></td><td class="r">${esc(fQ(f.q))}</td><td class="r">${fN(f.n)}</td><td class="r">${fC(f.a)}</td></tr>`).join('')}</table>${foods.length>PG?renderPager(foods.length,P.cur,'crPage'):''}`:'<p class="empty">주문이 없습니다.</p>'}</section>
      <section class="panel"><h3>월별 매출</h3><div style="height:240px"><canvas id="chCL"></canvas></div></section></div>`;
  }else{
    const rows=(await apiQuery(`SELECT c.id,c.name,SUM(po.total-po.tax_hst) as r,SUM(po.tax_hst) as h,SUM(CASE WHEN po.total>po.paid_amount THEN po.total-po.paid_amount ELSE 0 END) as due,SUM(CASE WHEN po.kind='refund' THEN 0 ELSE 1 END) as cnt FROM purchase_orders po JOIN customers c ON po.customer_id=c.id WHERE ${df} GROUP BY c.id,c.name ORDER BY r DESC`,p)).data;
    const P=pageOf(rows,_crPg);const best={};for(const f of foods)if(!best[f.cid]&&f.q>0)best[f.cid]=f;
    body=`<div class="kpis">${kpi('매출 (HST 제외)',fC(sum.r),'매출 HST '+fC(sum.h))}${kpi('거래처',fN(rows.length)+'곳','해당 기간 주문 거래처')}${kpi('주문',fN(sum.c)+'건','')}${kpi('미수금',fC(rows.reduce((t,x)=>t+Math.max(x.due,0),0)),'해당 기간 기준')}</div>
      <section class="panel" style="margin-bottom:16px"><h3>월별 매출</h3><div style="height:200px"><canvas id="chCL"></canvas></div></section>
      <table class="list"><tr><th>거래처</th><th>최다 주문 품목</th><th class="r">주문</th><th class="r">매출 (HST 제외)</th><th class="r">HST</th><th class="r">미수금</th></tr>
      ${rows.length?P.rows.map(r=>`<tr onclick="openCustReport(${r.id})"><td class="text-bold">${esc(r.name)}</td><td>${best[r.id]?`${esc(best[r.id].name)} <span class="muted">${esc(fQ(best[r.id].q))}</span>`:'-'}</td><td class="r">${fN(r.cnt)}</td><td class="r text-bold">${fC(r.r)}</td><td class="r">${fC(r.h)}</td><td class="r">${r.due>0.004?`<b class="text-red">${fC(r.due)}</b>`:'-'}</td></tr>`).join(''):'<tr><td colspan="6" class="empty">자료가 없습니다.</td></tr>'}</table>${renderPager(rows.length,P.cur,'crPage')}`;
  }
  if(!$('#crBody'))return;
  $('#crBody').innerHTML=body;
  if(mo.length)makeChart('chCL',{type:'bar',data:{labels:mo.map(m=>m.m),datasets:[{label:'매출',data:mo.map(m=>m.s),backgroundColor:'#2F4FD8',maxBarThickness:56}]},options:{maintainAspectRatio:false,plugins:{legend:{display:false}},scales:{x:{grid:{display:false}},y:{beginAtZero:true}}}});
};

// ============================================================
// 세무 자료: 매출, 지출, HST를 모으기만 합니다. 공제나 납부액 계산은 하지 않고 회계사에게 맡깁니다.
// ============================================================
async function loadTaxReport(){destroyCharts();$('#hd').innerText='세무 자료';
  $('#hdAct').innerHTML=`<button class="btn" onclick="exportTaxXlsx()">회계사 제출용 엑셀 내보내기</button>`;
  const yr=new Date().getFullYear();
  const years=[];for(let y=yr;y>=yr-3;y--)years.push(y);
  $('#ct').innerHTML=`<div class="info-box">회계사 제출용 자료입니다. 매출과 지출은 HST를 제외한 금액이며, HST는 별도로 집계합니다. 공제액과 납부액은 산정하지 않습니다.</div>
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
  // 받은 방법은 주문에 적은 '결제 방법'이 아니라 실제 입금 기록(현금, 이체, 체크 버튼)으로 셉니다.
  const byM=(await apiQuery("SELECT CASE WHEN l.note LIKE '현금%' THEN 'CASH' WHEN l.note LIKE '이체%' THEN 'E-transfer' WHEN l.note LIKE '체크%' THEN 'Cheque' ELSE '' END as k,COALESCE(SUM(l.amount),0) as amt,COUNT(*) as cnt FROM payment_log l JOIN purchase_orders po ON po.id=l.po_id WHERE "+ACT_PO_A+" AND l.refund_id IS NULL AND l.date>=? AND l.date<=? GROUP BY 1 ORDER BY 2 DESC",A)).data;
  const cats=(await apiQuery("SELECT COALESCE(category,'') as cat,COALESCE(SUM(amount),0) as sub,COALESCE(SUM(COALESCE(tax_hst,0)),0) as hst,COUNT(*) as cnt FROM expenses WHERE date>=? AND date<=? GROUP BY COALESCE(category,'')",A)).data;
  const moR=(await apiQuery("SELECT SUBSTR(order_date,6,2) as m,COALESCE(SUM(total-tax_hst),0) as sub,COALESCE(SUM(tax_hst),0) as hst,SUM(CASE WHEN kind='refund' THEN 0 ELSE 1 END) as cnt,SUM(CASE WHEN kind='refund' THEN total-tax_hst ELSE 0 END) as rf FROM purchase_orders WHERE "+ACT_PO+" AND order_date>=? AND order_date<=? GROUP BY SUBSTR(order_date,6,2)",A)).data;
  const moE=(await apiQuery("SELECT SUBSTR(date,6,2) as m,COALESCE(SUM(amount),0) as sub,COALESCE(SUM(COALESCE(tax_hst,0)),0) as hst,COUNT(*) as cnt FROM expenses WHERE date>=? AND date<=? GROUP BY SUBSTR(date,6,2)",A)).data;
  // 엑셀에 넣을 지출 목록 (회계사가 항목을 확인할 수 있도록)
  const expList=(await apiQuery("SELECT date,name,COALESCE(category,'') as cat,amount,COALESCE(tax_hst,0) as hst,note FROM expenses WHERE date>=? AND date<=? ORDER BY date,id",A)).data;
  // T2125 줄 번호 순서, 미분류는 맨 아래
  cats.sort((a,b)=>(a.cat?0:1)-(b.cat?0:1)||String(a.cat).localeCompare(String(b.cat)));
  const uncat=cats.find(c=>!c.cat);
  const add=l=>l.reduce((t,x)=>({sub:t.sub+x.sub,hst:t.hst+x.hst,cnt:t.cnt+x.cnt}),{sub:0,hst:0,cnt:0});
  const refunded=moR.reduce((t,x)=>t+(x.rf||0),0);const rev=add(moR),exp=add(cats),net=rev.sub-exp.sub;
  const EN=['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
  const monthly=EN.map((month,i)=>{const k=String(i+1).padStart(2,'0'),z={sub:0,hst:0,cnt:0};const r=moR.find(x=>x.m===k)||z,e=moE.find(x=>x.m===k)||z;
    return {month,orders:r.cnt,rev:r.sub,revHST:r.hst,exp:e.sub,expHST:e.hst,expCnt:e.cnt,net:r.sub-e.sub};});
  _taxData={year:yr,rev,exp,net,
    methods:byM.map(m=>({name:{CASH:'Cash','E-transfer':'E-transfer',Cheque:'Cheque'}[m.k]||'Not specified',amt:m.amt,cnt:m.cnt})),
    monthly,expCats:cats.map(c=>({cat:catEn(c.cat),sub:c.sub,hst:c.hst,cnt:c.cnt})),
    expList:expList.map(e=>({date:e.date,name:e.name,cat:catEn(e.cat),sub:e.amount,hst:e.hst,total:e.amount+e.hst,note:e.note||''}))};
  const kpi=(l,v,s,c)=>`<div class="kpi"><span class="kl">${l}</span><span class="kv ${c||''}">${v}</span><span class="ks">${s}</span></div>`;
  const tr=(l,x)=>`<tr><td class="text-bold">${l}</td><td class="r">${fC(x.sub)}</td><td class="r">${fC(x.hst)}</td><td class="r">${fC(x.sub+x.hst)}</td><td class="r">${fN(x.cnt)}</td></tr>`;
  if(!$('#taxBody'))return;
  $('#taxBody').innerHTML=`
    <div class="kpis">${kpi('매출 (HST 제외)',fC(rev.sub),`주문 ${fN(rev.cnt)}건${refunded?', 환불 '+fC(refunded):''}`)}${kpi('지출 (HST 제외)',fC(exp.sub),`지출 ${fN(exp.cnt)}건`)}${kpi('순이익 (매출 − 지출)',fC(net),'HST 제외 금액','accent')}</div>
    <section class="panel" style="margin-bottom:16px"><h3>HST</h3><div class="kvrow"><span>매출 HST (징수액)</span><b>${fC(rev.hst)}</b></div><div class="kvrow"><span>매입 HST (지급액)</span><b>${fC(exp.hst)}</b></div><div class="hint">기록된 금액의 합계입니다. 납부액과 공제액은 회계사와 확인하세요.</div></section>
    <section class="panel" style="margin-bottom:16px"><h3>비용 항목별 지출 (T2125)</h3>
      ${uncat?`<div class="info-box warn">비용 항목이 지정되지 않은 지출이 ${fN(uncat.cnt)}건 (${fC(uncat.sub)}) 있습니다. 지출 화면의 항목 필터에서 '미분류만'을 선택하여 항목을 지정하세요.</div>`:''}
      <table class="plain"><tr><th>비용 항목 (T2125 줄 번호)</th><th class="r">금액</th><th class="r">HST</th><th class="r">합계</th><th class="r">건수</th></tr>
      ${cats.map(c=>tr(c.cat?esc(catL(c.cat)):'<span class="badge badge-orange">미분류</span>',c)).join('')||'<tr><td colspan="5" class="empty">지출 내역이 없습니다.</td></tr>'}${cats.length?tr('합계',exp):''}</table></section>
    <section class="panel" style="margin-bottom:16px"><h3>결제 수단별 입금액 <small>입금일 기준, HST 포함, 환불액 차감</small></h3>
      <table class="plain"><tr><th>방법</th><th class="r">입금액</th><th class="r">입금 횟수</th></tr>
      ${byM.map(m=>`<tr><td class="text-bold">${esc(methodL(m.k)||'미지정')}</td><td class="r">${fC(m.amt)}</td><td class="r">${fN(m.cnt)}</td></tr>`).join('')||'<tr><td colspan="3" class="empty">입금 기록이 없습니다.</td></tr>'}${byM.length?`<tr><td class="text-bold">합계</td><td class="r text-bold">${fC(byM.reduce((t,m)=>t+m.amt,0))}</td><td class="r">${fN(byM.reduce((t,m)=>t+m.cnt,0))}</td></tr>`:''}</table></section>
    <section class="panel"><h3>월별 (${esc(yr)}년)</h3><div style="overflow-x:auto"><table class="plain">
      <tr><th>월</th><th class="r">주문</th><th class="r">매출</th><th class="r">매출 HST</th><th class="r">지출</th><th class="r">매입 HST</th><th class="r">잔액</th></tr>
      ${monthly.map((m,i)=>`<tr><td class="text-bold">${i+1}월</td><td class="r">${fN(m.orders)}</td><td class="r">${fC(m.rev)}</td><td class="r">${fC(m.revHST)}</td><td class="r">${fC(m.exp)}</td><td class="r">${fC(m.expHST)}</td><td class="r text-bold ${m.net<0?'text-red':''}">${fC(m.net)}</td></tr>`).join('')}
      <tr><td class="text-bold">합계</td><td class="r">${fN(rev.cnt)}</td><td class="r text-bold">${fC(rev.sub)}</td><td class="r text-bold">${fC(rev.hst)}</td><td class="r text-bold">${fC(exp.sub)}</td><td class="r text-bold">${fC(exp.hst)}</td><td class="r text-bold">${fC(net)}</td></tr></table></div></section>
    <div id="taxExportMsg" class="hint" style="margin-top:12px">엑셀 파일은 회계사 제출을 위해 영문으로 작성되며, 지출 내역이 포함됩니다.</div>`;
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
  const orders=(await apiQuery(`SELECT po.id,po.order_no,po.order_date,po.delivery_date,po.delivery_address,po.total,po.order_status,po.payment_status,po.payment_method,po.note,po.delivered,
      po.customer_id as cid, c.name as cn,c.note as cnote,c.address as cust_addr,c.lat as cust_lat,c.lng as cust_lng
    FROM purchase_orders po LEFT JOIN customers c ON po.customer_id=c.id
    WHERE (po.order_status NOT IN ('canceled','cancelled','rejected') OR po.order_status IS NULL OR po.order_status='')
    AND po.payment_status!='Cancelled' AND COALESCE(po.kind,'sale')<>'refund'
    ORDER BY po.delivery_date ASC, po.order_date DESC`)).data;

  // Resolve addresses
  for(const o of orders){
    // 임시 배송 주소는 거래처의 좌표를 쓰지 않고, 찾은 좌표를 거래처에 저장하지도 않습니다.
    const temp=!!o.delivery_address&&o.delivery_address!==o.cust_addr;if(temp)o.cid=0;
    if(!o.delivery_address && o.cust_addr) o.delivery_address=o.cust_addr;
    o._lat=temp?0:o.cust_lat||0;
    o._lng=temp?0:o.cust_lng||0;
  }

  openM(`<h3 style="margin-bottom:12px">배달 경로 최적화</h3>
    <div class="info-box">출발지: <strong>${esc(ci.store_address)}</strong></div>
    <div style="margin:12px 0">
      <div class="fg-row">
        <div class="fg"><label>시작일</label><input type="date" max="9999-12-31" id="delFrom" value="${today}"></div>
        <div class="fg"><label>종료일</label><input type="date" max="9999-12-31" id="delTo" value="${today}"></div>
        <div class="fg"><label>배달원 수</label><input type="number" id="delDrivers" value="1" min="1" max="10" style="width:80px"></div>
        <div class="fg" style="align-self:flex-end"><button class="btn" onclick="filterDeliveryOrders()">조회</button></div>
      </div>
      <div style="margin-top:8px;font-size:.85em;color:var(--text-muted)">배달 완료된 주문은 자동으로 제외됩니다. 배달할 주문을 선택하세요.</div>
    </div>
    <div id="delOrderList"></div>
    <div id="delResult"></div>
  `, 'modal-lg', true);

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
      <td>${o.order_no}</td>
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
            <td>${o.order_no}</td>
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
          resultHtml+=`<div style="font-size:.85em;padding:4px 0">${i+1}. 주문 ${cluster[i].order_no} ${esc(cluster[i].cn||'')} — ${esc(cluster[i].delivery_address||'')}</div>`;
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
      ${st.signupOpen?'<div class="info-box err" style="margin-top:10px;font-size:.85em"><strong>보안 경고: 누구나 가입할 수 있는 상태입니다.</strong><br>Supabase 대시보드 → Authentication → Sign In / Providers에서 [Allow new users to sign up]을 끄세요. 켜져 있으면 모르는 사람이 계정을 만들어 모든 기록을 볼 수 있습니다.</div>':''}
    </div>
    <div class="card" style="max-width:700px;margin-bottom:20px"><h3>Supabase 사용량 <span style="font-weight:normal;font-size:.75em;color:var(--text-muted)">(무료 플랜 한도 기준)</span></h3>
      <div id="usageBox">${online?'<div style="color:var(--text-muted)">불러오는 중...</div>':'<div style="color:var(--text-muted)">온라인일 때 확인할 수 있습니다.</div>'}</div>
      ${online?'<div style="text-align:right;margin-top:8px"><button class="btn gray" onclick="loadUsage()">새로 고침</button></div>':''}
      ${online?`<h4 style="margin:16px 0 6px">미사용 영수증 사진 정리</h4>
      <div class="info-box" style="font-size:.85em">삭제된 지출의 사진 등 연결되지 않은 사진을 Supabase에서 삭제합니다. 로그인할 때 하루에 한 번 자동으로 정리합니다.<br>
        삭제한 항목을 복원할 수 있도록 <strong>최근 15일 이내에 등록하거나 삭제한 사진은 보관합니다.</strong> 컴퓨터의 백업 폴더에 저장된 사진은 삭제하지 않습니다.</div>
      <div id="orphanBox" style="font-size:.9em;color:var(--text-muted)">확인하는 중...</div>`:''}
    </div>
    <div class="card" style="max-width:700px;margin-bottom:20px"><h3>로컬 자동 백업</h3>
      <div class="info-box" style="font-size:.85em">데이터는 Supabase에 저장되고, 아래 폴더에도 사본을 자동으로 저장합니다. (로그인할 때, 30분마다, 앱을 닫을 때)<br>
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
    <div class="card" style="max-width:900px;margin-top:20px"><h3>변경 기록 <span style="font-weight:normal;font-size:.75em;color:var(--text-muted)">(작업자, 일시, 변경 내용)</span></h3>
      <div class="info-box" style="font-size:.85em">삭제한 거래처, 제품, 주문, 입금, 지출은 '삭제' 줄의 <strong>[복원]</strong>로 복원할 수 있습니다. 주문은 품목과 입금 기록, 지출은 품목과 영수증 사진, 제품은 재고 기록까지 함께 복원됩니다.<br>
        변경 기록은 <strong>최근 15일</strong>만 보관하고 자동으로 삭제합니다. 삭제한 항목도 15일이 지나면 복원할 수 없습니다. (주문, 입금, 지출 자체는 삭제되지 않습니다)<br>
        기록을 바로 제거하려면 <strong>[완전 삭제]</strong>를 누르세요. 변경 기록의 내용과 영수증 사진까지 삭제되어 복원할 수 없습니다. (완전 삭제한 작업자와 일시만 남습니다)</div>
      <div style="display:flex;gap:8px;align-items:center;margin-bottom:8px;flex-wrap:wrap">
        <select id="auT" onchange="loadAudit()"><option value="">전체</option>${Object.entries(AUDIT_TABLES).map(([k,v])=>`<option value="${k}">${v}</option>`).join('')}</select>
        <select id="auA" onchange="loadAudit()"><option value="">모든 작업</option><option value="INSERT">추가</option><option value="UPDATE">수정</option><option value="DELETE">삭제 (복원 가능)</option><option value="PURGE">완전 삭제</option></select>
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
// 되돌리기 버튼을 보여 줄 항목 (품목 줄은 주문이나 지출을 되돌릴 때 함께 복원됩니다)
const AUDIT_RESTORABLE=new Set(['customers','catalog','purchase_orders','expenses','payment_log','stock_moves']);
// 기록 한 줄의 요약: 어떤 항목인지 + 수정이면 바뀐 칸
// (글자만 돌려주고, 화면에 넣을 때 esc()로 감쌉니다)
function auditLabel(t,d,nos={}){
  if(!d)return '';
  const no=id=>nos[id]?'주문 '+nos[id]:'삭제된 주문';
  const j=(...a)=>a.filter(x=>x!==''&&x!=null).join(' · ');
  if(t==='expenses')return j(d.name,fC(d.amount||0),d.date);
  if(t==='purchase_orders')return j(d.kind==='refund'?no(d.ref_po_id)+' 환불':'주문 '+(d.order_no??d.id),d.order_date,fC(d.total||0));
  if(t==='po_items')return j(no(d.po_id),d.product_name,'×'+d.qty);
  if(t==='expense_items')return j('지출 #'+d.expense_id,d.description,fC(d.amount||0));
  if(t==='payment_log')return j(no(d.po_id)+' 입금 '+fC(d.amount||0),d.date);
  if(t==='customers')return j(d.name,d.phone);
  if(t==='catalog')return j(d.name,fC(d.price||0));
  if(t==='stock_moves')return j('제품 #'+d.catalog_id,(d.qty>0?'+':'-')+(d.unit?d.unit+' '+Math.abs(d.unit_qty)+'개':Math.abs(d.qty)),STOCK_KIND[d.kind]||d.kind);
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
let _auPg=1;
window.loadAudit=async(pg)=>{
  const box=$('#auditBox');if(!box)return;_auPg=pg||1;
  const w=[],p=[];
  const t=$('#auT')?.value,a=$('#auA')?.value,q=$('#auQ')?.value.trim();
  if(t){w.push('table_name=?');p.push(t);}if(a){w.push('action=?');p.push(a);}if(q){w.push('LOWER(actor) LIKE LOWER(?)');p.push(`%${q}%`);}
  const off=(_auPg-1)*PG;
  const r=await apiQuery(`SELECT id,at,actor,action,table_name,row_id,old_data,new_data FROM audit_log ${w.length?'WHERE '+w.join(' AND '):''} ORDER BY id DESC LIMIT ${PG} OFFSET ${off}`,p);
  if(!r.ok){box.innerHTML=`<div class="info-box warn" style="font-size:.85em">${/audit_log/.test(r.error||'')?'변경 기록 테이블이 없습니다. Supabase SQL Editor에서 최신 setup.sql을 한 번 더 실행하세요.':esc(r.error)}</div>`;return;}
  if(!r.data.length){box.innerHTML='<div style="color:var(--text-muted)">기록이 없습니다.</div>';return;}
  const atot=(await apiQuery(`SELECT COUNT(*) as c FROM audit_log ${w.length?'WHERE '+w.join(' AND '):''}`,p)).data?.[0]?.c||0;
  const js=v=>{if(!v)return null;if(typeof v==='string'){try{return JSON.parse(v);}catch(_){return null;}}return v;};
  const online=window._appMode==='online';
  const poIds=[...new Set(r.data.map(x=>js(x.new_data)||js(x.old_data)).filter(Boolean).map(d=>Number(d.po_id||d.ref_po_id)).filter(Boolean))],nos={};
  if(poIds.length)for(const x of (await apiQuery(`SELECT po.id,COALESCE(po.order_no,(SELECT r.order_no FROM purchase_orders r WHERE r.id=po.ref_po_id)) AS no FROM purchase_orders po WHERE po.id IN (${poIds.join(',')})`)).data||[])nos[x.id]=x.no;
  box.innerHTML=`<div style="overflow-x:auto"><table style="font-size:.85em"><tr><th style="width:130px">시각</th><th>사용자</th><th>작업</th><th>항목</th><th>내용</th><th></th></tr>
    ${r.data.map(x=>{const o=js(x.old_data),n=js(x.new_data),[an,ac]=AUDIT_ACT[x.action]||[x.action,''];
      const gone=!o&&!n;
      const btns=online&&x.action==='DELETE'&&o&&AUDIT_RESTORABLE.has(x.table_name)&&o.kind!=='refund'&&!o.refund_id
        ?`<button class="act-btn" onclick="auditRestore(${x.id})">복원</button><button class="act-btn del" onclick="auditPurge(${x.id})">완전 삭제</button>`:'';
      return `<tr><td>${esc(fTime(x.at))}</td><td>${esc(x.actor)}</td><td><span class="badge ${ac}">${esc(an)}</span></td><td>${esc(AUDIT_TABLES[x.table_name]||x.table_name)}</td>
        <td>${gone?`<span style="color:var(--text-muted)">#${esc(x.row_id)} (내용을 완전히 삭제했습니다)</span>`:esc(auditLabel(x.table_name,n||o,nos))}${x.action==='UPDATE'?`<div style="color:var(--text-muted);font-size:.9em;margin-top:2px">${auditDiff(o,n)}</div>`:''}</td>
        <td style="white-space:nowrap">${btns}</td></tr>`;}).join('')}
  </table></div>${renderPager(atot,_auPg,'loadAudit')}`;
};
window.auditRestore=async(id)=>{
  if(!confirm('삭제한 항목을 복원하시겠습니까?\n주문은 품목과 입금 기록, 지출은 품목까지 함께 복원됩니다.\n(영수증 사진이 이미 삭제된 경우에는 백업 폴더의 사진을 다시 등록하세요)'))return;
  const r=await api.auditRestore(id);
  if(!r.ok){alert('복원하지 못했습니다.\n'+(r.error||''));return;}
  const what=AUDIT_TABLES[r.table]||r.table;
  alert(`${what} ${r.no||'#'+r.id}을(를) 복원했습니다.${r.children?` (함께 복원된 항목 ${r.children}개)`:''}`);
  loadAudit();
};
window.auditPurge=async(id)=>{
  if(!confirm('이 항목을 완전히 삭제하시겠습니까?\n변경 변경 기록의 내용과 영수증 사진까지 삭제되어 복원할 수 없습니다.'))return;
  if(!confirm('최종 확인: 완전히 삭제하시겠습니까? 이 작업은 취소할 수 없습니다.\n(기존 로컬 백업 파일에는 최대 14일간 남아 있습니다)'))return;
  const r=await api.auditPurge(id);
  if(!r.ok){alert('완전 삭제하지 못했습니다.\n'+(r.error||''));return;}
  alert('완전히 삭제했습니다.'+(r.photos?` 영수증 사진 ${r.photos}장도 삭제했습니다.`:'')+(r.photoError?`\n(사진 삭제 중 문제: ${r.photoError})`:''));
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
  if(!confirm('연결되지 않은 영수증 사진을 Supabase에서 삭제하시겠습니까?\n(삭제한 지 15일이 지난 사진만 삭제하며, 백업 폴더의 사본은 유지됩니다)'))return;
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
  box.innerHTML=usageBar('데이터베이스',u.dbBytes,u.dbLimit,u.appBytes?`이 중 앱에 입력한 기록은 ${fBytes(u.appBytes)}이고, 나머지 ${fBytes(Math.max(u.dbBytes-u.appBytes,0))}는 비어 있는 프로젝트에도 있는 Supabase 기본 용량입니다.`:'거래처, 제품, 주문, 지출 등 모든 기록')+
    usageBar('영수증 사진',u.storageBytes,u.storageLimit,`사진 ${fN(u.receiptCount)}장${avg?` · 평균 ${fBytes(avg)}/장 · 지금 크기로 약 ${fN(left)}장 더 저장 가능`:''}`)+
    `<div style="font-size:.78em;color:var(--text-muted)">${esc(fTime(u.at))} 기준, 앱이 DB에서 직접 계산한 값입니다. Supabase 대시보드의 Usage 화면은 몇 시간 단위로 갱신되어 조금 다를 수 있습니다.</div>`+
    (u.storageBytes/u.storageLimit>=0.8||u.dbBytes/u.dbLimit>=0.8?'<div class="info-box warn" style="font-size:.85em;margin-top:8px">무료 한도의 80%를 넘었습니다. 유료 플랜(월 $25)으로 바꾸거나 오래된 사진 정리를 준비하세요. (영수증은 6년 보관 의무가 있으니 지우기 전에 로컬 백업을 확인하세요)</div>':'');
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
  const r=await api.cloudExportConfig();
  if(r.ok)$('#connMsg').innerHTML=`<div class="info-box success" style="margin-top:8px">저장했습니다: ${esc(r.path)}<br>직원 컴퓨터의 첫 화면에서 [연결 파일 불러오기]로 선택하세요. 이 파일에는 비밀번호가 들어 있지 않으며, 직원은 본인의 이메일과 비밀번호로 로그인합니다.</div>`;
  else if(r.error)$('#connMsg').innerHTML=`<div class="info-box err" style="margin-top:8px">${esc(r.error)}</div>`;
};
window.doImportOld=async()=>{
  if(!confirm('선택한 파일의 데이터를 Supabase로 올립니다. 계속하시겠습니까?'))return;
  const m=$('#impMsg');m.innerHTML='<div class="info-box" style="margin-top:8px">가져오는 중... 영수증 사진이 많으면 몇 분 걸릴 수 있습니다.</div>';
  const r=await api.importOldDb();
  if(r.ok){
    const t=r.tables||{};
    m.innerHTML=`<div class="info-box success" style="margin-top:8px">가져왔습니다. 거래처 ${t.customers||0}, 제품 ${t.catalog||0}, 주문 ${t.purchase_orders||0}, 지출 ${t.expenses||0}건 · 영수증 사진 ${r.receipts.uploaded}장${r.receipts.missing?` (찾지 못한 사진 ${r.receipts.missing}장)`:''}</div>`;
    setTimeout(loadBackup,2500);
  }else m.innerHTML=r.error?`<div class="info-box err" style="margin-top:8px">${esc(r.error)}</div>`:'';
};
window.doLogout=async()=>{
  if(!confirm('로그아웃하시겠습니까? (로그아웃 전에 로컬 백업을 한 번 합니다)'))return;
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
    <div class="info-box" style="font-size:.85em">관리자가 최초 1회 입력합니다. 직원 컴퓨터에서는 [연결 파일 불러오기]를 이용하세요. 자세한 내용은 설치 가이드를 참고하세요.</div>
    <div class="fg"><label>Project URL <span style="font-weight:normal;color:var(--text-muted)">(Project Settings → Data API)</span></label><input id="suUrl" placeholder="https://xxxx.supabase.co"></div>
    <div class="fg"><label>Publishable key <span style="font-weight:normal;color:var(--text-muted)">(Project Settings → API Keys)</span></label><input id="suKey" placeholder="sb_publishable_..."></div>
    <div style="display:flex;gap:8px;justify-content:space-between;margin-top:12px">
      <button class="btn gray" onclick="importConn()">연결 파일 불러오기</button>
      <span>${fromSettings?'<button class="btn gray" onclick="closeGate()">취소</button> ':''}<button class="btn" onclick="setupTest()">연결 테스트</button> <button class="btn" onclick="setupSave()">저장</button></span>
    </div><div id="gateMsg"></div>`);
};
const suConf=()=>({url:$('#suUrl').value.trim(),publishableKey:$('#suKey').value.trim()});
window.setupTest=async()=>{gateMsg('<div class="info-box" style="margin-top:10px">확인하는 중...</div>');const r=await api.cloudTest(suConf());gateMsg(r.ok?'<div class="info-box success" style="margin-top:10px">연결되었습니다. 저장을 누르세요.</div>':`<div class="info-box err" style="margin-top:10px">${esc(r.error)}</div>`);};
window.setupSave=async()=>{gateMsg('<div class="info-box" style="margin-top:10px">확인하는 중...</div>');const r=await api.cloudSaveConfig(suConf());if(r.ok)showLogin();else gateMsg(`<div class="info-box err" style="margin-top:10px">${esc(r.error)}</div>`);};
window.importConn=async()=>{const r=await api.cloudImportConfig();if(r.ok){alert('연결 설정을 불러왔습니다. 이메일과 비밀번호로 로그인하세요.');showLogin();}else if(r.error)gateMsg(`<div class="info-box err" style="margin-top:10px">${esc(r.error)}</div>`);};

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
  gateMsg(`<div class="info-box err" style="margin-top:10px">${esc(r.error)}</div>`);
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
  const r=await window.api.query("SELECT m.id,c.note,c.base_name,p.delivered_at,p.ref_po_id,p.order_no,p.order_source,(SELECT MAX(prices) FROM catalog) AS pr,m.unit_qty FROM stock_moves m LEFT JOIN customers c ON c.id=0 LEFT JOIN purchase_orders p ON p.id=0 LIMIT 1");
  if(r.ok===false&&/stock_moves|note|base_name|delivered_at|ref_po_id|order_no|order_source|prices|unit_qty|does not exist/.test(r.error||''))updBar('이 버전을 쓰려면 Supabase의 SQL Editor에서 새 setup.sql을 한 번 실행해야 합니다. 그 전에는 재고, 거래처, 주문 화면이 제대로 동작하지 않습니다. '+updBtn('닫기','updClose()'),'#B93A08');
}
window.startApp=async()=>{
  const st=await api.appState();
  if(!st.configured)return showSetup();
  if(st.mode==='online'||st.mode==='offline'){closeGate();return enterApp(st);}
  if(st.networkError)return showNoNetwork(st.offlineAvailable);
  showLogin(st.error?`자동 로그인에 실패했습니다: ${st.error}`:'');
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
  delivery:[['purchase_orders','payment_log','customers'],()=>refreshDelivery(_dv.pg)],
  receivable:[['purchase_orders','payment_log','customers'],()=>renderReceivable()],
  expense:[['expenses'],()=>refreshExp(_expPg)],
  custReport:[['purchase_orders','customers','payment_log'],()=>refreshCR(_crPg)],
  taxReport:[['purchase_orders','expenses'],()=>refreshTaxReport()],
  companyInfo:[['company_info'],null],
  backup:[['expenses','purchase_orders','payment_log','customers','catalog','company_info'],()=>loadAudit(_auPg)]
};
function busyEditing(){
  if($('#mod')?.style.display==='flex')return true;
  const a=document.activeElement;
  return !!(a&&a.closest&&a.closest('#ct')&&/^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName)&&a.type!=='button');
}
function showChangedBar(refresh){
  let b=document.getElementById('chgBar');
  if(!b){b=document.createElement('div');b.id='chgBar';document.body.appendChild(b);}
  b.innerHTML='다른 기기에서 변경된 내용이 있습니다. <button id="chgBtn">새로 고침</button> <button id="chgX" title="닫기">×</button>';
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
  case'delivery':return loadDelivery();
  case'receivable':return loadReceivable();
  case'expense':return loadExpense();
  case'custReport':return loadCustReport();
  case'taxReport':return loadTaxReport();
  case'companyInfo':return loadCompanyInfo();
  case'backup':return loadBackup();
}}
// 저장 버튼을 빠르게 두 번 눌러도 한 번만 실행합니다. (입금, 거래처, 제품, 지출, 재고가 두 번 기록되지 않도록)
for(const n of ['saveCust','updateCust','poSaveCust','saveCatalog','updateCatalog','saveExpense','saveStock','savePO','updatePO','quickPay','applyPayment','rcvPay','aiSave','aiImport','uploadExpReceipt','toggleDelivered','genInvoice','delPayLog','delPO','saveRefund','delRefund','exportTaxXlsx','saveDeliveryXlsx','auditRestore','auditPurge','doImportOld']){
  const f=window[n];let busy=false;
  window[n]=async(...a)=>{if(busy)return;busy=true;try{return await f(...a);}finally{setTimeout(()=>{busy=false;},400);}};
}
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
