// 나만의 경영박사 v5.3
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
  b.innerHTML='⚠️ 인터넷 연결이 끊겼거나 Supabase에 접속할 수 없습니다. <button onclick="doReconnect()">🔌 다시 연결 / 오프라인 보기</button>';
  document.body.appendChild(b);
}
const apiRun=async(sql,params)=>{const r=await window.api.run(sql,params);if(r&&r.ok===false)alert('저장하지 못했습니다.\n'+(r.error||''));return r;};
const fC=n=>'$'+Number(n||0).toLocaleString('en-CA',{minimumFractionDigits:2,maximumFractionDigits:2})+' CAD';
const fN=n=>Number(n||0).toLocaleString();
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
  bar.style.background=bg||'#2980B9';
  bar.innerHTML=html;
}
function updClose(){const b=document.getElementById('updateBar');if(b)b.remove();document.body.style.paddingTop='0';}
function updToast(html,bg,ms){updBar(html,bg);setTimeout(updClose,ms||3500);}
const updBtn=(label,onclick,primary)=>`<button onclick="${onclick}" style="background:${primary?'#fff':'transparent'};color:${primary?'#2980B9':'#fff'};border:${primary?'none':'1px solid rgba(255,255,255,.6)'};padding:5px 14px;border-radius:4px;cursor:pointer;font-weight:${primary?'bold':'normal'}">${label}</button>`;
const fMB=b=>(b/1048576).toFixed(1)+'MB';

window.updLater=()=>{_updDismissed=_updVersion;updClose();};
window.updDownload=()=>{window.api.updateDownload();};
window.updCheckNow=()=>{window.api.updateCheck();};
window.updNotes=()=>{window.api.updateOpenNotes(_updVersion);};

if(window.api?.onUpdateStatus){
  window.api.onUpdateStatus(p=>{
    switch(p.state){
      case 'checking':
        updBar('🔍 업데이트를 확인하는 중...','#7F8C8D');break;
      case 'available':
        _updVersion=p.version||'';
        if(!p.manual&&_updDismissed&&_updDismissed===_updVersion)return;
        updBar(`🔄 새 버전 <strong>v${esc(p.version)}</strong>이 있습니다. (현재 v${esc(window._appVersion||'')}) ${updBtn('업데이트','updDownload()',true)} ${updBtn('변경 내용','updNotes()')} ${updBtn('나중에','updLater()')}`);
        break;
      case 'downloading':{
        const pct=Math.max(0,Math.min(100,p.percent||0));
        const size=p.total?` (${fMB(p.transferred||0)} / ${fMB(p.total)})`:'';
        updBar(`⬇️ 업데이트 다운로드 중 ${pct}%${size} <span style="display:inline-block;width:160px;height:8px;background:rgba(255,255,255,.3);border-radius:4px;overflow:hidden"><span style="display:block;height:100%;width:${pct}%;background:#fff"></span></span>`);
        break;}
      case 'downloaded':
        updBar(`✅ 업데이트 준비 완료${p.version?` (v${esc(p.version)})`:''}. ${updBtn('지금 재시작해서 설치','window.api.updateInstall()',true)} ${updBtn('나중에','updClose()')} <span style="font-size:.85em;opacity:.9">앱을 닫으면 자동으로 설치됩니다</span>`,'#27AE60');
        break;
      case 'latest':
        updToast(`✅ 최신 버전입니다 (v${esc(p.version)})`,'#27AE60');break;
      case 'dev':
        updToast(`ℹ️ 개발 모드(npm start)에서는 업데이트를 확인할 수 없습니다. 설치한 앱에서 확인하세요. (v${esc(p.version)})`,'#7F8C8D',5000);break;
      case 'error':
        updBar(`⚠️ ${p.duringDownload?'업데이트 다운로드에 실패했습니다':'업데이트를 확인하지 못했습니다'}. 인터넷 연결을 확인하세요. ${updBtn('다시 시도',p.duringDownload?'updDownload()':'updCheckNow()',true)} ${updBtn('닫기','updClose()')}`,'#C0392B');
        break;
    }
  });
}

// ---- Menu Bar Actions ----
if(window.api?.onMenuAction){
  window.api.onMenuAction((action)=>{
    switch(action){
      case 'backup': if(window._appMode)window.api.backupNow().then(r=>updToast(r.ok?'✅ 로컬 백업을 저장했습니다':'⚠️ '+esc(r.error||'백업 실패'),r.ok?'#27AE60':'#C0392B',4000)); break;
      case 'settings': if(window._appMode)nav('backup',document.querySelector('.nav[onclick*="backup"]')); break;
      case 'logout': if(window._appMode)window.doLogout?.(); break;
      case 'guide': openM(`<h3>📖 사용 가이드</h3>
        <div style="max-height:60vh;overflow-y:auto;line-height:1.8">
          <h4>📊 대시보드</h4><p>매출 현황, 인기 제품, 저재고 알림을 한눈에 확인합니다.</p>
          <h4>📦 재고관리</h4><p>재고 품목 등록, 입고/사용에 따른 수량 조정, 저재고 알림 설정.</p>
          <h4>🏢 거래처 관리</h4><p>개인(C)/거래처(I) 고객 등록. 거래처는 할인율과 Invoice 발행 가능.</p>
          <h4>📦 제품 등록</h4><p>판매 제품(메뉴) 등록 및 가격 설정.</p>
          <h4>📋 PO Create</h4><p>주문 생성, 결제 관리, 배달 상태 추적. 🚚 배달전 버튼으로 미배달 주문만 필터링.</p>
          <h4>💸 Expense</h4><p>경비 등록. 세금(HST/GST/PST) 자동 계산. 📷 영수증 자동 입력으로 영수증 사진에서 상호, 날짜, 금액, HST를 읽어 Expense를 만들 수 있습니다. 휴대폰 앱에서 찍은 영수증도 함께 확인할 수 있습니다. (Supabase 서버 함수 설정 필요)</p>
          <h4>💰 거래처 리포트</h4><p>특정 고객의 구매 패턴, 월별 추이 분석.</p>
          <h4>📊 세금 보고서</h4><p>T2125 기반 세금 보고 자료 생성. Excel 내보내기 가능.</p>
          <h4>🚚 배달 최적화</h4><p>Google Maps 기반 배달 경로 최적화. Settings에서 API Key 설정 필요.</p>
          <h4>🔄 업데이트</h4><p>새 버전이 나오면 화면 맨 위에 알림이 뜹니다. [업데이트]를 누르면 내려받고, [지금 재시작해서 설치]를 누르면 설치됩니다. 직접 확인하려면 도움말 메뉴의 '업데이트 확인'이나 왼쪽 아래 버전 표시를 누르세요.</p>
          <h4>☁️ 백업 · 연결</h4><p>데이터는 Supabase(온라인 DB)에 저장되어 여러 컴퓨터에서 동시에 쓸 수 있습니다. 만약을 대비해 직접 고른 폴더에 로컬 사본을 자동으로 저장하고(로그인할 때, 30분마다, 앱을 닫을 때), 인터넷이 끊기면 그 사본을 보기 전용으로 열 수 있습니다. 이전 버전의 데이터 가져오기와 직원 컴퓨터용 연결 파일 만들기도 이 화면에서 합니다.</p>
        </div>
        <div style="text-align:right;margin-top:16px"><button class="btn gray" onclick="closeM()">닫기</button></div>`, 'modal-lg');
        break;
    }
  });
}

const _f={
  dash:{from:monthAgo(1),to:today(),cid:'',cname:''},
  po:{from:monthAgo(3),to:today(),sr:''},
  exp:{from:monthAgo(3),to:today(),sr:''},
  cr:{cid:'',from:monthAgo(3),to:today()}
};

function nav(p,el){$$('.nav').forEach(n=>n.classList.remove('active'));if(el)el.classList.add('active');load(p);}
let _mdt=null;
document.addEventListener('DOMContentLoaded',()=>{const mod=$('#mod');mod.addEventListener('mousedown',e=>{_mdt=e.target;});mod.addEventListener('mouseup',e=>{if(e.target===mod&&_mdt===mod)closeM();_mdt=null;});});
function closeM(){$('#mod').style.display='none';}
function openM(h,cls){const box=$('#modBox');box.className='modal-box'+(cls?' '+cls:'');box.innerHTML=h;$('#mod').style.display='flex';setTimeout(()=>{const f=$('#modBox input:not([type=hidden]):not([disabled])');if(f)f.focus();},100);}

function showLoading(el){if(typeof el==='string')el=$(el);if(el)el.innerHTML='<div class="loading">로딩 중...</div>';}
function showInlineErr(msg){const box=$('#modBox');if(!box)return;let e=box.querySelector('.inline-err');if(!e){e=document.createElement('div');e.className='inline-err';box.prepend(e);}e.innerHTML=`<div class="info-box err" style="margin-bottom:12px">⚠️ ${msg}</div>`;setTimeout(()=>{if(e)e.innerHTML='';},3000);}

function validate(rules){let ok=true;$$('.error').forEach(e=>e.classList.remove('error'));$$('.error-msg').forEach(e=>e.remove());
  for(const{id,label,type,min,max}of rules){const el=$('#'+id);if(!el)continue;let val=el.value,err='';
    if(type==='required'&&!val.trim())err=`${label} is required`;
    if(type==='number'){const n=parseFloat(val);if(isNaN(n))err=`${label}: enter a number`;else if(min!==undefined&&n<min)err=`${label}: min ${min}`;else if(max!==undefined&&n>max)err=`${label}: max ${max}`;}
    if(type==='select'&&!val)err=`Please select ${label}`;
    if(type==='date'&&!val)err=`${label} is required`;
    if(err){el.classList.add('error');const m=document.createElement('div');m.className='error-msg';m.innerText=err;el.parentNode.appendChild(m);ok=false;}}return ok;}

let _ch=[];function destroyCharts(){_ch.forEach(c=>c.destroy());_ch=[];}
function makeChart(id,cfg){const c=document.getElementById(id);if(!c)return;const ch=new Chart(c,cfg);_ch.push(ch);return ch;}

function renderPager(total,cur,fn){const tp=Math.ceil(total/PG);if(tp<=1)return `<div class="pager"><span>${fN(total)} records</span></div>`;
  let h='<div class="pager">';h+=`<button ${cur<=1?'disabled':''} onclick="${fn}(1)">«</button><button ${cur<=1?'disabled':''} onclick="${fn}(${cur-1})">‹</button>`;
  const s=Math.max(1,cur-2),e=Math.min(tp,cur+2);for(let i=s;i<=e;i++)h+=`<button class="${i===cur?'active':''}" onclick="${fn}(${i})">${i}</button>`;
  h+=`<button ${cur>=tp?'disabled':''} onclick="${fn}(${cur+1})">›</button><button ${cur>=tp?'disabled':''} onclick="${fn}(${tp})">»</button>`;
  h+=`<span>${fN(total)} of ${(cur-1)*PG+1}-${Math.min(cur*PG,total)}</span></div>`;return h;}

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
// DASHBOARD
// ============================================================
async function loadDash(){destroyCharts();$('#hd').innerText='대시보드';
  $('#ct').innerHTML=`<div class="filter-bar">
    <div class="fg"><label>From</label><input type="date" id="dFrom" value="${_f.dash.from}"></div>
    <div class="fg"><label>To</label><input type="date" id="dTo" value="${_f.dash.to}"></div>
    <div class="fg" style="flex:1;position:relative"><label>Customer (optional)</label><input id="dCust" placeholder="Search customer..." autocomplete="off" value="${esc(_f.dash.cname||'')}"><input type="hidden" id="dCustId" value="${esc(_f.dash.cid||'')}"></div>
    <button class="btn" onclick="refreshDash()">Search</button>
  </div><div id="dashC"><div class="loading">로딩 중...</div></div>`;
  setTimeout(()=>{
    setupAutocomplete('dCust',async(val)=>{
      const cs=(await apiQuery("SELECT id,cust_id,name,type FROM customers WHERE LOWER(name) LIKE LOWER(?) OR LOWER(cust_id) LIKE LOWER(?) LIMIT 8",['%'+val+'%','%'+val+'%'])).data;
      return cs.map(c=>({display:`${esc(c.cust_id)} - ${esc(c.name)}`,value:c.name,id:c.id}));
    },(item)=>{$('#dCust').value=item.display;$('#dCustId').value=item.id;_f.dash.cid=item.id;_f.dash.cname=item.display;});
  },100);
  refreshDash();}

window.refreshDash=async()=>{destroyCharts();showLoading('#dashC');
  _f.dash.from=$('#dFrom').value;_f.dash.to=$('#dTo').value;
  if($('#dCustId'))_f.dash.cid=$('#dCustId').value;
  if($('#dCust')){_f.dash.cname=$('#dCust').value;if(!_f.dash.cname.trim()){_f.dash.cid='';$('#dCustId').value='';}}
  const from=_f.dash.from,to=_f.dash.to,cid=_f.dash.cid;

  // Low stock alert (always shown)
  const low=(await apiQuery("SELECT name,quantity,alert_qty,uom FROM materials WHERE quantity<=alert_qty AND alert_qty>0")).data;
  let al='';
  if(low.length>0) al=`<div class="alert-bar danger">⚠️ Low Stock: ${low.map(p=>`<strong>${esc(p.name)}</strong> (${p.quantity} ${esc(p.uom)})`).join(', ')}</div>`;

  if(cid){
    // === CUSTOMER VIEW ===
    const cust=(await apiQuery("SELECT * FROM customers WHERE id=?",[cid])).data[0];
    const rev=(await apiQuery("SELECT COUNT(*) as cnt,COALESCE(SUM(total),0) as s FROM purchase_orders WHERE "+ACT_PO+" AND customer_id=? AND order_date>=? AND order_date<=?",[cid,from,to])).data[0];
    const top5=(await apiQuery("SELECT pi.product_name,SUM(pi.qty) as tq,SUM(pi.total) as ta FROM purchase_orders po JOIN po_items pi ON pi.po_id=po.id WHERE "+ACT_PO_A+" AND po.customer_id=? AND po.order_date>=? AND po.order_date<=? GROUP BY pi.product_name ORDER BY tq DESC LIMIT 5",[cid,from,to])).data;

    let topHtml='';
    if(top5.length>0){
      topHtml=`<table><tr><th>#</th><th>Product</th><th>Qty</th><th>Amount</th></tr>`;
      top5.forEach((t,i)=>{topHtml+=`<tr><td>${i+1}</td><td><strong>${esc(t.product_name)}</strong></td><td>${fN(t.tq)}</td><td class="text-green">${fC(t.ta)}</td></tr>`;});
      topHtml+=`</table>`;
    } else {
      topHtml=`<p style="color:var(--text-muted);text-align:center;padding:20px">No orders in this period</p>`;
    }

    $('#dashC').innerHTML=`${al}
      <div style="background:var(--card);border-radius:12px;padding:16px 20px;margin-bottom:16px;border:1px solid var(--border)">
        <span class="badge ${cust?.type==='business'?'badge-blue':'badge-green'}" style="font-size:.75em">${cust?.type==='business'?'Business':'Individual'}</span>
        <strong style="margin-left:6px;font-size:1.1em">${esc(cust?.cust_id)} — ${esc(cust?.name||'')}</strong>
        ${cust?.phone?`<span style="margin-left:12px;color:var(--text-muted)">${esc(cust.phone)}</span>`:''}
      </div>
      <div class="grid">
        <div class="card"><h3>Total Orders</h3><h2>${fN(rev.cnt)}</h2></div>
        <div class="card"><h3>Total Revenue</h3><h2 class="text-green">${fC(rev.s)}</h2></div>
      </div>
      <div class="card" style="margin-top:16px"><h3>Top 5 Items</h3>${topHtml}</div>`;
  } else {
    // === OVERALL VIEW ===
    // 매출과 지출 모두 세금을 뺀 금액으로 비교합니다. (매출: total-tax_hst, 지출: amount)
    const rev=(await apiQuery("SELECT COUNT(*) as cnt,COALESCE(SUM(total-tax_hst),0) as s FROM purchase_orders WHERE "+ACT_PO+" AND order_date>=? AND order_date<=?",[from,to])).data[0];
    const exp=(await apiQuery("SELECT COUNT(*) as cnt,COALESCE(SUM(amount),0) as e FROM expenses WHERE date>=? AND date<=?",[from,to])).data[0];
    const np=rev.s-exp.e;
    const top5=(await apiQuery("SELECT pi.product_name,SUM(pi.qty) as tq,SUM(pi.total) as ta FROM purchase_orders po JOIN po_items pi ON pi.po_id=po.id WHERE "+ACT_PO_A+" AND po.order_date>=? AND po.order_date<=? GROUP BY pi.product_name ORDER BY tq DESC LIMIT 5",[from,to])).data;

    // Monthly trend
    const moPo=(await apiQuery(`SELECT SUBSTR(order_date,1,7) as m,SUM(total-tax_hst) as r FROM purchase_orders WHERE ${ACT_PO} AND order_date>=? AND order_date<=? GROUP BY m ORDER BY m`,[from,to])).data;
    const moExp=(await apiQuery(`SELECT SUBSTR(date,1,7) as m,SUM(amount) as e FROM expenses WHERE date>=? AND date<=? GROUP BY m ORDER BY m`,[from,to])).data;
    const months=new Set([...moPo.map(r=>r.m),...moExp.map(r=>r.m)]);
    const moAll=[...months].sort().map(m=>({m,r:(moPo.find(x=>x.m===m)||{}).r||0,e:(moExp.find(x=>x.m===m)||{}).e||0}));

    let topHtml='';
    if(top5.length>0){
      topHtml=`<table><tr><th>#</th><th>Product</th><th>Qty</th><th>Amount</th></tr>`;
      top5.forEach((t,i)=>{topHtml+=`<tr><td>${i+1}</td><td><strong>${esc(t.product_name)}</strong></td><td>${fN(t.tq)}</td><td class="text-green">${fC(t.ta)}</td></tr>`;});
      topHtml+=`</table>`;
    } else {
      topHtml=`<p style="color:var(--text-muted);text-align:center;padding:20px">No orders in this period</p>`;
    }

    $('#dashC').innerHTML=`${al}
      <div class="grid">
        <div class="card"><h3>Total Orders</h3><h2>${fN(rev.cnt)}</h2></div>
        <div class="card"><h3>Revenue</h3><h2 class="text-green">${fC(rev.s)}</h2><p style="font-size:.8em;color:var(--text-muted)">before tax</p></div>
        <div class="card"><h3>Expenses</h3><h2 class="text-red">${fC(exp.e)}</h2><p style="font-size:.8em;color:var(--text-muted)">before tax · ${exp.cnt} items</p></div>
        <div class="card"><h3>Net Profit</h3><h2 style="color:${np>=0?'var(--green)':'var(--red)'};">${fC(np)}</h2></div>
      </div>
      <div class="card" style="margin-top:16px"><h3>Top 5 Items</h3>${topHtml}</div>
      <div class="chart-row"><div class="chart-box"><h3>Revenue vs Expense</h3><canvas id="chBar" height="140"></canvas></div><div class="chart-box"><h3>Monthly Trend</h3><canvas id="chLine" height="140"></canvas></div></div>`;

    makeChart('chBar',{type:'bar',data:{labels:['Revenue','Expenses','Net Profit'],datasets:[{data:[rev.s,exp.e,np],backgroundColor:['#27AE60','#C0392B','#8B6F4E'],borderRadius:6}]},options:{plugins:{legend:{display:false}},scales:{y:{beginAtZero:true}}}});
    if(moAll.length>0)makeChart('chLine',{type:'line',data:{labels:moAll.map(m=>m.m),datasets:[{label:'Revenue',data:moAll.map(m=>m.r),borderColor:'#27AE60',backgroundColor:'rgba(39,174,96,.1)',fill:true,tension:.3},{label:'Expenses',data:moAll.map(m=>m.e),borderColor:'#C0392B',backgroundColor:'rgba(192,57,43,.1)',fill:true,tension:.3}]},options:{plugins:{legend:{position:'bottom'}},scales:{y:{beginAtZero:true}}}});
  }
};

// ============================================================
// COMPANY INFO
// ============================================================
async function loadCompanyInfo(){destroyCharts();$('#hd').innerText='Company Info';
  const ci=(await apiQuery("SELECT * FROM company_info WHERE id=1")).data[0]||{};
  $('#ct').innerHTML=`<div class="card" style="max-width:650px">
    <h3 style="font-size:1em;margin-bottom:16px">Company Information</h3>
    <div class="fg"><label>Company Name</label><input id="ciName" value="${esc(ci.name||'')}"></div>
    <div class="fg"><label>Address</label><input id="ciAddr" value="${esc(ci.address||'')}"></div>
    <div class="fg"><label>Contact</label><input id="ciPhone" value="${esc(ci.contact||'')}"></div>
    <div class="fg"><label>Notes</label><textarea id="ciNotes">${esc(ci.notes||'')}</textarea></div>
    <h3 style="font-size:1em;margin:20px 0 12px">Tax Rates (%)</h3>
    <div class="info-box">💡 PO 생성 시 기본 세율로 자동 적용됩니다. 주문별로 수정 가능합니다.</div>
    <div class="fg-row">
      <div class="fg"><label>GST (%)</label><input type="number" id="ciGST" value="${ci.tax_gst||0}" step="0.01" min="0"></div>
      <div class="fg"><label>PST (%)</label><input type="number" id="ciPST" value="${ci.tax_pst||0}" step="0.01" min="0"></div>
      <div class="fg"><label>HST (%)</label><input type="number" id="ciHST" value="${ci.tax_hst||0}" step="0.01" min="0"></div>
    </div>
    <div style="text-align:right;margin-top:20px"><button class="btn green" onclick="saveCompanyInfo()" style="padding:12px 30px">Save</button></div>
    <div id="ciMsg"></div>
  </div>
  <div class="card" style="max-width:650px;margin-top:20px">
    <h3 style="font-size:1em;margin-bottom:16px">🗺️ Google Maps (Delivery Optimization)</h3>
    <div class="info-box">💡 배달 최적화에 사용됩니다. Google Cloud Console에서 Directions API와 Geocoding API를 활성화하고 API 키를 입력하세요.</div>
    <div class="fg"><label>Google Maps API Key</label><input id="ciGmapKey" value="${esc(ci.gmap_api_key||'')}" placeholder="AIza..."></div>
    <div class="fg"><label>Store Address (출발지)</label>
      <div style="display:flex;gap:8px;align-items:center">
        <input id="ciStoreAddr" value="${esc(ci.store_address||'')}" placeholder="123 Main St, Toronto, ON" style="flex:1">
        <button class="btn" onclick="geocodeStoreAddr()">📍 Verify</button>
      </div>
    </div>
    <div id="ciStoreCoords" style="font-size:.85em;color:var(--text-muted);margin-top:4px">${ci.store_lat&&ci.store_lat!==0?`✅ ${ci.store_lat.toFixed(6)}, ${ci.store_lng.toFixed(6)}`:''}</div>
    <div style="text-align:right;margin-top:16px"><button class="btn green" onclick="saveGmapSettings()">Save Maps Settings</button></div>
    <div id="ciGmapMsg"></div>
  </div>
  <div class="card" style="max-width:650px;margin-top:20px">
    <h3 style="font-size:1em;margin-bottom:12px">📷 영수증 자동 인식 (Azure)</h3>
    <div class="info-box" style="font-size:.85em">영수증 인식은 Supabase의 서버 함수(<strong>analyze-receipt</strong>)가 Azure로 처리합니다. Azure 엔드포인트와 키는 앱에 넣지 않고, Supabase → Edge Functions → <strong>Secrets</strong>에 <code>AZURE_DI_ENDPOINT</code>, <code>AZURE_DI_KEY</code>로 저장합니다. (설치 가이드 참고)</div>
    <div id="aiUsage" style="font-size:.85em;color:var(--text-muted)"></div>
    <div style="display:flex;gap:8px;justify-content:flex-end;margin-top:12px"><button class="btn" onclick="aiTestConn()">🔌 연결 테스트</button></div>
    <div id="aiMsg"></div>
  </div>
  <div class="card" style="max-width:650px;margin-top:20px">
    <h3 style="font-size:1em;margin-bottom:12px">📱 휴대폰 앱 연결</h3>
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
  aiMsg(r.ok?'<div class="info-box success" style="margin-top:8px">✅ 서버 함수와 Azure가 모두 연결되었습니다.</div>':`<div class="info-box err" style="margin-top:8px">❌ ${esc(r.error)}</div>`);
};
window.showMobileQr=async()=>{
  const r=await api.mobileQr();const b=$('#qrBox');if(!b)return;
  if(!r.ok){b.innerHTML=`<div class="info-box err" style="margin-top:8px">❌ ${esc(r.error)}</div>`;return;}
  b.innerHTML=`<img src="${esc(r.qr)}" alt="QR" style="margin-top:10px;width:220px;height:220px;image-rendering:pixelated"><div style="font-size:.8em;color:var(--text-muted);margin-top:4px">휴대폰 앱 주소: ${esc(r.appUrl)}</div>`;
  $('#qrBtn').style.display='none';
};

window.saveCompanyInfo=async()=>{
  await apiRun("UPDATE company_info SET name=?,address=?,contact=?,notes=?,tax_gst=?,tax_pst=?,tax_hst=? WHERE id=1",
    [$('#ciName').value,$('#ciAddr').value,$('#ciPhone').value,$('#ciNotes').value,
     parseFloat($('#ciGST').value)||0,parseFloat($('#ciPST').value)||0,parseFloat($('#ciHST').value)||0]);
  $('#ciMsg').innerHTML='<div class="info-box success" style="margin-top:12px">✅ Saved</div>';
  setTimeout(()=>{const m=$('#ciMsg');if(m)m.innerHTML='';},2000);
};

window.geocodeStoreAddr=async()=>{
  const addr=$('#ciStoreAddr').value.trim();
  if(!addr){$('#ciGmapMsg').innerHTML='<div class="info-box err" style="margin-top:8px">주소를 입력하세요</div>';return;}
  const key=$('#ciGmapKey').value.trim();
  if(!key){$('#ciGmapMsg').innerHTML='<div class="info-box err" style="margin-top:8px">API Key를 먼저 입력하세요</div>';return;}
  // Temporarily save key for geocoding
  await apiRun("UPDATE company_info SET gmap_api_key=? WHERE id=1",[key]);
  $('#ciGmapMsg').innerHTML='<div class="info-box" style="margin-top:8px">📍 Verifying address...</div>';
  const r=await api.gmapGeocode(addr);
  if(r.ok){
    $('#ciStoreCoords').innerHTML=`✅ ${esc(r.formatted)}<br>Lat: ${r.lat.toFixed(6)}, Lng: ${r.lng.toFixed(6)}`;
    await apiRun("UPDATE company_info SET store_address=?,store_lat=?,store_lng=? WHERE id=1",[addr,r.lat,r.lng]);
    $('#ciGmapMsg').innerHTML='<div class="info-box success" style="margin-top:8px">✅ Address verified and saved</div>';
  } else {
    $('#ciStoreCoords').innerHTML='';
    $('#ciGmapMsg').innerHTML=`<div class="info-box err" style="margin-top:8px">❌ ${esc(r.error)}</div>`;
  }
  setTimeout(()=>{const m=$('#ciGmapMsg');if(m)m.innerHTML='';},4000);
};

window.saveGmapSettings=async()=>{
  const key=$('#ciGmapKey').value.trim();
  const addr=$('#ciStoreAddr').value.trim();
  await apiRun("UPDATE company_info SET gmap_api_key=?,store_address=? WHERE id=1",[key,addr]);
  $('#ciGmapMsg').innerHTML='<div class="info-box success" style="margin-top:8px">✅ Maps settings saved</div>';
  setTimeout(()=>{const m=$('#ciGmapMsg');if(m)m.innerHTML='';},2000);
};

// ============================================================
// MATERIALS (Raw Materials Management)
// ============================================================
async function loadMaterials(){destroyCharts();$('#hd').innerText='재고관리';
  $('#ct').innerHTML=`<div class="btn-group"><button class="btn" onclick="addMaterial()">+ Add Item</button><button class="btn blue" onclick="manageMaterialDB()">📋 Item List</button></div>
    <div class="info-box">💡 재고 품목을 등록하고 입고/사용 수량을 관리합니다. 재고가 알림 수량 이하로 내려가면 대시보드에 표시됩니다.</div>
    <div class="search-bar"><input id="matSrch" placeholder="Search item name..." oninput="renderMats(1)"></div>
    <div id="matT"><div class="loading">로딩 중...</div></div>`;renderMats(1);}
let _matPg=1;
window.renderMats=async(pg)=>{_matPg=pg||1;showLoading('#matT');const s=$('#matSrch')?.value||'';
  let w='1=1',p=[];if(s){w+=" AND LOWER(m.name) LIKE LOWER(?)";p.push('%'+s+'%');}
  const tot=(await apiQuery(`SELECT COUNT(*) as c FROM materials m WHERE ${w}`,p)).data[0]?.c||0;
  const off=(_matPg-1)*PG;
  const ms=(await apiQuery(`SELECT m.* FROM materials m WHERE ${w} ORDER BY m.name LIMIT ${PG} OFFSET ${off}`,p)).data;
  $('#matT').innerHTML=`<table><tr><th>Item</th><th>Quantity</th><th>UOM</th><th>Alert Qty</th><th>Status</th><th>Actions</th></tr>
    ${ms.length===0?'<tr><td colspan="6" style="text-align:center;color:var(--text-muted)">No items</td></tr>':''}
    ${ms.map(m=>`<tr>
      <td class="text-bold">${esc(m.name)}</td>
      <td>${Number(m.quantity).toFixed(2)}</td>
      <td>${esc(m.uom)}</td>
      <td>${Number(m.alert_qty).toFixed(2)}</td>
      <td>${m.quantity<=m.alert_qty&&m.alert_qty>0?'<span class="badge badge-red">⚠️ Low</span>':'<span class="badge badge-green">OK</span>'}</td>
      <td><button class="act-btn" onclick="adjustMat(${m.id})">+/- Adjust</button><button class="act-btn" onclick="editMat(${m.id})">Edit</button><button class="act-btn del" onclick="delMat(${m.id})">Del</button></td>
    </tr>`).join('')}</table>${renderPager(tot,_matPg,'renderMats')}`;
};

window.addMaterial=async()=>{
  const mdb=(await apiQuery("SELECT * FROM material_db ORDER BY name")).data;
  const uoms=['Bottle','Kg','Ml','Box','NMB'];
  openM(`<h3>Add Item</h3>
    <div class="fg"><label>Item Name *</label>
      <select id="matName"><option value="">Select...</option>${mdb.map(m=>`<option value="${esc(m.name)}">${esc(m.name)}</option>`).join('')}</select>
    </div>
    <div class="fg"><label>Quantity *</label><input type="number" id="matQty" value="0" step="0.01"></div>
    <div class="fg"><label>UOM *</label><select id="matUom">${uoms.map(u=>`<option value="${esc(u)}">${esc(u)}</option>`).join('')}</select></div>
    <div class="fg"><label>Alert Quantity</label><input type="number" id="matAlert" value="0" step="0.01"></div>
    <div style="text-align:right;margin-top:16px"><button class="btn gray" onclick="closeM()" style="margin-right:8px">Cancel</button><button class="btn" onclick="saveMaterial()">Save</button></div>`);
};

window.saveMaterial=async()=>{
  if(!validate([{id:'matName',label:'Item',type:'select'},{id:'matQty',label:'Quantity',type:'number',min:0}]))return;
  const name=$('#matName').value,qty=parseFloat($('#matQty').value)||0,uom=$('#matUom').value,alertQty=parseFloat($('#matAlert').value)||0;
  // Check if already exists
  const exists=(await apiQuery("SELECT id FROM materials WHERE name=?",[name])).data;
  if(exists.length>0){showInlineErr('Item already exists. Use Adjust to change quantity.');return;}
  await apiRun("INSERT INTO materials (name,quantity,uom,alert_qty) VALUES (?,?,?,?)",[name,qty,uom,alertQty]);
  closeM();renderMats();
};

window.editMat=async(id)=>{
  const m=(await apiQuery("SELECT * FROM materials WHERE id=?",[id])).data[0];
  const uoms=['Bottle','Kg','Ml','Box','NMB'];
  openM(`<h3>Edit Item</h3>
    <div class="fg"><label>Item Name</label><input id="matName" value="${esc(m.name)}" disabled style="background:#eee"></div>
    <div class="fg"><label>Current Qty: <strong>${Number(m.quantity).toFixed(2)} ${esc(m.uom)}</strong></label></div>
    <div class="fg"><label>UOM</label><select id="matUom">${uoms.map(u=>`<option value="${esc(u)}" ${m.uom===u?'selected':''}>${esc(u)}</option>`).join('')}</select></div>
    <div class="fg"><label>Alert Quantity</label><input type="number" id="matAlert" value="${m.alert_qty}" step="0.01"></div>
    <div style="text-align:right;margin-top:16px"><button class="btn gray" onclick="closeM()" style="margin-right:8px">Cancel</button><button class="btn" onclick="updateMat(${id})">Save</button></div>`);
};

window.updateMat=async(id)=>{
  await apiRun("UPDATE materials SET uom=?,alert_qty=? WHERE id=?",[$('#matUom').value,parseFloat($('#matAlert').value)||0,id]);
  closeM();renderMats();
};

window.adjustMat=async(id)=>{
  const m=(await apiQuery("SELECT * FROM materials WHERE id=?",[id])).data[0];
  openM(`<h3>Adjust: ${esc(m.name)}</h3>
    <div class="info-box">Current: <strong>${Number(m.quantity).toFixed(2)} ${esc(m.uom)}</strong></div>
    <div class="fg"><label>Type</label><select id="adjType"><option value="add">➕ Add (received)</option><option value="use">➖ Use (consumed)</option></select></div>
    <div class="fg"><label>Quantity *</label><input type="number" id="adjQty" value="0" step="0.01" min="0"></div>
    <div style="text-align:right;margin-top:16px"><button class="btn gray" onclick="closeM()" style="margin-right:8px">Cancel</button><button class="btn blue" onclick="saveAdjMat(${id})">Apply</button></div>`);
};

window.saveAdjMat=async(id)=>{
  if(!validate([{id:'adjQty',label:'Quantity',type:'number',min:0.01}]))return;
  const r=await api.adjustMaterial(id,$('#adjType').value,parseFloat($('#adjQty').value)||0);
  if(!r.ok){showInlineErr(esc(r.error||'Failed'));return;}
  closeM();renderMats();
};

window.delMat=async(id)=>{if(!confirm('Delete this material?'))return;
  await apiRun("DELETE FROM materials WHERE id=?",[id]);renderMats();};

// Material DB management
window.manageMaterialDB=()=>{
  openM(`<h3>📋 Item List</h3>
    <div class="info-box">재고 품목 등록 화면의 선택 목록에 나오는 품목 이름을 관리합니다.</div>
    <div class="fg-row"><div class="fg" style="flex:1"><input id="newMatDB" placeholder="New item name..."></div><button class="btn" onclick="addMatDB()" style="align-self:flex-end;margin-bottom:12px">Add</button></div>
    <div id="matDBList"><div class="loading">로딩 중...</div></div>`);
  renderMatDB();
};

window.renderMatDB=async()=>{
  const ms=(await apiQuery("SELECT * FROM material_db ORDER BY name")).data;
  const el=$('#matDBList');if(!el)return;
  el.innerHTML=ms.length===0?'<p style="color:var(--text-muted)">No items</p>':
    `<table><tr><th>Name</th><th>Action</th></tr>${ms.map(m=>`<tr><td>${esc(m.name)}</td><td><button class="act-btn del" onclick="delMatDB(${m.id})">Delete</button></td></tr>`).join('')}</table>`;
};

window.addMatDB=async()=>{const n=$('#newMatDB')?.value?.trim();if(!n)return;
  const exists=(await apiQuery("SELECT id FROM material_db WHERE name=?",[n])).data;
  if(exists.length>0){showInlineErr('Already exists');return;}
  await apiRun("INSERT INTO material_db (name) VALUES (?)",[n]);$('#newMatDB').value='';renderMatDB();};
window.delMatDB=async(id)=>{await apiRun("DELETE FROM material_db WHERE id=?",[id]);renderMatDB();};

// ============================================================
// CUSTOMERS (Individual C-XX / Business I-XX)
// ============================================================
async function loadCust(){destroyCharts();$('#hd').innerText='거래처 관리';
  const tot=(await apiQuery("SELECT COUNT(*) as c FROM customers")).data[0]?.c||0;
  const indCnt=(await apiQuery("SELECT COUNT(*) as c FROM customers WHERE type='individual'")).data[0]?.c||0;
  const bizCnt=(await apiQuery("SELECT COUNT(*) as c FROM customers WHERE type='business'")).data[0]?.c||0;
  $('#ct').innerHTML=`<div class="btn-group"><button class="btn" onclick="addCust('individual')">+ Individual Customer (C-)</button><button class="btn blue" onclick="addCust('business')">+ Business Customer (I-)</button></div>
    <div class="info-box">Total: <strong>${tot}</strong> (Individual: ${indCnt} / Business: ${bizCnt})</div>
    <div class="filter-bar">
      <div class="fg"><label>Type</label><select id="custTypeF" onchange="renderCusts()"><option value="">All</option><option value="individual">Individual (C-)</option><option value="business">Business (I-)</option></select></div>
      <div class="fg" style="flex:1"><label>Search (Name or ID)</label><input id="custSrch" placeholder="Name or customer ID..." oninput="renderCusts()"></div>
    </div>
    <div id="cuT"><div class="loading">로딩 중...</div></div>`;renderCusts(1);}
let _custPg=1;
window.renderCusts=async(pg)=>{_custPg=pg||1;showLoading('#cuT');
  const s=$('#custSrch')?.value||'',ty=$('#custTypeF')?.value||'';
  let w='1=1',p=[];
  if(ty){w+=" AND c.type=?";p.push(ty);}
  if(s){w+=" AND (LOWER(c.name) LIKE LOWER(?) OR LOWER(c.cust_id) LIKE LOWER(?))";p.push('%'+s+'%','%'+s+'%');}
  const tot=(await apiQuery(`SELECT COUNT(*) as c FROM customers c WHERE ${w}`,p)).data[0]?.c||0;
  const off=(_custPg-1)*PG;
  const cs=(await apiQuery(`SELECT c.* FROM customers c WHERE ${w} ORDER BY c.cust_id LIMIT ${PG} OFFSET ${off}`,p)).data;
  $('#cuT').innerHTML=`<table><tr><th>ID</th><th>Type</th><th>Name</th><th>Phone</th><th>Address</th><th>Discount</th><th>Actions</th></tr>
    ${cs.length===0?'<tr><td colspan="7" style="text-align:center;color:var(--text-muted)">No customers</td></tr>':''}
    ${cs.map(c=>`<tr>
      <td class="text-bold">${esc(c.cust_id)}</td>
      <td><span class="badge ${c.type==='individual'?'badge-green':'badge-blue'}">${c.type==='individual'?'Individual':'Business'}</span></td>
      <td class="text-bold">${esc(c.name)}</td>
      <td>${esc(c.phone||'-')}</td>
      <td>${esc(c.address||'-')}</td>
      <td>${c.type==='business'&&c.discount_rate>0?c.discount_rate+'%':'-'}</td>
      <td><button class="act-btn" onclick="editCust(${c.id})">Edit</button><button class="act-btn del" onclick="delCust(${c.id})">Del</button></td>
    </tr>`).join('')}</table>${renderPager(tot,_custPg,'renderCusts')}`;
};

// 고객 ID는 저장할 때 main 프로세스에서 정합니다. (삭제한 번호는 다시 쓰지 않음, electron/po-service.js)
async function getNextCustId(type){const r=await api.peekCustId(type);return r.ok?r.custId:'';}

window.addCust=async(type)=>{
  const nextId=await getNextCustId(type);
  const typeLabel=type==='individual'?'Individual Customer':'Business Customer';
  openM(`<h3>${esc(typeLabel)} Registration</h3>
    <div class="info-box">Auto-assigned ID: <strong>${esc(nextId)}</strong></div>
    <div class="fg"><label>Name *</label><input id="cuN"></div>
    <div class="fg"><label>Phone</label><input id="cuP"></div>
    <div class="fg"><label>Address</label><input id="cuA"></div>
    ${type==='business'?'<div class="fg"><label>Discount Rate (%)</label><input type="number" id="cuDR" value="0" step="0.1" min="0" max="100"></div>':''}
    <input type="hidden" id="cuType" value="${type}">
    <div style="text-align:right;margin-top:16px"><button class="btn gray" onclick="closeM()" style="margin-right:8px">Cancel</button><button class="btn" onclick="saveCust()">Save</button></div>`);
};

window.saveCust=async()=>{
  if(!validate([{id:'cuN',label:'Name',type:'required'}]))return;
  const type=$('#cuType').value;
  const r=await api.addCustomer({type,name:$('#cuN').value,phone:$('#cuP').value||'',address:$('#cuA').value||'',discountRate:parseFloat($('#cuDR')?.value)||0});
  if(!r.ok){showInlineErr('Save failed: '+esc(r.error||'Unknown error'));return;}
  closeM();loadCust();
};

window.editCust=async(id)=>{
  const c=(await apiQuery("SELECT * FROM customers WHERE id=?",[id])).data[0];
  openM(`<h3>Edit Customer</h3>
    <div class="info-box">ID: <strong>${esc(c.cust_id)}</strong> | Type: ${c.type==='individual'?'Individual':'Business'}</div>
    <div class="fg"><label>Name *</label><input id="cuN" value="${esc(c.name)}"></div>
    <div class="fg"><label>Phone</label><input id="cuP" value="${esc(c.phone)}"></div>
    <div class="fg"><label>Address</label><input id="cuA" value="${esc(c.address)}"></div>
    ${c.type==='business'?`<div class="fg"><label>Discount Rate (%)</label><input type="number" id="cuDR" value="${c.discount_rate||0}" step="0.1" min="0" max="100"></div>`:''}
    <input type="hidden" id="cuType" value="${esc(c.type)}">
    <div style="text-align:right;margin-top:16px"><button class="btn gray" onclick="closeM()" style="margin-right:8px">Cancel</button><button class="btn" onclick="updateCust(${id})">Save</button></div>`);
};

window.updateCust=async(id)=>{
  if(!validate([{id:'cuN',label:'Name',type:'required'}]))return;
  const type=$('#cuType')?.value||'individual';
  const dr=type==='business'?(parseFloat($('#cuDR')?.value)||0):0;
  await apiRun("UPDATE customers SET name=?,phone=?,address=?,discount_rate=? WHERE id=?",[$('#cuN').value.trim(),$('#cuP').value,$('#cuA').value,dr,id]);
  closeM();loadCust();
};
window.delCust=async(id)=>{if(!confirm('Delete?'))return;await apiRun("DELETE FROM customers WHERE id=?",[id]);loadCust();};

// ============================================================
// CATALOG (Product Registration - simple: name, price, note)
// ============================================================
async function loadCatalog(){destroyCharts();$('#hd').innerText='제품 등록';
  $('#ct').innerHTML=`<div class="btn-group"><button class="btn" onclick="addCatalog()">+ Add Product</button></div>
    <div class="info-box">💡 Register products with prices. These will be used when creating POs.</div>
    <div class="search-bar"><input id="catSrch" placeholder="Search product name..." oninput="renderCatalog()"></div>
    <div id="catT"><div class="loading">로딩 중...</div></div>`;renderCatalog(1);}
let _catPg=1;
window.renderCatalog=async(pg)=>{_catPg=pg||1;showLoading('#catT');const s=$('#catSrch')?.value||'';
  let w='1=1',p=[];if(s){w+=" AND LOWER(name) LIKE LOWER(?)";p.push('%'+s+'%');}
  const tot=(await apiQuery(`SELECT COUNT(*) as c FROM catalog WHERE ${w}`,p)).data[0]?.c||0;
  const off=(_catPg-1)*PG;
  const cs=(await apiQuery(`SELECT * FROM catalog WHERE ${w} ORDER BY name LIMIT ${PG} OFFSET ${off}`,p)).data;
  $('#catT').innerHTML=`<table><tr><th>Product Name</th><th>Price</th><th>Note</th><th>Actions</th></tr>
    ${cs.length===0?'<tr><td colspan="4" style="text-align:center;color:var(--text-muted)">No products</td></tr>':''}
    ${cs.map(c=>`<tr>
      <td class="text-bold">${esc(c.name)}</td>
      <td class="text-green text-bold">${fC(c.price)}</td>
      <td>${esc(c.note||'-')}</td>
      <td><button class="act-btn" onclick="editCatalog(${c.id})">Edit</button><button class="act-btn del" onclick="delCatalog(${c.id})">Del</button></td>
    </tr>`).join('')}</table>${renderPager(tot,_catPg,'renderCatalog')}`;
};

window.addCatalog=()=>openM(`<h3>Add Product</h3>
  <div class="fg"><label>Product Name *</label><input id="catN"></div>
  <div class="fg"><label>Price ($) *</label><input type="number" id="catP" value="0" step="0.01" placeholder="$ 0.00"></div>
  <div class="fg"><label>Note</label><textarea id="catNote"></textarea></div>
  <div style="text-align:right;margin-top:16px"><button class="btn gray" onclick="closeM()" style="margin-right:8px">Cancel</button><button class="btn" onclick="saveCatalog()">Save</button></div>`);

window.saveCatalog=async()=>{
  if(!validate([{id:'catN',label:'Product Name',type:'required'},{id:'catP',label:'Price',type:'number',min:0}]))return;
  await apiRun("INSERT INTO catalog (name,price,note) VALUES (?,?,?)",[$('#catN').value.trim(),parseFloat($('#catP').value)||0,$('#catNote').value]);
  closeM();renderCatalog();
};

window.editCatalog=async(id)=>{
  const c=(await apiQuery("SELECT * FROM catalog WHERE id=?",[id])).data[0];
  openM(`<h3>Edit Product</h3>
    <div class="fg"><label>Product Name *</label><input id="catN" value="${esc(c.name)}"></div>
    <div class="fg"><label>Price ($) *</label><input type="number" id="catP" value="${c.price}" step="0.01" placeholder="$ 0.00"></div>
    <div class="fg"><label>Note</label><textarea id="catNote">${esc(c.note)}</textarea></div>
    <div style="text-align:right;margin-top:16px"><button class="btn gray" onclick="closeM()" style="margin-right:8px">Cancel</button><button class="btn" onclick="updateCatalog(${id})">Save</button></div>`);
};

window.updateCatalog=async(id)=>{
  if(!validate([{id:'catN',label:'Product Name',type:'required'},{id:'catP',label:'Price',type:'number',min:0}]))return;
  await apiRun("UPDATE catalog SET name=?,price=?,note=? WHERE id=?",[$('#catN').value.trim(),parseFloat($('#catP').value)||0,$('#catNote').value,id]);
  closeM();renderCatalog();
};
window.delCatalog=async(id)=>{if(!confirm('Delete?'))return;await apiRun("DELETE FROM catalog WHERE id=?",[id]);renderCatalog();};

let _poPg=1;let _poSort='date_desc';let _poUndeliv=false;
async function loadPO(){destroyCharts();$('#hd').innerText='PO Create';
  const gmapOn=(await apiQuery("SELECT gmap_api_key,store_lat FROM company_info WHERE id=1")).data[0];
  const showGmap=gmapOn&&gmapOn.gmap_api_key&&gmapOn.store_lat;
  $('#ct').innerHTML=`<div class="btn-group"><button class="btn green" onclick="createPO()">+ New PO</button>${showGmap?`<button class="btn blue" onclick="openDeliveryOptimizer()">🚚 배달 최적화</button>`:''}</div>
    <div class="filter-bar">
      <div class="fg"><label>From</label><input type="date" id="poFrom" value="${_f.po.from}"></div>
      <div class="fg"><label>To</label><input type="date" id="poTo" value="${_f.po.to}"></div>
      <div class="fg" style="flex:1"><label>Search (Customer Name/ID)</label><div style="position:relative"><input id="poSrch" placeholder="Customer name or ID..." value="${esc(_f.po.sr)}" autocomplete="off"></div></div>
      <div class="fg"><label>Sort</label><select id="poSortSel" onchange="_poSort=this.value;refreshPO(1)">
        <option value="date_desc"${_poSort==='date_desc'?' selected':''}>Order Date ↓</option>
        <option value="date_asc"${_poSort==='date_asc'?' selected':''}>Order Date ↑</option>
        <option value="del_asc"${_poSort==='del_asc'?' selected':''}>Delivery Date ↑ (빠른순)</option>
        <option value="del_desc"${_poSort==='del_desc'?' selected':''}>Delivery Date ↓</option>
      </select></div>
      <button class="btn ${_poUndeliv?'red':''}" id="poUndelBtn" onclick="_poUndeliv=!_poUndeliv;this.className='btn '+(_poUndeliv?'red':'');this.textContent=_poUndeliv?'🚚 배달전 ON':'🚚 배달전';refreshPO(1)" style="white-space:nowrap">${_poUndeliv?'🚚 배달전 ON':'🚚 배달전'}</button>
      <button class="btn" onclick="refreshPO(1)">Search</button>
    </div>
    <div id="poT"><div class="loading">로딩 중...</div></div>`;
  // Setup autocomplete for search
  setTimeout(()=>{
    setupAutocomplete('poSrch',async(val)=>{
      const cs=(await apiQuery("SELECT cust_id,name FROM customers WHERE LOWER(name) LIKE LOWER(?) OR LOWER(cust_id) LIKE LOWER(?) LIMIT 8",['%'+val+'%','%'+val+'%'])).data;
      return cs.map(c=>({display:`${esc(c.cust_id)} - ${esc(c.name)}`,value:c.name,cust_id:c.cust_id}));
    },(item)=>{$('#poSrch').value=item.value;});
  },100);
  refreshPO(1);
}

window.refreshPO=async(pg)=>{_poPg=pg||1;showLoading('#poT');
  _f.po.from=$('#poFrom').value;_f.po.to=$('#poTo').value;_f.po.sr=$('#poSrch').value;
  const from=_f.po.from,to=_f.po.to,sr=_f.po.sr;
  let w="po.order_date>=? AND po.order_date<=?",p=[from,to];
  if(sr){w+=" AND (LOWER(c.name) LIKE LOWER(?) OR LOWER(c.cust_id) LIKE LOWER(?))";p.push('%'+sr+'%','%'+sr+'%');}
  if(_poUndeliv){w+=" AND po.delivered=0";}
  const sortMap={date_desc:'po.order_date DESC,po.id DESC',date_asc:'po.order_date ASC,po.id ASC',del_asc:"CASE WHEN po.delivery_date='' OR po.delivery_date IS NULL THEN 1 ELSE 0 END,po.delivery_date ASC,po.id ASC",del_desc:"CASE WHEN po.delivery_date='' OR po.delivery_date IS NULL THEN 1 ELSE 0 END,po.delivery_date DESC,po.id DESC"};
  const orderBy=sortMap[_poSort]||sortMap.date_desc;
  const tot=(await apiQuery(`SELECT COUNT(*) as cnt FROM purchase_orders po LEFT JOIN customers c ON po.customer_id=c.id WHERE ${w}`,p)).data[0]?.cnt||0;
  const off=(_poPg-1)*PG;
  const pos=(await apiQuery(`SELECT po.*,c.name as cn,c.cust_id as ccid,c.type as ctype FROM purchase_orders po LEFT JOIN customers c ON po.customer_id=c.id WHERE ${w} ORDER BY ${orderBy} LIMIT ${PG} OFFSET ${off}`,p)).data;

  // Summary
  const sm=(await apiQuery(`SELECT COALESCE(SUM(po.total),0) as t FROM purchase_orders po LEFT JOIN customers c ON po.customer_id=c.id WHERE ${w} AND ${ACT_PO_A}`,p)).data[0];

  // Batch load items for all POs in one query (fixes N+1)
  const poIds=pos.map(po=>po.id);
  let itemsByPo={};
  if(poIds.length>0){
    const allItems=(await apiQuery(`SELECT pi.po_id,pi.product_name,pi.qty,cat.name as pname FROM po_items pi LEFT JOIN catalog cat ON pi.catalog_id=cat.id WHERE pi.po_id IN (${poIds.join(',')})`,[])).data;
    for(const it of allItems){if(!itemsByPo[it.po_id])itemsByPo[it.po_id]=[];itemsByPo[it.po_id].push(it);}
  }

  let tbl='';
  for(const po of pos){
    const items=itemsByPo[po.id]||[];
    const itemStr=items.map(it=>`${esc(it.product_name||it.pname)} x${it.qty}`).join(', ');
    const stBadge=po.payment_status==='Paid'?'badge-green':po.payment_status==='Partial'?'badge-orange':po.payment_status==='Cancelled'?'badge-dark':'badge-red';
    const cType=po.ctype||'individual';
    const paidAmt=po.paid_amount||0;
    const os=po.order_status||'';
    const osBadge=os==='pending'?'badge-orange':os==='accepted'?'badge-green':os==='canceled'||os==='cancelled'?'badge-dark':os==='rejected'?'badge-red':os==='missed'?'badge-red':'';
    const osLabel=os==='pending'?'⏳ Pending':os==='accepted'?'✅ Accepted':os==='canceled'||os==='cancelled'?'⛔ Cancelled':os==='rejected'?'❌ Rejected':os==='missed'?'⚠️ Missed':'';
    const dlv=po.delivered?1:0;
    const dlvIcon=dlv?'<span style="color:#27AE60;cursor:pointer" title="배송완료 — 클릭하여 취소">✅</span>':'<span style="color:#CCC;cursor:pointer" title="클릭하여 배송완료 처리">⬜</span>';
    tbl+=`<tr${os==='canceled'||os==='cancelled'?' style="opacity:0.5"':''}>
      <td>${esc(po.order_date)}</td>
      <td><span class="badge ${cType==='individual'?'badge-green':'badge-blue'}" style="font-size:.7em">${cType==='individual'?'C':'I'}</span> <strong>${esc(po.ccid||'')}</strong> ${esc(po.cn||'-')}</td>
      <td>${osLabel?`<span class="badge ${osBadge}">${osLabel}</span>`:'-'}</td>
      <td>${esc(po.delivery_date||'-')}</td>
      <td onclick="toggleDelivered(${po.id},${dlv})" style="cursor:pointer;text-align:center">${dlvIcon}</td>
      <td style="max-width:180px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(itemStr||'-')}</td>
      <td class="text-green text-bold">${fC(po.total)}</td>
      <td><span class="badge ${po.payment_method==='CASH'?'badge-green':'badge-blue'}">${esc(po.payment_method)}</span></td>
      <td style="cursor:pointer" onclick="togglePayStatus(${po.id})"><span class="badge ${stBadge}">${esc(po.payment_status||'Unpaid')}</span>${po.payment_status==='Partial'?`<div style="font-size:.75em;color:var(--text-muted);margin-top:2px">${fC(paidAmt)} / ${fC(po.total)}</div>`:''}</td>
      <td>${cType==='business'?(po.invoice_date?`<span class="badge badge-purple" title="Issued ${esc(po.invoice_date)}">✓ ${esc(po.invoice_date)}</span>`:`<span style="color:var(--text-light)">—</span>`):''}</td>
      <td><button class="act-btn" onclick="viewPO(${po.id})">View</button>${cType==='business'?`<button class="act-btn" onclick="genInvoice(${po.id})" style="color:var(--blue)">${po.invoice_date?'Re-issue':'Invoice'}</button>`:''}<button class="act-btn" onclick="editPO(${po.id})">Edit</button><button class="act-btn del" onclick="delPO(${po.id})">Del</button></td>
    </tr>`;
  }

  $('#poT').innerHTML=`<div class="summary-row"><div class="summary-item"><div class="label">Total Revenue</div><div class="value text-green">${fC(sm.t)}</div></div><div class="summary-item"><div class="label">Orders</div><div class="value">${fN(tot)}</div></div></div>
    <table><tr><th>Order Date</th><th>Customer</th><th>Order</th><th>Delivery</th><th>🚚</th><th>Items</th><th>Total</th><th>Payment</th><th>Status</th><th>Invoice</th><th>Actions</th></tr>
    ${tbl||'<tr><td colspan="11" style="text-align:center;color:var(--text-muted)">No POs found</td></tr>'}</table>${renderPager(tot,_poPg,'refreshPO')}`;
};

// PO detail view
window.viewPO=async(id)=>{
  const po=(await apiQuery("SELECT po.*,c.name as cn,c.cust_id as ccid,c.phone as cph,c.address as caddr,c.type as ctype FROM purchase_orders po LEFT JOIN customers c ON po.customer_id=c.id WHERE po.id=?",[id])).data[0];
  if(!po)return;
  const items=(await apiQuery("SELECT pi.*,cat.name as pname FROM po_items pi LEFT JOIN catalog cat ON pi.catalog_id=cat.id WHERE pi.po_id=?",[id])).data;
  const stBadge=po.payment_status==='Paid'?'badge-green':po.payment_status==='Partial'?'badge-orange':po.payment_status==='Cancelled'?'badge-dark':'badge-red';
  const disType=po.discount_type||'$';
  const discAmt=disType==='%'?(po.subtotal*po.discount/100):po.discount;
  const paidAmt=po.paid_amount||0;const remAmt=po.total-paidAmt;
  const os=po.order_status||'';
  const osBadge=os==='pending'?'badge-orange':os==='accepted'?'badge-green':os==='canceled'||os==='cancelled'?'badge-dark':os==='rejected'?'badge-red':os==='missed'?'badge-red':'';
  const osLabel=os==='pending'?'⏳ Pending':os==='accepted'?'✅ Accepted':os==='canceled'||os==='cancelled'?'⛔ Cancelled':os==='rejected'?'❌ Rejected':os==='missed'?'⚠️ Missed':os?esc(os):'';
  openM(`<h3>PO #${id} <span class="badge ${stBadge}">${esc(po.payment_status||'Unpaid')}</span>${osLabel?` <span class="badge ${osBadge}">${osLabel}</span>`:''}</h3>
    <div class="db-info-grid">
      <div class="db-info-item"><div class="label">Customer</div><div class="value">${esc(po.ccid||'')} ${esc(po.cn||'-')}</div></div>
      <div class="db-info-item"><div class="label">Phone</div><div class="value">${esc(po.cph||'-')}</div></div>
      <div class="db-info-item"><div class="label">Address</div><div class="value">${esc(po.caddr||'-')}</div></div>
      <div class="db-info-item"><div class="label">Order Date</div><div class="value">${esc(po.order_date)}</div></div>
      <div class="db-info-item"><div class="label">Delivery Date</div><div class="value">${esc(po.delivery_date||'-')}</div></div>
      <div class="db-info-item"><div class="label">Payment</div><div class="value">${esc(po.payment_method)}</div></div>
      <div class="db-info-item"><div class="label">Paid / Remaining</div><div class="value"><span class="text-green">${fC(paidAmt)}</span> / <span class="text-red">${fC(remAmt>0?remAmt:0)}</span></div></div>
    </div>
    <table><tr><th>Product</th><th>Qty</th><th>Price</th><th>Subtotal</th></tr>
      ${items.map(it=>`<tr><td>${esc(it.product_name||it.pname)}</td><td>${it.qty}</td><td>${fC(it.price)}</td><td class="text-bold">${fC(it.total)}</td></tr>`).join('')}
      <tr style="background:#F5F0E8"><td colspan="3" style="text-align:right;font-weight:bold">Subtotal</td><td class="text-bold">${fC(po.subtotal)}</td></tr>
      ${po.discount>0?`<tr><td colspan="3" style="text-align:right;font-weight:bold;color:var(--red)">Discount${disType==='%'?' ('+po.discount+'%)':''}</td><td class="text-red text-bold">-${fC(discAmt)}</td></tr>`:''}
      ${(po.tax_hst||0)>0?`<tr><td colspan="3" style="text-align:right">HST (${po.tax_hst_rate||0}%)</td><td>${fC(po.tax_hst)}</td></tr>`:''}
      <tr style="background:#D5F5E3"><td colspan="3" style="text-align:right;font-weight:bold">Total</td><td class="text-green text-bold">${fC(po.total)}</td></tr>
    </table>
    ${po.note?`<div class="info-box" style="margin-top:12px">Note: ${esc(po.note)}</div>`:''}
    <div style="text-align:right;margin-top:16px">
      ${(po.ctype||'individual')==='business'?`<button class="btn blue" onclick="closeM();genInvoice(${id})" style="margin-right:8px">📄 Generate Invoice PDF</button>`:''}
      <button class="btn gray" onclick="closeM()">Close</button>
    </div>`);
};

// PO Create/Edit
let _poItems=[];let _poProds=[];
window.createPO=async()=>{
  _poProds=(await apiQuery("SELECT * FROM catalog ORDER BY name")).data;
  _poItems=[{catId:'',name:'',qty:1,price:0}];
  const ci=(await apiQuery("SELECT tax_gst,tax_pst,tax_hst FROM company_info WHERE id=1")).data[0]||{};
  openM(`<h3>New Purchase Order</h3>
    <div class="fg"><label>Customer *</label>
      <div style="position:relative"><input id="poCust" placeholder="Search customer..." autocomplete="off"><input type="hidden" id="poCustId">
      </div>
    </div>
    <div id="poCustInfo"></div>
    <div class="fg-row"><div class="fg"><label>Order Date *</label><input type="date" id="poDate" value="${today()}"></div><div class="fg"><label>Delivery Date</label><input type="date" id="poDel" value=""></div></div>
    <h4 style="margin:12px 0 8px;color:var(--text-muted)">Order Items</h4>
    <div id="poItemsArea"></div>
    <button class="btn" onclick="addPOItem()" style="margin:8px 0">+ Add Item</button>
    <div id="poTotalArea"></div>
    <div class="fg-row">
      <div class="fg"><label>Discount Type</label><select id="poDisType" onchange="calcPOTotal()"><option value="$">$ (Amount)</option><option value="%">% (Percentage)</option></select></div>
      <div class="fg"><label>Discount ($)</label><input type="number" id="poDis" value="0" step="0.01" oninput="calcPOTotal()"></div>
    </div>
    <div class="fg-row">
      <div class="fg"><label>GST (%)</label><input type="number" id="poGST" value="${ci.tax_gst||0}" step="0.01" min="0"></div>
      <div class="fg"><label>PST (%)</label><input type="number" id="poPST" value="${ci.tax_pst||0}" step="0.01" min="0"></div>
      <div class="fg"><label>HST (%) — applied</label><input type="number" id="poHST" value="${ci.tax_hst||0}" step="0.01" min="0" oninput="calcPOTotal()"></div>
    </div>
    <div class="fg"><label>Payment Method</label><select id="poPay"><option value="CASH">CASH</option><option value="E-transfer">E-transfer</option></select></div>
    <div class="fg"><label>Note</label><input id="poNote"></div>
    <div style="text-align:right;margin-top:16px"><button class="btn gray" onclick="closeM()" style="margin-right:8px">Cancel</button><button class="btn green" id="savePOBtn" onclick="savePO()">Create PO</button></div>`);

  setTimeout(()=>{
    setupAutocomplete('poCust',async(val)=>{
      const cs=(await apiQuery("SELECT id,cust_id,name,type,discount_rate FROM customers WHERE LOWER(name) LIKE LOWER(?) OR LOWER(cust_id) LIKE LOWER(?) LIMIT 8",['%'+val+'%','%'+val+'%'])).data;
      return cs.map(c=>({display:`${esc(c.cust_id)} - ${esc(c.name)}`,value:c.name,id:c.id,type:c.type,discount_rate:c.discount_rate}));
    },(item)=>{
      $('#poCust').value=item.display;$('#poCustId').value=item.id;
      showCustPOSummary(item);
    });
  },100);
  renderPOItems();
};

// Show customer's past order summary when selected in PO create
async function showCustPOSummary(item){
  const infoEl=$('#poCustInfo');if(!infoEl)return;
  // Fetch summary
  const totals=(await apiQuery("SELECT COUNT(*) as cnt,COALESCE(SUM(total),0) as rev FROM purchase_orders WHERE "+ACT_PO+" AND customer_id=?",[item.id])).data[0];
  const topItems=(await apiQuery("SELECT pi.product_name,SUM(pi.qty) as tq,SUM(pi.total) as ta FROM purchase_orders po JOIN po_items pi ON pi.po_id=po.id WHERE "+ACT_PO_A+" AND po.customer_id=? GROUP BY pi.product_name ORDER BY tq DESC LIMIT 3",[item.id])).data;
  const lastPO=(await apiQuery("SELECT order_date FROM purchase_orders WHERE customer_id=? ORDER BY order_date DESC LIMIT 1",[item.id])).data[0];

  let html=`<div class="info-box" style="margin-bottom:8px">`;
  html+=`${item.type==='business'?'🏢 Business':'👤 Individual'}`;
  if(item.type==='business'&&item.discount_rate>0) html+=` — Default discount: <strong>${item.discount_rate}%</strong>`;
  html+=`<br><span style="font-size:.85em;color:var(--text-muted)">Past orders: <strong>${totals.cnt}</strong> | Total spent: <strong class="text-green">${fC(totals.rev)}</strong>`;
  if(lastPO) html+=` | Last order: ${esc(lastPO.order_date)}`;
  html+=`</span>`;
  if(topItems.length>0) html+=`<br><span style="font-size:.85em;color:var(--text-muted)">Top items: ${topItems.map(t=>`${esc(t.product_name)} (×${t.tq})`).join(', ')}</span>`;
  html+=`</div>`;
  infoEl.innerHTML=html;

  // Auto-fill discount for business
  if(item.type==='business'&&item.discount_rate>0){
    $('#poDisType').value='%';$('#poDis').value=item.discount_rate;calcPOTotal();
  }
}

window.addPOItem=()=>{_poItems.push({catId:'',name:'',qty:1,price:0});renderPOItems();};
window.rmPOItem=i=>{_poItems.splice(i,1);if(!_poItems.length)_poItems=[{catId:'',name:'',qty:1,price:0}];renderPOItems();};

function renderPOItems(){
  const opts=_poProds.map(p=>`<option value="${p.id}" data-price="${p.price}">${esc(p.name)}</option>`).join('');
  let h='';_poItems.forEach((it,i)=>{
    h+=`<div class="sale-item">
      <div class="fg"><label>Product</label><select onchange="poItemSel(${i},this)"><option value="">Select...</option>${opts}</select></div>
      <div class="fg" style="max-width:80px"><label>Qty</label><input type="number" value="${it.qty}" min="1" onchange="poItemQty(${i},this.value)"></div>
      <div class="fg" style="max-width:120px"><label>Price ($)</label><input type="number" value="${it.price}" step="0.01" onchange="poItemPrice(${i},this.value)"></div>
      <button class="remove-btn" onclick="rmPOItem(${i})">×</button>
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
window.poItemQty=(i,v)=>{_poItems[i].qty=parseInt(v)||1;calcPOTotal();};
window.poItemPrice=(i,v)=>{_poItems[i].price=parseFloat(v)||0;calcPOTotal();};

function calcPOTotal(){
  const disType=$('#poDisType')?.value||'$';
  const disVal=parseFloat($('#poDis')?.value)||0;
  const hstR=parseFloat($('#poHST')?.value)||0;
  let sum=0;_poItems.forEach(it=>sum+=it.qty*(it.price||0));
  const discAmt=disType==='%'?(sum*disVal/100):disVal;
  const net=sum-discAmt;
  const hstAmt=net*hstR/100;
  const total=net+hstAmt;
  const el=$('#poTotalArea');
  if(!el)return;
  el.innerHTML=`<div class="sale-items-total">Subtotal: ${fC(sum)}${discAmt>0?` − Discount: ${disType==='%'?disVal+'% = ':''}${fC(discAmt)}`:''}${hstR>0?` + HST ${hstR}%: ${fC(hstAmt)}`:''} = <strong>Total: ${fC(total)}</strong></div>`;
}

// PO 저장은 main 프로세스에서 한 트랜잭션으로 처리합니다. (electron/po-service.js)
function collectPO(id){
  return {id:id||null,customerId:$('#poCustId').value,orderDate:$('#poDate').value,deliveryDate:$('#poDel').value||'',
    discount:parseFloat($('#poDis').value)||0,discountType:$('#poDisType').value||'$',
    gstRate:parseFloat($('#poGST').value)||0,pstRate:parseFloat($('#poPST').value)||0,hstRate:parseFloat($('#poHST').value)||0,
    paymentMethod:$('#poPay').value,note:$('#poNote').value||'',cancelled:!!$('#poCancel')?.checked,
    items:_poItems.map(it=>({catId:it.catId,name:it.name,qty:it.qty,price:it.price}))};
}
async function submitPO(id){
  if(!validate([{id:'poDate',label:'Order Date',type:'date'}]))return;
  if(!$('#poCustId').value){showInlineErr('Please select a customer');return;}
  if(!_poItems.some(it=>it.catId&&it.qty>0)){showInlineErr('Add at least one item');return;}
  const btn=$('#savePOBtn');if(btn)btn.disabled=true;
  try{
    const r=await api.savePO(collectPO(id));
    if(!r.ok){showInlineErr(esc(r.error||'Save failed'));return;}
    closeM();refreshPO(id?_poPg:1);
  }finally{if(btn)btn.disabled=false;}
}
window.savePO=()=>submitPO(null);

window.editPO=async(id)=>{
  const po=(await apiQuery("SELECT po.*,c.name as cn,c.cust_id as ccid,c.type as ctype FROM purchase_orders po LEFT JOIN customers c ON po.customer_id=c.id WHERE po.id=?",[id])).data[0];
  if(!po)return;
  _poProds=(await apiQuery("SELECT * FROM catalog ORDER BY name")).data;
  const items=(await apiQuery("SELECT * FROM po_items WHERE po_id=?",[id])).data;
  _poItems=items.map(it=>({catId:String(it.catalog_id||''),name:it.product_name,qty:it.qty,price:it.price}));
  if(!_poItems.length)_poItems=[{catId:'',name:'',qty:1,price:0}];
  const dt=po.discount_type||'$';

  openM(`<h3>Edit PO #${id}</h3>
    <div class="fg"><label>Customer</label>
      <div style="position:relative"><input id="poCust" value="${esc(po.ccid+' '+po.cn)}" autocomplete="off"><input type="hidden" id="poCustId" value="${po.customer_id||''}"></div>
    </div>
    <div id="poCustInfo"></div>
    <div class="fg-row"><div class="fg"><label>Order Date</label><input type="date" id="poDate" value="${esc(po.order_date)}"></div><div class="fg"><label>Delivery Date</label><input type="date" id="poDel" value="${esc(po.delivery_date||'')}"></div></div>
    <h4 style="margin:12px 0 8px;color:var(--text-muted)">Order Items</h4>
    <div id="poItemsArea"></div>
    <button class="btn" onclick="addPOItem()" style="margin:8px 0">+ Add Item</button>
    <div id="poTotalArea"></div>
    <div class="fg-row">
      <div class="fg"><label>Discount Type</label><select id="poDisType" onchange="calcPOTotal()"><option value="$" ${dt==='$'?'selected':''}>$ (Amount)</option><option value="%" ${dt==='%'?'selected':''}>% (Percentage)</option></select></div>
      <div class="fg"><label>Discount ($)</label><input type="number" id="poDis" value="${po.discount||0}" step="0.01" oninput="calcPOTotal()"></div>
    </div>
    <div class="fg-row">
      <div class="fg"><label>GST (%)</label><input type="number" id="poGST" value="${po.tax_gst_rate||0}" step="0.01" min="0"></div>
      <div class="fg"><label>PST (%)</label><input type="number" id="poPST" value="${po.tax_pst_rate||0}" step="0.01" min="0"></div>
      <div class="fg"><label>HST (%) — applied</label><input type="number" id="poHST" value="${po.tax_hst_rate||0}" step="0.01" min="0" oninput="calcPOTotal()"></div>
    </div>
    <div class="fg"><label>Payment Method</label><select id="poPay"><option value="CASH" ${po.payment_method==='CASH'?'selected':''}>CASH</option><option value="E-transfer" ${po.payment_method==='E-transfer'?'selected':''}>E-transfer</option></select></div>
    <div class="fg"><label><input type="checkbox" id="poCancel" ${po.payment_status==='Cancelled'?'checked':''} style="width:auto;margin-right:6px">⛔ 주문 취소 (매출과 세금 보고서에서 제외)</label><div style="font-size:.8em;color:var(--text-muted)">결제 상태(Unpaid/Partial/Paid)는 결제 기록으로 자동 계산됩니다.</div></div>
    <div class="fg"><label>Note</label><input id="poNote" value="${esc(po.note)}"></div>
    <div style="text-align:right;margin-top:16px"><button class="btn gray" onclick="closeM()" style="margin-right:8px">Cancel</button><button class="btn green" id="savePOBtn" onclick="updatePO(${id})">Save</button></div>`);

  setTimeout(()=>{
    setupAutocomplete('poCust',async(val)=>{
      const cs=(await apiQuery("SELECT id,cust_id,name,type,discount_rate FROM customers WHERE LOWER(name) LIKE LOWER(?) OR LOWER(cust_id) LIKE LOWER(?) LIMIT 8",['%'+val+'%','%'+val+'%'])).data;
      return cs.map(c=>({display:`${esc(c.cust_id)} - ${esc(c.name)}`,value:c.name,id:c.id,type:c.type,discount_rate:c.discount_rate}));
    },(item)=>{$('#poCust').value=item.display;$('#poCustId').value=item.id;showCustPOSummary(item);});
  },100);
  // Show current customer summary on edit load
  if(po.customer_id){
    const cData=(await apiQuery("SELECT id,cust_id,name,type,discount_rate FROM customers WHERE id=?",[po.customer_id])).data[0];
    if(cData) showCustPOSummary({display:`${esc(cData.cust_id)} - ${esc(cData.name)}`,id:cData.id,type:cData.type,discount_rate:cData.discount_rate});
  }
  renderPOItems();
};

window.updatePO=id=>submitPO(id);

window.delPO=async(id)=>{if(!confirm('Delete this PO?'))return;
  const r=await api.deletePO(id);if(!r.ok)alert(r.error);refreshPO(1);};

// Payment status management — click badge to record payment
window.toggleDelivered=async(id,cur)=>{
  await apiRun("UPDATE purchase_orders SET delivered=? WHERE id=?",[cur?0:1,id]);
  refreshPO(_poPg);
};

window.togglePayStatus=async(id)=>{
  const po=(await apiQuery("SELECT total,paid_amount,payment_status FROM purchase_orders WHERE id=?",[id])).data[0];
  if(!po)return;
  const cur=po.payment_status||'Unpaid';
  const paid=po.paid_amount||0;const remaining=po.total-paid;
  const logs=(await apiQuery("SELECT * FROM payment_log WHERE po_id=? ORDER BY date DESC,id DESC",[id])).data;
  let logHtml='';
  if(logs.length>0){
    logHtml=`<h4 style="margin:16px 0 8px;color:var(--text-muted)">Payment History</h4>
      <table><tr><th>Date</th><th>Amount</th><th>Note</th><th></th></tr>
      ${logs.map(l=>`<tr><td>${esc(l.date)}</td><td class="text-green text-bold">${fC(l.amount)}</td><td>${esc(l.note||'-')}</td><td><button class="act-btn del" onclick="delPayLog(${id},${l.id})">×</button></td></tr>`).join('')}</table>`;
  }
  openM(`<h3>💰 Record Payment — PO #${id}</h3>
    <div class="db-info-grid">
      <div class="db-info-item"><div class="label">Total</div><div class="value">${fC(po.total)}</div></div>
      <div class="db-info-item"><div class="label">Paid So Far</div><div class="value text-green">${fC(paid)}</div></div>
      <div class="db-info-item"><div class="label">Remaining</div><div class="value text-red">${fC(remaining>0?remaining:0)}</div></div>
      <div class="db-info-item"><div class="label">Status</div><div class="value">${esc(cur)}</div></div>
    </div>
    <div class="fg-row">
      <div class="fg"><label>Payment Amount ($) *</label><input type="number" id="payAmt" value="${remaining>0?remaining.toFixed(2):0}" step="0.01" min="0"></div>
      <div class="fg"><label>Date *</label><input type="date" id="payDate" value="${today()}"></div>
    </div>
    <div class="fg"><label>Note</label><input id="payNote" placeholder="e.g. E-transfer received, Cash payment..."></div>
    <div style="display:flex;gap:8px;justify-content:flex-end;margin-top:12px">
      <button class="btn gray" onclick="closeM()">Cancel</button>
      <button class="btn green" onclick="applyPayment(${id})">Apply Payment</button>
    </div>
    ${logHtml}`);
};

window.applyPayment=async(id)=>{
  const amt=parseFloat($('#payAmt').value)||0;
  if(amt<=0){showInlineErr('Enter a payment amount');return;}
  const date=$('#payDate').value;
  if(!date){showInlineErr('Enter a date');return;}
  const r=await api.addPayment(id,amt,date,$('#payNote').value||'');
  if(!r.ok){showInlineErr(esc(r.error||'Failed'));return;}
  closeM();refreshPO(_poPg);
};

window.delPayLog=async(poId,logId)=>{
  if(!confirm('Delete this payment record?'))return;
  const r=await api.deletePayment(poId,logId);
  if(!r.ok){alert(r.error);return;}
  refreshPO(_poPg);
  togglePayStatus(poId);
};

// Generate Invoice PDF (business customers only)
window.genInvoice=async(id)=>{
  const po=(await apiQuery("SELECT po.*,c.name as cn,c.cust_id as ccid,c.phone as cph,c.address as caddr,c.type as ctype FROM purchase_orders po LEFT JOIN customers c ON po.customer_id=c.id WHERE po.id=?",[id])).data[0];
  if(!po)return;
  const items=(await apiQuery("SELECT pi.* FROM po_items pi WHERE pi.po_id=?",[id])).data;
  const ci=(await apiQuery("SELECT * FROM company_info WHERE id=1")).data[0]||{};

  const disType=po.discount_type||'$';
  const discAmt=disType==='%'?(po.subtotal*po.discount/100):po.discount;

  const html=`<!DOCTYPE html><html><head><meta charset="UTF-8"><style>
    *{margin:0;padding:0;box-sizing:border-box;}
    body{font-family:'Segoe UI',Arial,sans-serif;padding:40px;color:#2C2418;font-size:13px;}
    .inv-header{display:flex;justify-content:space-between;margin-bottom:30px;padding-bottom:20px;border-bottom:3px solid #8B6F4E;}
    .inv-title{font-size:28px;font-weight:bold;color:#8B6F4E;}
    .inv-company{text-align:right;font-size:12px;color:#555;}
    .inv-company strong{font-size:14px;color:#2C2418;}
    .inv-meta{display:flex;justify-content:space-between;margin-bottom:25px;}
    .inv-meta-box{background:#F5F1EB;padding:15px;border-radius:8px;flex:1;margin:0 5px;}
    .inv-meta-box:first-child{margin-left:0;}.inv-meta-box:last-child{margin-right:0;}
    .inv-meta-label{font-size:11px;color:#7A6B58;text-transform:uppercase;letter-spacing:.5px;margin-bottom:4px;}
    .inv-meta-val{font-size:14px;font-weight:bold;}
    table{width:100%;border-collapse:collapse;margin:20px 0;}
    th{background:#8B6F4E;color:#fff;padding:10px 12px;text-align:left;font-size:12px;text-transform:uppercase;letter-spacing:.5px;}
    td{padding:10px 12px;border-bottom:1px solid #E0D5C4;}
    tr:nth-child(even) td{background:#FAFAF7;}
    .text-right{text-align:right;}
    .totals{margin-top:10px;margin-left:auto;width:300px;}
    .totals-row{display:flex;justify-content:space-between;padding:8px 12px;font-size:13px;}
    .totals-row.final{background:#8B6F4E;color:#fff;border-radius:6px;font-size:16px;font-weight:bold;margin-top:5px;}
    .totals-row.disc{color:#C0392B;}
    .inv-footer{margin-top:40px;padding-top:15px;border-top:1px solid #E0D5C4;font-size:11px;color:#999;text-align:center;}
  </style></head><body>
    <div class="inv-header">
      <div><div class="inv-title">INVOICE</div><div style="margin-top:5px;color:#7A6B58">PO #${po.id} | Issued: ${today()}
      </div></div>
      <div class="inv-company"><strong>${esc(ci.name||'My Business')}</strong><br>${esc(ci.address||'')}<br>${esc(ci.contact||'')}</div>
    </div>
    <div class="inv-meta">
      <div class="inv-meta-box"><div class="inv-meta-label">Bill To</div><div class="inv-meta-val">${esc(po.ccid)} - ${esc(po.cn)}</div><div style="font-size:12px;color:#555;margin-top:4px">${esc(po.cph||'')}<br>${esc(po.caddr||'')}</div></div>
      <div class="inv-meta-box"><div class="inv-meta-label">Order Date</div><div class="inv-meta-val">${esc(po.order_date)}</div></div>
      <div class="inv-meta-box"><div class="inv-meta-label">Delivery Date</div><div class="inv-meta-val">${esc(po.delivery_date||'TBD')}</div></div>
      <div class="inv-meta-box"><div class="inv-meta-label">Payment</div><div class="inv-meta-val">${esc(po.payment_method)}</div></div>
    </div>
    <table>
      <tr><th>#</th><th>Product</th><th class="text-right">Qty</th><th class="text-right">Unit Price</th><th class="text-right">Subtotal</th></tr>
      ${items.map((it,i)=>`<tr><td>${i+1}</td><td>${esc(it.product_name)}</td><td class="text-right">${it.qty}</td><td class="text-right">${fC(it.price)}</td><td class="text-right">${fC(it.total)}</td></tr>`).join('')}
    </table>
    <div class="totals">
      <div class="totals-row"><span>Subtotal</span><span>${fC(po.subtotal)}</span></div>
      ${po.discount>0?`<div class="totals-row disc"><span>Discount${disType==='%'?' ('+po.discount+'%)':''}</span><span>-${fC(discAmt)}</span></div>`:''}
      ${(po.tax_hst||0)>0?`<div class="totals-row"><span>HST (${po.tax_hst_rate||0}%)</span><span>${fC(po.tax_hst)}</span></div>`:''}
      <div class="totals-row final"><span>Total</span><span>${fC(po.total)}</span></div>
    </div>
    ${po.note?`<div style="margin-top:20px;padding:12px;background:#F5F1EB;border-radius:6px;font-size:12px"><strong>Note:</strong> ${esc(po.note)}</div>`:''}
    <div class="inv-footer">Thank you for your business!</div>
  </body></html>`;

  const result=await api.generateInvoice(html);
  if(result.ok){
    await apiRun("UPDATE purchase_orders SET invoice_date=? WHERE id=?",[today(),id]);
    refreshPO(_poPg);
  }
};

// ============================================================
// EXPENSE
// ============================================================
let _expPg=1;
async function loadExpense(){destroyCharts();$('#hd').innerText='Expense';
  $('#ct').innerHTML=`<div class="btn-group"><button class="btn red" onclick="addExpense()">+ Add Expense</button><button class="btn blue" onclick="openAiReceipts()">📷 영수증 자동 입력 <span id="aiBadge"></span></button></div>
    <div class="filter-bar">
      <div class="fg"><label>From</label><input type="date" id="expFrom" value="${_f.exp.from}"></div>
      <div class="fg"><label>To</label><input type="date" id="expTo" value="${_f.exp.to}"></div>
      <div class="fg" style="flex:1"><label>Search (Expense Name)</label><input id="expSrch" placeholder="Expense name..." value="${esc(_f.exp.sr)}"></div>
      <button class="btn" onclick="refreshExp(1)">Search</button>
    </div>
    <div id="expT"><div class="loading">로딩 중...</div></div>`;refreshExp(1);refreshAiBadge();}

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
    el.innerHTML=p.done<p.total?`<div class="info-box">⏳ 인식 중 ${p.done+1} / ${p.total} — ${esc(p.current)}</div>`:'';});
}
window.openAiReceipts=async()=>{
  const st=await api.aiSettingsGet();
  const usage=st.ok?st.usage:{count:0,limit:500};
  openM(`<h3>📷 영수증 자동 입력</h3>
    ${`<div class="info-box" style="font-size:.85em"><strong>📁 컴퓨터에서 사진 선택</strong>: 영수증 사진을 고릅니다. Ctrl이나 Shift를 누른 채 클릭하면 여러 장을 한 번에 고를 수 있고, 한 장씩 차례로 인식합니다.<br>
      휴대폰 앱에서 찍은 영수증도 이 목록에 나타납니다. 확인 대기 목록은 휴대폰과 다른 컴퓨터에서도 이어서 확인할 수 있습니다.<br>
      인식 결과를 확인하고 저장하면 Expense가 만들어지고 영수증이 연결됩니다. 이번 달 사용 ${usage.count} / ${usage.limit}장</div>
    <div style="display:flex;gap:8px;margin-bottom:10px"><button class="btn" onclick="aiImport()">📁 컴퓨터에서 사진 선택 (여러 장 가능)</button><button class="btn gray" onclick="renderAiDrafts()" title="휴대폰에서 올린 영수증을 불러옵니다">🔄 새로 고침</button></div>`}
    <div id="aiProg"></div><div id="aiRes"></div>
    <div id="aiDrafts"><div class="loading">로딩 중...</div></div>
    <div style="text-align:right;margin-top:12px"><button class="btn gray" onclick="closeM();refreshExp(1);refreshAiBadge()">닫기</button></div>`,'modal-lg');
  renderAiDrafts();
};
window.aiImport=async()=>{
  $('#aiRes').innerHTML='';
  const r=await api.aiImportFiles();
  if(!r.ok){if(r.error!=='Cancelled')$('#aiRes').innerHTML=`<div class="info-box err">❌ ${esc(r.error)}</div>`;return;}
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
  el.innerHTML=head+r.drafts.map(d=>`<div class="card ai-card" style="margin-bottom:10px;display:flex;gap:12px;align-items:flex-start" id="aiCard${d.id}">
    <div style="width:120px;flex-shrink:0;text-align:center">${d.thumb?`<img src="${esc(d.thumb)}" style="max-width:120px;max-height:160px;border-radius:6px;cursor:pointer" onclick="api.aiDraftOpen(${d.id})">`:`<button class="btn gray" onclick="api.aiDraftOpen(${d.id})">원본 보기</button>`}
      <div style="font-size:.75em;color:var(--text-muted);word-break:break-all;margin-top:4px">${esc(d.source_name)}</div></div>
    <div style="flex:1;min-width:0">
      ${d.error?`<div class="info-box err" style="font-size:.85em">❌ ${esc(d.error)}<br>직접 입력해서 저장하거나 <button class="btn gray" style="padding:2px 10px;font-size:.95em" onclick="aiRetry(${d.id})">🔄 다시 인식</button>을 누르세요.</div>`
        :(!d.merchant&&!d.subtotal&&!d.warnings?`<div class="info-box" style="font-size:.85em">⏳ 아직 인식 결과가 없습니다. (휴대폰에서 방금 올렸다면 잠시 뒤 새로 고침) <button class="btn gray" style="padding:2px 10px;font-size:.95em" onclick="aiRetry(${d.id})">🔄 다시 인식</button></div>`:'')}
      ${d.warnings?`<div class="info-box warn" style="font-size:.85em">⚠️ ${esc(d.warnings).replace(/\n/g,'<br>⚠️ ')}</div>`:''}
      <div class="fg-row">
        <div class="fg"><label>Expense Name *</label><input id="aiN${d.id}" value="${esc(d.name||d.merchant)}"></div>
        <div class="fg"><label>Date *</label><input type="date" id="aiDt${d.id}" value="${esc(d.date)}"></div>
      </div>
      <div class="fg-row">
        <div class="fg"><label>Amount (before tax)</label><input type="number" step="0.01" id="aiA${d.id}" value="${d.subtotal}" oninput="aiTotal(${d.id})"></div>
        <div class="fg"><label>HST %</label><input type="number" step="0.01" id="aiR${d.id}" value="${d.hst_rate}" oninput="aiRecalc(${d.id})"></div>
        <div class="fg"><label>HST ($)</label><input type="number" step="0.01" id="aiT${d.id}" value="${d.tax}" oninput="aiTotal(${d.id})"></div>
      </div>
      <div style="font-size:.9em;margin:-4px 0 8px">입력 합계: <strong id="aiSum${d.id}"></strong> <span id="aiSumChk${d.id}"></span></div>
      <details class="fg"><summary style="cursor:pointer;font-size:.85em;color:var(--text-muted)">📋 품목 <span id="aiItN${d.id}"></span> (기록용, 세금 계산에는 쓰지 않음)</summary><div id="aiIt${d.id}" style="margin-top:6px"></div></details>
      <div class="fg"><label>Note</label><input id="aiNo${d.id}" value="${esc(d.merchant?'가맹점: '+d.merchant:'')}"></div>
      <div style="display:flex;gap:8px;justify-content:space-between;align-items:center">
        <span style="font-size:.85em;color:var(--text-muted)">영수증에 찍힌 합계: <strong id="aiRT${d.id}" data-v="${Number(d.total)||0}">${fC(d.total)}</strong></span>
        <span><button class="btn gray" onclick="aiCancel(${d.id})" title="올린 사진과 인식 결과를 지웁니다. 나중에 같은 사진을 다시 가져올 수 있습니다">가져오기 취소</button> <button class="btn green" onclick="aiSave(${d.id})">저장</button></span>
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
  ck.innerHTML=!rt?'':(Math.abs(sum-rt)<0.015?'<span class="text-green">✔ 영수증 합계와 같음</span>':`<span class="text-red">영수증 합계(${fC(rt)})와 ${fC(r2(sum-rt))} 차이</span>`);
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
      <td><button class="act-btn del" onclick="aiItemDel(${id},${k})" title="줄 삭제 (긴 영수증에서 두 번 잡힌 줄 등)">✕</button></td>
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
window.aiSave=async(id)=>{
  const r=await api.aiDraftSave(id,{name:$('#aiN'+id).value,date:$('#aiDt'+id).value,amount:$('#aiA'+id).value,hstRate:$('#aiR'+id).value,tax:$('#aiT'+id).value,note:$('#aiNo'+id).value,items:_aiItems[id]||[]});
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

window.refreshExp=async(pg)=>{_expPg=pg||1;showLoading('#expT');
  _f.exp.from=$('#expFrom').value;_f.exp.to=$('#expTo').value;_f.exp.sr=$('#expSrch').value;
  const from=_f.exp.from,to=_f.exp.to,sr=_f.exp.sr;
  let w="e.date>=? AND e.date<=?",p=[from,to];
  if(sr){w+=" AND LOWER(e.name) LIKE LOWER(?)";p.push('%'+sr+'%');}
  const tot=(await apiQuery(`SELECT COUNT(*) as c FROM expenses e WHERE ${w}`,p)).data[0]?.c||0;
  const sm=(await apiQuery(`SELECT COALESCE(SUM(e.amount),0) as t FROM expenses e WHERE ${w}`,p)).data[0];
  const off=(_expPg-1)*PG;
  const exps=(await apiQuery(`SELECT e.*,(SELECT COUNT(*) FROM expense_items i WHERE i.expense_id=e.id) AS item_cnt FROM expenses e WHERE ${w} ORDER BY e.date DESC,e.id DESC LIMIT ${PG} OFFSET ${off}`,p)).data;

  $('#expT').innerHTML=`<div class="summary-row"><div class="summary-item"><div class="label">Total Expenses (before tax)</div><div class="value text-red">${fC(sm.t)}</div></div><div class="summary-item"><div class="label">Records</div><div class="value">${fN(tot)}</div></div></div>
    <table><tr><th>Date</th><th>Expense Name</th><th>Amount</th><th>HST</th><th>Total</th><th>Note</th><th>Receipt</th><th>Actions</th></tr>
    ${exps.length===0?'<tr><td colspan="8" style="text-align:center;color:var(--text-muted)">No expenses</td></tr>':''}
    ${exps.map(e=>`<tr>
      <td>${esc(e.date)}</td>
      <td class="text-bold">${esc(e.name)}${e.item_cnt?` <button class="act-btn" onclick="viewExpItems(${e.id})" title="영수증 품목 보기">📋 ${e.item_cnt}</button>`:''}</td>
      <td class="text-red">${fC(e.amount)}</td>
      <td>${(e.tax_hst||0)>0?fC(e.tax_hst):'—'}</td>
      <td class="text-red text-bold">${fC(e.amount+(e.tax_hst||0))}</td>
      <td>${esc(e.note||'-')}</td>
      <td>${e.receipt_path?e.receipt_path.split('|').filter(p=>p).map((p,i)=>`<button class="act-btn" data-rp="${encodeURIComponent(p)}" onclick="openReceipt(decodeURIComponent(this.dataset.rp))">📎 ${i+1}</button>`).join(' '):'<span style="color:var(--text-light)">-</span>'}</td>
      <td><button class="act-btn" onclick="editExpense(${e.id})">Edit</button><button class="act-btn del" onclick="delExpense(${e.id})">Del</button></td>
    </tr>`).join('')}</table>${renderPager(tot,_expPg,'refreshExp')}`;
};

window.viewExpItems=async(id)=>{
  const e=(await apiQuery("SELECT * FROM expenses WHERE id=?",[id])).data[0];if(!e)return;
  const r=await api.getExpenseItems(id);const items=r.ok?r.items:[];
  const sum=items.reduce((s,i)=>s+i.amount,0),hst=items.reduce((s,i)=>s+i.hst,0);
  openM(`<h3>📋 영수증 품목 — ${esc(e.name)} (${esc(e.date)})</h3>
    ${hst>0?`<table><tr><th>#</th><th>품목</th><th>수량</th><th>단가</th><th>금액</th><th>HST 과세</th><th>HST</th><th>합계</th></tr>
    ${items.map(i=>`<tr><td>${i.line_no}</td><td>${esc(i.description)}</td><td>${fN(i.qty)}</td><td>${fC(i.unit_price)}</td><td>${fC(i.amount)}</td><td style="text-align:center">${i.taxable?'✔':'—'}</td><td>${i.hst?fC(i.hst):'—'}</td><td class="text-bold">${fC(i.amount+i.hst)}</td></tr>`).join('')}
    <tr style="font-weight:bold;background:var(--bg-light,#f5f5f5)"><td></td><td>합계</td><td></td><td></td><td>${fC(sum)}</td><td></td><td>${fC(hst)}</td><td>${fC(sum+hst)}</td></tr></table>`
    :`<table><tr><th>#</th><th>품목</th><th>수량</th><th>단가</th><th>금액</th></tr>
    ${items.map(i=>`<tr><td>${i.line_no}</td><td>${esc(i.description)}</td><td>${fN(i.qty)}</td><td>${fC(i.unit_price)}</td><td>${fC(i.amount)}</td></tr>`).join('')}
    <tr style="font-weight:bold;background:var(--bg-light,#f5f5f5)"><td></td><td>합계</td><td></td><td></td><td>${fC(sum)}</td></tr></table>
    <div style="font-size:.85em;color:var(--text-muted);margin-top:6px">세금은 영수증의 HST 총액(${fC(e.tax_hst||0)})으로 Expense에 저장되어 있습니다.</div>`}
    ${Math.abs(sum-e.amount)>0.005?`<div class="info-box warn" style="font-size:.85em;margin-top:8px">품목 합계(${fC(sum)})와 Expense 금액(${fC(e.amount)})이 다릅니다. 영수증의 할인이나 빠진 줄 때문일 수 있습니다.</div>`:''}
    <div style="text-align:right;margin-top:14px"><button class="btn gray" onclick="closeM()">닫기</button></div>`,'modal-lg');
};

window.openReceipt=async(rel)=>{const r=await api.openReceipt(rel);if(!r.ok)alert(r.error);};

// ---- Expense 입력/수정 (품목 라인 포함) ----
// 품목은 '무엇을 샀는지' 기록용이고, 세금은 HST 금액(영수증의 HST 총액)만 씁니다.
let _expItems=[];
let _expReceipts=[];
async function openExpenseModal(id){
  const e=id?(await apiQuery("SELECT * FROM expenses WHERE id=?",[id])).data[0]:null;
  if(id&&!e){alert('Expense를 찾지 못했습니다.');return;}
  const ci=e?{}:((await apiQuery("SELECT tax_gst,tax_pst,tax_hst FROM company_info WHERE id=1")).data[0]||{});
  _expItems=id?(await apiQuery("SELECT description,qty,unit_price,amount,taxable,hst FROM expense_items WHERE expense_id=? ORDER BY line_no,id",[id])).data.map(i=>({...i})):[];
  _expReceipts=e&&e.receipt_path?e.receipt_path.split('|').filter(p=>p).map(p=>({path:p,filename:p.split(/[\\/]/).pop()})):[];
  const amt=e?e.amount:0,hstR=e?(e.tax_hst_rate||0):(ci.tax_hst||0),hst=e?(e.tax_hst||0):0;
  openM(`<h3>${id?'Edit':'Add'} Expense</h3>
    <div class="fg"><label>Expense Name *</label><input id="expN" value="${esc(e?e.name:'')}"></div>
    <div class="fg-row">
      <div class="fg"><label>Amount ($) * (before tax)</label><input type="number" id="expA" value="${amt}" step="0.01" oninput="expRateChanged()"></div>
      <div class="fg"><label>Date *</label><input type="date" id="expD" value="${esc(e?e.date:today())}"></div>
    </div>
    <div class="fg-row">
      <div class="fg"><label>GST (%)</label><input type="number" id="expGST" value="${e?(e.tax_gst_rate||0):(ci.tax_gst||0)}" step="0.01" min="0"></div>
      <div class="fg"><label>PST (%)</label><input type="number" id="expPST" value="${e?(e.tax_pst_rate||0):(ci.tax_pst||0)}" step="0.01" min="0"></div>
      <div class="fg"><label>HST (%)</label><input type="number" id="expHST" value="${hstR}" step="0.01" min="0" oninput="expRateChanged()"></div>
      <div class="fg"><label>HST ($)</label><input type="number" id="expHSTAmt" value="${id?Number(hst).toFixed(2):(Math.round(amt*hstR)/100).toFixed(2)}" step="0.01" min="0" oninput="calcExpTotal()"></div>
    </div>
    <div id="expTotalArea"></div>
    <details class="fg" id="expItemsBox" ${_expItems.length?'open':''}><summary style="cursor:pointer;font-weight:bold;font-size:.9em">📋 품목 <span id="expItemsN"></span> <span style="font-weight:normal;color:var(--text-muted)">(선택 · 기록용, 세금 계산에는 쓰지 않음)</span></summary><div id="expItems" style="margin-top:6px"></div></details>
    <div class="fg"><label>Note</label><input id="expNote" value="${esc(e?e.note:'')}"></div>
    <div class="fg"><label>Receipts (${_expReceipts.length})</label>
      <div style="display:flex;gap:8px;align-items:center">
        <input id="expReceipt" readonly value="${esc(_expReceipts.map(f=>f.filename).join(', '))}" placeholder="No files selected" style="flex:1;background:#F0EDE6">
        ${_expReceipts.length?`<button class="btn gray" onclick="openExpReceipts()" title="영수증 사진 열기">🧾 보기</button>`:''}
        <button class="btn" onclick="uploadExpReceipt()">📎 Upload</button>
      </div>
    </div>
    <input type="hidden" id="expReceiptPath" value="${esc(e?(e.receipt_path||''):'')}">
    <div style="text-align:right;margin-top:16px"><button class="btn gray" onclick="closeM()" style="margin-right:8px">Cancel</button><button class="btn red" onclick="saveExpense(${id||0})">Save</button></div>`,'modal-lg');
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
  if(el)el.innerHTML=`<div class="sale-items-total" style="margin-bottom:8px">Amount: ${fC(amt)}${hst>0?` + HST: ${fC(hst)}`:''} = <strong>Total: ${fC(r2(amt+hst))}</strong></div>`;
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
      <td><button class="act-btn del" onclick="expItemDel(${k})" title="줄 삭제">✕</button></td>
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
  el.innerHTML=`라인 합계 <strong>${fC(sum)}</strong>${Math.abs(diff)>0.005?` · Amount와 <span class="text-red">${fC(diff)}</span> 차이 (할인이나 빠진 줄) <button class="act-btn" onclick="expUseLineSum()">Amount를 라인 합계로</button>`:' · <span class="text-green">✔ Amount와 같음</span>'}`;
}
window.expUseLineSum=()=>{$('#expA').value=r2(_expItems.reduce((s,i)=>s+(Number(i.amount)||0),0)).toFixed(2);expRateChanged();};

window.saveExpense=async(id)=>{
  if(!validate([{id:'expN',label:'Name',type:'required'},{id:'expA',label:'Amount',type:'number',min:0},{id:'expD',label:'Date',type:'date'}]))return;
  const r=await api.saveExpense({id,name:$('#expN').value,amount:$('#expA').value,date:$('#expD').value,note:$('#expNote').value,receiptPath:$('#expReceiptPath').value||'',
    gstRate:$('#expGST').value,pstRate:$('#expPST').value,hstRate:$('#expHST').value,hst:$('#expHSTAmt').value,items:_expItems});
  if(!r.ok){showInlineErr(esc(r.error||'저장하지 못했습니다'));return;}
  closeM();refreshExp(1);
};

window.delExpense=async(id)=>{if(!confirm('Delete?'))return;await apiRun("DELETE FROM expenses WHERE id=?",[id]);refreshExp(1);};

// ============================================================
// CUSTOMER REPORT (fully reactive)
// ============================================================
async function loadCustReport(){destroyCharts();$('#hd').innerText='거래처 리포트';
  const cs=(await apiQuery("SELECT id,cust_id,name FROM customers ORDER BY name")).data;
  $('#ct').innerHTML=`<div class="filter-bar">
    <div class="fg"><label>Customer</label><select id="crC" onchange="refreshCR()"><option value="">All</option>${cs.map(c=>`<option value="${c.id}" ${_f.cr.cid==c.id?'selected':''}>${esc(c.cust_id)} - ${esc(c.name)}</option>`).join('')}</select></div>
    <div class="fg"><label>From</label><input type="date" id="crF" value="${_f.cr.from}" onchange="refreshCR()"></div>
    <div class="fg"><label>To</label><input type="date" id="crT" value="${_f.cr.to}" onchange="refreshCR()"></div>
  </div><div id="crBody"><div class="loading">로딩 중...</div></div>`;refreshCR();}

window.refreshCR=async()=>{destroyCharts();showLoading('#crBody');
  _f.cr.cid=$('#crC').value;_f.cr.from=$('#crF').value;_f.cr.to=$('#crT').value;
  const cid=_f.cr.cid,from=_f.cr.from,to=_f.cr.to;
  let df=ACT_PO_A,p=[];
  if(cid){df+=' AND po.customer_id=?';p.push(cid);}
  if(from){df+=' AND po.order_date>=?';p.push(from);}
  if(to){df+=' AND po.order_date<=?';p.push(to);}

  let chartLabel='',chartData=[];
  if(cid){
    const cn=$('#crC').options[$('#crC').selectedIndex].text;
    chartLabel=cn+' - Products';
    chartData=(await apiQuery(`SELECT pi.product_name as name,COALESCE(SUM(pi.total),0) as s FROM purchase_orders po JOIN po_items pi ON pi.po_id=po.id WHERE ${df} GROUP BY pi.product_name ORDER BY s DESC LIMIT 10`,p)).data;
  }else{
    chartLabel='Top 10 Customers';
    chartData=(await apiQuery(`SELECT c.name,COALESCE(SUM(po.total),0) as s FROM purchase_orders po JOIN customers c ON po.customer_id=c.id WHERE ${df} GROUP BY c.id ORDER BY s DESC LIMIT 10`,p)).data;
  }

  const mo=(await apiQuery(`SELECT SUBSTR(po.order_date,1,7) as m,SUM(po.total) as s FROM purchase_orders po WHERE ${df} GROUP BY m ORDER BY m DESC LIMIT 12`,p)).data.reverse();

  let detailRows=[];
  if(cid){
    detailRows=(await apiQuery(`SELECT pi.product_name as pn,SUM(pi.qty) as q,SUM(pi.total) as a FROM purchase_orders po JOIN po_items pi ON pi.po_id=po.id WHERE ${df} GROUP BY pi.product_name ORDER BY a DESC`,p)).data;
  }else{
    detailRows=(await apiQuery(`SELECT c.cust_id as ccid,c.name as cn,SUM(po.total) as a,COUNT(po.id) as cnt FROM purchase_orders po JOIN customers c ON po.customer_id=c.id WHERE ${df} GROUP BY c.id ORDER BY a DESC LIMIT 20`,p)).data;
  }

  const sum=(await apiQuery(`SELECT COALESCE(SUM(po.total),0) as r,COUNT(*) as c FROM purchase_orders po WHERE ${df}`,p)).data[0];

  const titleText=cid?$('#crC').options[$('#crC').selectedIndex].text:'All Customers';
  const detailHeader=cid?'<tr><th>Product</th><th>Qty</th><th>Revenue</th></tr>':'<tr><th>ID</th><th>Customer</th><th>Orders</th><th>Revenue</th></tr>';
  const detailBody=detailRows.length===0?`<tr><td colspan="${cid?3:4}" style="text-align:center;color:var(--text-muted)">No data</td></tr>`:
    detailRows.map(r=>cid?
      `<tr><td class="text-bold">${esc(r.pn)}</td><td>${fN(r.q)}</td><td class="text-green text-bold">${fC(r.a)}</td></tr>`:
      `<tr><td class="text-bold">${esc(r.ccid)}</td><td>${esc(r.cn)}</td><td>${fN(r.cnt)}</td><td class="text-green text-bold">${fC(r.a)}</td></tr>`
    ).join('');

  $('#crBody').innerHTML=`
    <div class="info-box">${esc(titleText)} | Total Revenue: <strong class="text-green">${fC(sum.r)}</strong> | Orders: ${fN(sum.c)}</div>
    <div class="chart-row"><div class="chart-box"><h3>${esc(chartLabel)}</h3><canvas id="chCB" height="160"></canvas></div><div class="chart-box"><h3>Monthly Trend</h3><canvas id="chCL" height="160"></canvas></div></div>
    <h3 style="margin:0 0 10px;color:var(--text-muted)">${cid?'Product Detail':'Customer Summary (Top 20)'}</h3>
    <table>${detailHeader}${detailBody}</table>`;

  if(chartData.length>0)makeChart('chCB',{type:'bar',data:{labels:chartData.map(c=>c.name),datasets:[{data:chartData.map(c=>c.s),backgroundColor:'#8B6F4E',borderRadius:6}]},options:{indexAxis:'y',plugins:{legend:{display:false}},scales:{x:{beginAtZero:true}}}});
  if(mo.length>0)makeChart('chCL',{type:'line',data:{labels:mo.map(m=>m.m),datasets:[{data:mo.map(m=>m.s),borderColor:'#2980B9',backgroundColor:'rgba(41,128,185,.1)',fill:true,tension:.3}]},options:{plugins:{legend:{display:false}},scales:{y:{beginAtZero:true}}}});
};

// ============================================================
// TAX REPORT (Canadian Tax - HST/GST/PST)
// ============================================================
async function loadTaxReport(){destroyCharts();$('#hd').innerText='세금 보고서 (Tax Report)';
  const yr=new Date().getFullYear();
  const years=[];for(let y=yr;y>=yr-3;y--)years.push(y);
  $('#ct').innerHTML=`<div class="info-box">캐나다 세금 보고(T2125)에 필요한 매출/지출/HST 요약 리포트입니다.</div>
    <div class="filter-bar">
      <div class="fg"><label>Year</label><select id="taxYr" onchange="refreshTaxReport()">${years.map(y=>`<option value="${esc(y)}">${esc(y)}</option>`).join('')}</select></div>
      <button class="btn green" onclick="exportTaxXlsx()" style="margin-left:auto">📥 Export to Excel</button>
    </div>
    <div id="taxBody"><div class="loading">로딩 중...</div></div>`;
  refreshTaxReport();
}

let _taxData=null;
window.refreshTaxReport=async()=>{
  destroyCharts();showLoading('#taxBody');
  const yr=$('#taxYr').value;
  const yrS=yr+'-01-01',yrE=yr+'-12-31';

  // Revenue by payment method
  const revCash=(await apiQuery("SELECT COALESCE(SUM(total-tax_hst),0) as sub,COALESCE(SUM(tax_hst),0) as hst,COALESCE(SUM(total),0) as tot,COUNT(*) as cnt FROM purchase_orders WHERE "+ACT_PO+" AND order_date>=? AND order_date<=? AND payment_method='CASH'",[yrS,yrE])).data[0];
  const revET=(await apiQuery("SELECT COALESCE(SUM(total-tax_hst),0) as sub,COALESCE(SUM(tax_hst),0) as hst,COALESCE(SUM(total),0) as tot,COUNT(*) as cnt FROM purchase_orders WHERE "+ACT_PO+" AND order_date>=? AND order_date<=? AND payment_method='E-transfer'",[yrS,yrE])).data[0];
  const revAll=(await apiQuery("SELECT COALESCE(SUM(total-tax_hst),0) as sub,COALESCE(SUM(tax_hst),0) as hst,COALESCE(SUM(total),0) as tot,COUNT(*) as cnt FROM purchase_orders WHERE "+ACT_PO+" AND order_date>=? AND order_date<=?",[yrS,yrE])).data[0];

  // Distinct tax rate combos from POs
  const revRates=(await apiQuery("SELECT tax_gst_rate as gr,tax_pst_rate as pr,tax_hst_rate as hr,COALESCE(SUM(tax_hst),0) as hst,COUNT(*) as cnt FROM purchase_orders WHERE "+ACT_PO+" AND order_date>=? AND order_date<=? GROUP BY tax_gst_rate,tax_pst_rate,tax_hst_rate ORDER BY cnt DESC",[yrS,yrE])).data;

  // Expense totals
  const expAll=(await apiQuery("SELECT COALESCE(SUM(amount),0) as sub,COALESCE(SUM(COALESCE(tax_hst,0)),0) as hst,COUNT(*) as cnt FROM expenses WHERE date>=? AND date<=?",[yrS,yrE])).data[0];

  // Distinct tax rate combos from expenses
  const expRates=(await apiQuery("SELECT COALESCE(tax_gst_rate,0) as gr,COALESCE(tax_pst_rate,0) as pr,COALESCE(tax_hst_rate,0) as hr,COALESCE(SUM(COALESCE(tax_hst,0)),0) as hst,COUNT(*) as cnt FROM expenses WHERE date>=? AND date<=? GROUP BY tax_gst_rate,tax_pst_rate,tax_hst_rate ORDER BY cnt DESC",[yrS,yrE])).data;

  // Expense by category with GST/PST/HST
  const expCats=(await apiQuery("SELECT name as cat,COALESCE(SUM(amount),0) as sub,COALESCE(SUM(COALESCE(tax_hst,0)),0) as hst,COALESCE(tax_gst_rate,0) as gr,COALESCE(tax_pst_rate,0) as pr,COALESCE(tax_hst_rate,0) as hr,COUNT(*) as cnt FROM expenses WHERE date>=? AND date<=? GROUP BY name,tax_gst_rate,tax_pst_rate,tax_hst_rate ORDER BY sub DESC",[yrS,yrE])).data;
  // Merge same-name categories
  const catMap={};
  for(const c of expCats){
    if(!catMap[c.cat])catMap[c.cat]={cat:c.cat,sub:0,hst:0,gst:0,pst:0,cnt:0};
    const s=splitHST(c.hst,c.gr,c.pr);
    catMap[c.cat].sub+=c.sub;catMap[c.cat].hst+=c.hst;catMap[c.cat].gst+=s.gst;catMap[c.cat].pst+=s.pst;catMap[c.cat].cnt+=c.cnt;
  }
  const catList=Object.values(catMap).sort((a,b)=>b.sub-a.sub);

  // Monthly breakdown
  const months=['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
  const moRevCash=(await apiQuery("SELECT SUBSTR(order_date,6,2) as m,COALESCE(SUM(total-tax_hst),0) as sub,COALESCE(SUM(tax_hst),0) as hst,COALESCE(SUM(total),0) as tot,COUNT(*) as cnt FROM purchase_orders WHERE "+ACT_PO+" AND order_date>=? AND order_date<=? AND payment_method='CASH' GROUP BY m",[yrS,yrE])).data;
  const moRevET=(await apiQuery("SELECT SUBSTR(order_date,6,2) as m,COALESCE(SUM(total-tax_hst),0) as sub,COALESCE(SUM(tax_hst),0) as hst,COALESCE(SUM(total),0) as tot,COUNT(*) as cnt FROM purchase_orders WHERE "+ACT_PO+" AND order_date>=? AND order_date<=? AND payment_method='E-transfer' GROUP BY m",[yrS,yrE])).data;
  // Monthly revenue with GST/PST split per month
  const moRevRates=(await apiQuery("SELECT SUBSTR(order_date,6,2) as m,tax_gst_rate as gr,tax_pst_rate as pr,COALESCE(SUM(tax_hst),0) as hst FROM purchase_orders WHERE "+ACT_PO+" AND order_date>=? AND order_date<=? GROUP BY m,tax_gst_rate,tax_pst_rate",[yrS,yrE])).data;
  const moExp=(await apiQuery("SELECT SUBSTR(date,6,2) as m,COALESCE(SUM(amount),0) as sub,COALESCE(SUM(COALESCE(tax_hst,0)),0) as hst,COUNT(*) as cnt FROM expenses WHERE date>=? AND date<=? GROUP BY m",[yrS,yrE])).data;
  const moExpRates=(await apiQuery("SELECT SUBSTR(date,6,2) as m,COALESCE(tax_gst_rate,0) as gr,COALESCE(tax_pst_rate,0) as pr,COALESCE(SUM(COALESCE(tax_hst,0)),0) as hst FROM expenses WHERE date>=? AND date<=? GROUP BY m,tax_gst_rate,tax_pst_rate",[yrS,yrE])).data;

  // Split HST into estimated GST/PST
  function splitHST(hst,gr,pr){const gp=gr+pr;return gp>0?{gst:hst*(gr/gp),pst:hst*(pr/gp)}:{gst:0,pst:0};}
  let revTotalGST=0,revTotalPST=0;
  for(const r of revRates){const s=splitHST(r.hst,r.gr,r.pr);revTotalGST+=s.gst;revTotalPST+=s.pst;}
  let expTotalGST=0,expTotalPST=0;
  for(const r of expRates){const s=splitHST(r.hst,r.gr,r.pr);expTotalGST+=s.gst;expTotalPST+=s.pst;}

  const cashRatio=revAll.hst>0?(revCash.hst/revAll.hst):0;
  const etRatio=revAll.hst>0?(revET.hst/revAll.hst):0;
  const taxBalance=revAll.hst-expAll.hst;
  const netIncome=revAll.tot-(expAll.sub+expAll.hst);

  // HST Breakdown table (by actual rate combos used)
  let hstTbl='';
  const rateMap={};
  for(const r of revRates){const k=`${r.gr}/${r.pr}/${r.hr}`;if(!rateMap[k])rateMap[k]={gr:r.gr,pr:r.pr,hr:r.hr,rHST:0,eHST:0};rateMap[k].rHST+=r.hst;}
  for(const r of expRates){const k=`${r.gr}/${r.pr}/${r.hr}`;if(!rateMap[k])rateMap[k]={gr:r.gr,pr:r.pr,hr:r.hr,rHST:0,eHST:0};rateMap[k].eHST+=r.hst;}
  const hstBreakdown=[];
  for(const[k,v]of Object.entries(rateMap)){
    const rs=splitHST(v.rHST,v.gr,v.pr),es=splitHST(v.eHST,v.gr,v.pr);
    hstTbl+=`<tr><td>GST ${v.gr}% / PST ${v.pr}% / HST ${v.hr}%</td><td>${fC(rs.gst)}</td><td>${fC(rs.pst)}</td><td class="text-bold">${fC(v.rHST)}</td><td>${fC(es.gst)}</td><td>${fC(es.pst)}</td><td class="text-bold">${fC(v.eHST)}</td></tr>`;
    hstBreakdown.push({label:`GST ${v.gr}%/PST ${v.pr}%/HST ${v.hr}%`,gstRate:v.gr,pstRate:v.pr,hstRate:v.hr,revTax:v.rHST,expTax:v.eHST});
  }

  // Monthly table with GST/PST/HST split
  let moTbl='';const moT={rC:0,rE:0,rS:0,rGST:0,rPST:0,rHST:0,rT:0,o:0,eS:0,eGST:0,ePST:0,eHST:0,eT:0,eC:0,n:0};
  const monthlyData=[];
  for(let m=1;m<=12;m++){
    const ms=String(m).padStart(2,'0');
    const rc=moRevCash.find(x=>x.m===ms)||{sub:0,hst:0,tot:0,cnt:0};
    const re=moRevET.find(x=>x.m===ms)||{sub:0,hst:0,tot:0,cnt:0};
    const ex=moExp.find(x=>x.m===ms)||{sub:0,hst:0,cnt:0};
    const rSub=rc.sub+re.sub,rHST=rc.hst+re.hst,rTot=rc.tot+re.tot,ord=rc.cnt+re.cnt,eTotal=ex.sub+ex.hst,net=rTot-eTotal;
    // Monthly GST/PST split
    let mRevGST=0,mRevPST=0;
    for(const rr of moRevRates.filter(x=>x.m===ms)){const s=splitHST(rr.hst,rr.gr,rr.pr);mRevGST+=s.gst;mRevPST+=s.pst;}
    let mExpGST=0,mExpPST=0;
    for(const er of moExpRates.filter(x=>x.m===ms)){const s=splitHST(er.hst,er.gr,er.pr);mExpGST+=s.gst;mExpPST+=s.pst;}
    moT.rC+=rc.sub;moT.rE+=re.sub;moT.rS+=rSub;moT.rGST+=mRevGST;moT.rPST+=mRevPST;moT.rHST+=rHST;moT.rT+=rTot;moT.o+=ord;
    moT.eS+=ex.sub;moT.eGST+=mExpGST;moT.ePST+=mExpPST;moT.eHST+=ex.hst;moT.eT+=eTotal;moT.eC+=ex.cnt;moT.n+=net;
    monthlyData.push({month:months[m-1],revCash:rc.sub,revET:re.sub,revSub:rSub,revGST:mRevGST,revPST:mRevPST,revHST:rHST,revTotal:rTot,orders:ord,expSub:ex.sub,expGST:mExpGST,expPST:mExpPST,expHST:ex.hst,expTotal:eTotal,expCnt:ex.cnt,net});
    moTbl+=`<tr><td class="text-bold">${esc(months[m-1])}</td><td>${fC(rc.sub)}</td><td>${fC(re.sub)}</td><td class="text-green">${fC(rSub)}</td><td>${fC(mRevGST)}</td><td>${fC(mRevPST)}</td><td>${fC(rHST)}</td><td class="text-green text-bold">${fC(rTot)}</td><td>${ord}</td><td class="text-red">${fC(ex.sub)}</td><td>${fC(mExpGST)}</td><td>${fC(mExpPST)}</td><td>${fC(ex.hst)}</td><td class="text-red text-bold">${fC(eTotal)}</td><td>${ex.cnt}</td><td class="text-bold" style="color:${net>=0?'var(--green)':'var(--red)'}">${fC(net)}</td></tr>`;
  }

  // Store for Excel export
  _taxData={year:yr,
    rev:{cashSub:revCash.sub,etSub:revET.sub,totalSub:revAll.sub,
      cashGST:revTotalGST*cashRatio,etGST:revTotalGST*etRatio,totalGST:revTotalGST,
      cashPST:revTotalPST*cashRatio,etPST:revTotalPST*etRatio,totalPST:revTotalPST,
      cashHST:revCash.hst,etHST:revET.hst,totalHST:revAll.hst,
      cashTax:revCash.hst,etTax:revET.hst,totalTax:revAll.hst,
      cashTotal:revCash.tot,etTotal:revET.tot,grandTotal:revAll.tot},
    exp:{totalSub:expAll.sub,totalGST:expTotalGST,totalPST:expTotalPST,totalHST:expAll.hst,totalTax:expAll.hst,grandTotal:expAll.sub+expAll.hst,totalCnt:expAll.cnt},
    netIncome,taxBalance,hstBreakdown,monthly:monthlyData,
    moTotal:{revCash:moT.rC,revET:moT.rE,revSub:moT.rS,revGST:moT.rGST,revPST:moT.rPST,revHST:moT.rHST,revTotal:moT.rT,orders:moT.o,expSub:moT.eS,expGST:moT.eGST,expPST:moT.ePST,expHST:moT.eHST,expTotal:moT.eT,expCnt:moT.eC,net:moT.n},
    expCats:catList.map(c=>({cat:c.cat,sub:c.sub,gst:c.gst,pst:c.pst,hst:c.hst,total:c.sub+c.hst,cnt:c.cnt}))
  };

  $('#taxBody').innerHTML=`
    <div class="summary-row">
      <div class="summary-item"><div class="label">Revenue (After Tax)</div><div class="value text-green">${fC(revAll.tot)}</div></div>
      <div class="summary-item"><div class="label">Expenses (After Tax)</div><div class="value text-red">${fC(expAll.sub+expAll.hst)}</div></div>
      <div class="summary-item"><div class="label">Net Income</div><div class="value" style="color:${netIncome>=0?'var(--green)':'var(--red)'}">${fC(netIncome)}</div></div>
      <div class="summary-item"><div class="label">Tax Balance (수금HST − 지급HST)</div><div class="value" style="color:${taxBalance>=0?'var(--red)':'var(--green)'}">${fC(taxBalance)}</div><div style="font-size:.75em;color:var(--text-muted);margin-top:2px">${taxBalance>=0?'CRA에 납부':'CRA에서 환급'}</div></div>
    </div>

    <div class="card" style="margin-bottom:20px">
      <h3 style="font-size:1em;margin-bottom:12px">💰 Revenue Summary — by Payment Method</h3>
      <table>
        <tr><th></th><th>CASH</th><th>E-Transfer</th><th>Total</th></tr>
        <tr><td class="text-bold">Revenue (Before Tax)</td><td>${fC(revCash.sub)}</td><td>${fC(revET.sub)}</td><td class="text-bold">${fC(revAll.sub)}</td></tr>
        <tr><td>GST (est.)</td><td>${fC(revTotalGST*cashRatio)}</td><td>${fC(revTotalGST*etRatio)}</td><td>${fC(revTotalGST)}</td></tr>
        <tr><td>PST (est.)</td><td>${fC(revTotalPST*cashRatio)}</td><td>${fC(revTotalPST*etRatio)}</td><td>${fC(revTotalPST)}</td></tr>
        <tr><td class="text-bold">HST</td><td>${fC(revCash.hst)}</td><td>${fC(revET.hst)}</td><td class="text-bold">${fC(revAll.hst)}</td></tr>
        <tr style="background:#D5F5E3"><td class="text-bold">Revenue (After Tax)</td><td class="text-bold">${fC(revCash.tot)}</td><td class="text-bold">${fC(revET.tot)}</td><td class="text-green text-bold">${fC(revAll.tot)}</td></tr>
      </table>
    </div>

    <div class="card" style="margin-bottom:20px">
      <h3 style="font-size:1em;margin-bottom:12px">💸 Expense Summary</h3>
      <table style="max-width:500px">
        <tr><th></th><th>Total</th></tr>
        <tr><td class="text-bold">Expenses (Before Tax)</td><td>${fC(expAll.sub)}</td></tr>
        <tr><td>GST (est.)</td><td>${fC(expTotalGST)}</td></tr>
        <tr><td>PST (est.)</td><td>${fC(expTotalPST)}</td></tr>
        <tr><td class="text-bold">HST</td><td class="text-bold">${fC(expAll.hst)}</td></tr>
        <tr style="background:#FADBD8"><td class="text-bold">Expenses (After Tax)</td><td class="text-red text-bold">${fC(expAll.sub+expAll.hst)}</td></tr>
      </table>
    </div>

    <div class="card" style="margin-bottom:20px">
      <h3 style="font-size:1em;margin-bottom:12px">🧾 HST Breakdown (by Rate)</h3>
      <div class="info-box" style="margin-bottom:12px">PO/Expense에 적용된 실제 세율별로 집계합니다. 서로 다른 퍼센테이지가 사용된 경우 각각 별도로 표시됩니다.</div>
      <table>
        <tr><th>Rate</th><th>Rev GST</th><th>Rev PST</th><th>Rev HST</th><th>Exp GST</th><th>Exp PST</th><th>Exp HST</th></tr>
        ${hstTbl||'<tr><td colspan="7" style="text-align:center;color:var(--text-muted)">No data</td></tr>'}
        <tr style="background:#F5F1EB;font-weight:bold"><td>TOTAL</td><td>${fC(revTotalGST)}</td><td>${fC(revTotalPST)}</td><td>${fC(revAll.hst)}</td><td>${fC(expTotalGST)}</td><td>${fC(expTotalPST)}</td><td>${fC(expAll.hst)}</td></tr>
      </table>
    </div>

    <div class="card" style="margin-bottom:20px">
      <h3 style="font-size:1em;margin-bottom:12px">📊 Monthly Summary — ${esc(yr)}</h3>
      <div style="overflow-x:auto"><table style="font-size:.8em">
        <tr><th>Month</th><th>Rev CASH</th><th>Rev E-Trf</th><th>Rev Sub</th><th>Rev GST</th><th>Rev PST</th><th>Rev HST</th><th>Rev Total</th><th>Orders</th><th>Exp Sub</th><th>Exp GST</th><th>Exp PST</th><th>Exp HST</th><th>Exp Total</th><th>Cnt</th><th>Net</th></tr>
        ${moTbl}
        <tr style="background:#F5F1EB;font-weight:bold">
          <td>TOTAL</td><td>${fC(moT.rC)}</td><td>${fC(moT.rE)}</td><td class="text-green">${fC(moT.rS)}</td><td>${fC(moT.rGST)}</td><td>${fC(moT.rPST)}</td><td>${fC(moT.rHST)}</td><td class="text-green">${fC(moT.rT)}</td><td>${moT.o}</td>
          <td class="text-red">${fC(moT.eS)}</td><td>${fC(moT.eGST)}</td><td>${fC(moT.ePST)}</td><td>${fC(moT.eHST)}</td><td class="text-red">${fC(moT.eT)}</td><td>${moT.eC}</td><td style="color:${moT.n>=0?'var(--green)':'var(--red)'}">${fC(moT.n)}</td>
        </tr>
      </table></div>
    </div>

    <div class="chart-row">
      <div class="chart-box"><h3>Monthly Revenue vs Expenses</h3><canvas id="chTax1" height="180"></canvas></div>
      <div class="chart-box"><h3>Expense by Category</h3><canvas id="chTax2" height="180"></canvas></div>
    </div>

    <div class="card" style="margin-bottom:20px">
      <h3 style="font-size:1em;margin-bottom:12px">📂 Expense by Category (T2125)</h3>
      <div style="overflow-x:auto"><table>
        <tr><th>Category</th><th>Subtotal</th><th>GST</th><th>PST</th><th>HST</th><th>Total</th><th>Count</th></tr>
        ${catList.map(c=>`<tr><td class="text-bold">${esc(c.cat)}</td><td class="text-red">${fC(c.sub)}</td><td>${fC(c.gst)}</td><td>${fC(c.pst)}</td><td>${fC(c.hst)}</td><td class="text-red text-bold">${fC(c.sub+c.hst)}</td><td>${c.cnt}</td></tr>`).join('')||'<tr><td colspan="7" style="text-align:center;color:var(--text-muted)">No expenses</td></tr>'}
        <tr style="background:#FADBD8;font-weight:bold"><td>TOTAL</td><td>${fC(expAll.sub)}</td><td>${fC(expTotalGST)}</td><td>${fC(expTotalPST)}</td><td>${fC(expAll.hst)}</td><td class="text-red">${fC(expAll.sub+expAll.hst)}</td><td>${expAll.cnt}</td></tr>
      </table></div>
    </div>

    <div class="info-box warn" id="taxExportMsg">💡 <strong>세금 보고 팁:</strong> 📥 Export to Excel 버튼으로 이 리포트를 엑셀 파일로 내보내서 회계사에게 제출하세요. Tax Balance가 양수면 CRA에 납부, 음수면 환급받을 금액입니다.</div>`;

  // Charts
  const revArr=[],expArr=[];
  for(let m=1;m<=12;m++){const ms=String(m).padStart(2,'0');
    const rc=moRevCash.find(x=>x.m===ms)||{sub:0};const re=moRevET.find(x=>x.m===ms)||{sub:0};
    revArr.push(rc.sub+re.sub);expArr.push((moExp.find(x=>x.m===ms)||{sub:0}).sub);
  }
  makeChart('chTax1',{type:'bar',data:{labels:months,datasets:[
    {label:'Revenue',data:revArr,backgroundColor:'#27AE60',borderRadius:4},
    {label:'Expenses',data:expArr,backgroundColor:'#E74C3C',borderRadius:4}
  ]},options:{plugins:{legend:{position:'top'}},scales:{y:{beginAtZero:true}}}});
  if(catList.length>0){
    const clr=['#8B6F4E','#2980B9','#E74C3C','#F39C12','#9B59B6','#1ABC9C','#E67E22','#3498DB','#C0392B','#16A085'];
    makeChart('chTax2',{type:'doughnut',data:{labels:catList.map(c=>c.cat),datasets:[{data:catList.map(c=>c.sub),backgroundColor:clr.slice(0,catList.length)}]},options:{plugins:{legend:{position:'right'}}}});
  }
};

window.exportTaxXlsx=async()=>{
  if(!_taxData){alert('먼저 리포트를 로드하세요');return;}
  const r=await api.exportTaxXlsx(_taxData);
  const el=$('#taxExportMsg');
  if(r.ok&&el) el.innerHTML=`<div class="info-box success">✅ 엑셀 파일이 저장되었습니다.</div>`;
  else if(r.error&&el) el.innerHTML=`<div class="info-box err">❌ Export 실패: ${esc(r.error)}</div>`;
};

// ============================================================
// DELIVERY ROUTE OPTIMIZER
// ============================================================
let _geocodeCache={}; // address → {lat,lng} cache to avoid repeat API calls

window.openDeliveryOptimizer=async()=>{
  const ci=(await apiQuery("SELECT store_address,store_lat,store_lng,gmap_api_key FROM company_info WHERE id=1")).data[0]||{};
  if(!ci.gmap_api_key||!ci.store_lat){alert('Settings에서 Google Maps API Key와 출발지 주소를 먼저 설정하세요.');return;}

  // Get ALL non-cancelled POs that have a customer with address OR have delivery coords
  const today=new Date().toLocaleDateString('en-CA');
  const orders=(await apiQuery(`SELECT po.id,po.order_date,po.delivery_date,po.delivery_address,po.total,po.order_status,po.payment_status,po.payment_method,po.note,po.delivered,
      po.customer_id as cid, c.name as cn,c.cust_id as ccid,c.address as cust_addr,c.lat as cust_lat,c.lng as cust_lng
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

  openM(`<h3 style="margin-bottom:12px">🚚 배달 경로 최적화</h3>
    <div class="info-box">📍 출발지: <strong>${esc(ci.store_address)}</strong></div>
    <div style="margin:12px 0">
      <div class="fg-row">
        <div class="fg"><label>From</label><input type="date" id="delFrom" value="${today}"></div>
        <div class="fg"><label>To</label><input type="date" id="delTo" value="${today}"></div>
        <div class="fg"><label>배달원 수</label><input type="number" id="delDrivers" value="1" min="1" max="10" style="width:80px"></div>
        <div class="fg" style="align-self:flex-end"><button class="btn blue" onclick="filterDeliveryOrders()">🔍 Filter</button></div>
      </div>
      <div style="margin-top:8px;font-size:.85em;color:var(--text-muted)">💡 배송 완료된 주문은 자동 제외됩니다. 체크박스로 배달할 주문만 선택하세요.</div>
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

  let tbl=`<table style="font-size:.9em"><tr><th><input type="checkbox" id="delCheckAll" onchange="toggleDelAll()"></th><th>PO#</th><th>Date</th><th>Customer</th><th>Address</th><th>📍</th><th>Total</th><th>Order</th><th>Payment</th><th>Status</th></tr>`;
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
      <td>${esc(o.ccid||'')} ${esc(o.cn||'')}</td>
      <td style="max-width:160px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="${esc(addr)}">${esc(addr||'-')}</td>
      <td>${hasCoords?'<span style="color:#27AE60" title="좌표 있음">✅</span>':'<span style="color:#E67E22" title="Geocoding 필요">📍</span>'}</td>
      <td class="text-green">${fC(o.total)}</td>
      <td>${os?`<span class="badge ${osBadge}">${esc(os)}</span>`:'-'}</td>
      <td><span class="badge ${pm==='CASH'?'badge-green':'badge-blue'}">${esc(pm)}</span></td>
      <td><span class="badge ${psBadge}">${esc(ps)}</span></td>
    </tr>`;
  }
  tbl+=`</table>`;

  const coordCnt=filtered.filter(o=>o._lat&&o._lat!==0).length;
  const needGeo=filtered.length-coordCnt;

  $('#delOrderList').innerHTML=`${tbl}
    <div style="margin-top:12px;display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px">
      <span style="font-size:.85em;color:var(--text-muted)">
        총 ${filtered.length}건 | ✅ 좌표 ${coordCnt}건 | 📍 Geocoding 필요 ${needGeo}건
      </span>
      <button class="btn green" onclick="runDeliveryOptimize()" style="padding:10px 24px">🚀 최적 경로 계산</button>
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

  $('#delResult').innerHTML='<div class="info-box">🔄 좌표를 확인하고 경로를 계산 중입니다...</div>';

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
      $('#delResult').innerHTML='<div class="info-box err">❌ 유효한 주소를 가진 주문이 없습니다. 고객 주소를 확인하세요.</div>';
      return;
    }

    let statusMsg='';
    if(geocoded>0) statusMsg+=`📍 ${geocoded}건 주소 → 좌표 변환 완료. `;
    if(geoFailed>0) statusMsg+=`⚠️ ${geoFailed}건 주소 변환 실패 (제외됨). `;

    // K-means clustering
    const clusters=kMeansCluster(selected,drivers);

    let resultHtml='';
    let grandDist=0, grandTime=0;
    const colors=['#E74C3C','#2980B9','#27AE60','#F39C12','#9B59B6','#1ABC9C','#E67E22','#34495E','#C0392B','#16A085'];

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
        <h4 style="color:${color}">🚗 배달원 ${d+1} — ${cluster.length}건</h4>`;

      if(routeResult.ok){
        grandDist+=routeResult.totalDistance;
        grandTime+=routeResult.totalDuration;

        let orderedCluster=cluster;
        if(routeResult.waypointOrder&&routeResult.waypointOrder.length>0){
          orderedCluster=routeResult.waypointOrder.map(i=>cluster[i]);
        }

        resultHtml+=`<div style="margin:8px 0;font-size:.9em;color:var(--text-muted)">총 거리: <strong>${esc(routeResult.totalDistanceText)}</strong> | 예상 시간: <strong>${esc(routeResult.totalDurationText)}</strong></div>`;
        resultHtml+=`<table style="font-size:.85em"><tr><th>#</th><th>PO</th><th>Customer</th><th>Address</th><th>Distance</th><th>Time</th></tr>`;

        const legs=routeResult.legs||[];
        for(let i=0;i<orderedCluster.length;i++){
          const o=orderedCluster[i];
          const leg=legs[i]||{};
          resultHtml+=`<tr>
            <td><span style="background:${color};color:#fff;padding:2px 8px;border-radius:10px;font-weight:bold">${i+1}</span></td>
            <td>#${o.id}</td>
            <td>${esc(o.ccid||'')} ${esc(o.cn||'')}</td>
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
        resultHtml+=`<div style="display:flex;gap:8px;align-items:center;padding:8px 12px;background:#f8f6f2;border:1px solid var(--border);border-radius:6px;margin-top:8px;font-size:.82em">
          <span>📱</span>
          <input value="${esc(mapsLink)}" readonly style="flex:1;border:none;background:transparent;font-size:.85em;color:var(--text)" onclick="this.select()">
          <button class="btn" style="padding:4px 10px;font-size:.8em" data-link="${esc(mapsLink)}" onclick="navigator.clipboard.writeText(this.dataset.link);this.textContent='✓ Copied';setTimeout(()=>this.textContent='Copy',1500)">Copy</button>
        </div>`;
      } else {
        resultHtml+=`<div class="info-box err">❌ Route error: ${esc(routeResult.error)}</div>`;
        for(let i=0;i<cluster.length;i++){
          resultHtml+=`<div style="font-size:.85em;padding:4px 0">${i+1}. #${cluster[i].id} ${esc(cluster[i].cn||'')} — ${esc(cluster[i].delivery_address||'')}</div>`;
        }
      }
      resultHtml+=`</div>`;
    }

    resultHtml=`<div class="info-box success" style="margin-top:16px">
      <strong>🚚 총 ${clusters.length}명 배달원 | ${selected.length}건 배달</strong><br>
      총 이동거리: <strong>${(grandDist/1000).toFixed(1)} km</strong> | 총 예상시간: <strong>${Math.ceil(grandTime/60)}분</strong>
      ${statusMsg?`<br><span style="font-size:.85em">${statusMsg}</span>`:''}
    </div>`+resultHtml;

    $('#delResult').innerHTML=resultHtml;
  } catch(err){
    $('#delResult').innerHTML=`<div class="info-box err">❌ Error: ${esc(err.message)}</div>`;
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
    <div class="card" style="max-width:700px;margin-bottom:20px"><h3>☁️ Supabase 연결</h3>
      <div class="db-info-grid">
        <div class="db-info-item"><div class="label">상태</div><div class="value">${online?'<span class="badge badge-green">온라인</span>':'<span class="badge badge-orange">오프라인 (보기 전용)</span>'}</div></div>
        <div class="db-info-item"><div class="label">로그인 계정</div><div class="value" style="font-size:.85em">${esc(st.user?.email||'-')}</div></div>
        <div class="db-info-item"><div class="label">프로젝트</div><div class="value" style="font-size:.85em">${esc(st.projectRef||'-')}</div></div>
        ${c?`<div class="db-info-item"><div class="label">Products / Customers</div><div class="value">${fN(c.catalog)} / ${fN(c.customers)}</div></div>
        <div class="db-info-item"><div class="label">POs / 재고 품목</div><div class="value">${fN(c.orders)} / ${fN(c.materials)}</div></div>
        <div class="db-info-item"><div class="label">Expenses</div><div class="value">${fN(c.expenses)}</div></div>`:''}
      </div>
      <div class="btn-group" style="gap:10px;margin-top:12px">
        ${online?'':'<button class="btn green" onclick="doReconnect()">🔌 다시 연결</button>'}
        <button class="btn gray" onclick="doLogout()">로그아웃</button>
        <button class="btn gray" onclick="showSetup(true)">연결 설정 바꾸기</button>
        <button class="btn gray" onclick="exportConn()" title="직원 컴퓨터에서 연결 설정을 한 번에 불러올 수 있는 파일을 만듭니다">직원 컴퓨터용 연결 파일 만들기</button>
      </div><div id="connMsg"></div>
    </div>
    <div class="card" style="max-width:700px;margin-bottom:20px"><h3>📊 Supabase 사용량 <span style="font-weight:normal;font-size:.75em;color:var(--text-muted)">(무료 플랜 한도 기준)</span></h3>
      <div id="usageBox">${online?'<div style="color:var(--text-muted)">불러오는 중...</div>':'<div style="color:var(--text-muted)">온라인일 때 확인할 수 있습니다.</div>'}</div>
      ${online?'<div style="text-align:right;margin-top:8px"><button class="btn gray" onclick="loadUsage()">🔄 새로 고침</button></div>':''}
    </div>
    <div class="card" style="max-width:700px;margin-bottom:20px"><h3>💾 로컬 자동 백업</h3>
      <div class="info-box" style="font-size:.85em">데이터는 Supabase에 저장되고, 만약을 대비해 아래 폴더에도 자동으로 사본을 저장합니다. (로그인할 때, 30분마다, 앱을 닫을 때)<br>
        인터넷이 끊기면 이 사본을 <strong>보기 전용</strong>으로 열 수 있습니다. 날짜별 사본은 14일치를 보관하고, 영수증 사진도 함께 저장합니다.</div>
      <div class="db-info-grid">
        <div class="db-info-item" style="grid-column:1/-1"><div class="label">백업 폴더</div><div class="value" style="font-size:.85em;word-break:break-all">${esc(st.backupDir||'')}</div></div>
        <div class="db-info-item"><div class="label">마지막 백업</div><div class="value" id="bkLast">${fTime(st.lastBackup)}</div></div>
      </div>
      <div class="btn-group" style="gap:10px;margin-top:12px">
        <button class="btn blue" onclick="doBackup()" ${online?'':'disabled'}>💾 지금 백업</button>
        <button class="btn" onclick="chooseBackupDir()">📁 백업 폴더 바꾸기</button>
        <button class="btn gray" onclick="api.backupOpenDir()">📂 백업 폴더 열기</button>
      </div><div id="bkMsg"></div>
    </div>
    <div class="card" style="max-width:700px"><h3>📥 기존 데이터 가져오기</h3>
      <div class="info-box" style="font-size:.85em">이전 버전에서 쓰던 DB 파일(<strong>inventory.sqlite</strong>)이나 로컬 백업 파일(<strong>gyeongyang-backup.sqlite</strong>)의 데이터를 Supabase로 올립니다. 영수증 사진도 함께 올립니다.<br>
        Supabase에 데이터가 <strong>하나도 없을 때만</strong> 할 수 있습니다. (덮어쓰기 방지) 확인 대기 중인 영수증은 옮기지 않습니다.</div>
      <button class="btn green" onclick="doImportOld()" ${online&&c&&!(c.catalog||c.customers||c.orders||c.materials||c.expenses)?'':'disabled'}>📥 파일 선택해서 가져오기</button>
      <div id="impMsg"></div>
    </div>`;
  if(online)loadUsage();
}
const fBytes=b=>b>=1024*1024*1024?(b/1024/1024/1024).toFixed(2)+' GB':b>=1024*1024?(b/1024/1024).toFixed(1)+' MB':Math.round(b/1024)+' KB';
function usageBar(label,used,limit,extra){
  const pct=Math.min(100,used/limit*100),col=pct>=90?'#C0392B':pct>=75?'#E67E22':'#27AE60';
  return `<div style="margin:10px 0"><div style="display:flex;justify-content:space-between;font-size:.9em"><span><strong>${label}</strong></span><span>${fBytes(used)} / ${fBytes(limit)} (${pct.toFixed(1)}%)</span></div>
    <div style="height:12px;background:#ECEFF1;border-radius:6px;overflow:hidden;margin-top:4px"><div style="height:100%;width:${Math.max(pct,0.5)}%;background:${col}"></div></div>
    ${extra?`<div style="font-size:.8em;color:var(--text-muted);margin-top:3px">${extra}</div>`:''}</div>`;
}
window.loadUsage=async()=>{
  const box=$('#usageBox');if(!box)return;
  const u=await api.cloudUsage();
  if(!u.ok){box.innerHTML=`<div class="info-box warn" style="font-size:.85em">${esc(u.error)}</div>`;return;}
  const avg=u.receiptCount?u.receiptBytes/u.receiptCount:0;
  const left=avg?Math.max(0,Math.floor((u.storageLimit-u.storageBytes)/avg)):0;
  box.innerHTML=usageBar('🗄 데이터베이스',u.dbBytes,u.dbLimit,'거래처, 제품, PO, Expense 등 모든 기록')+
    usageBar('🧾 영수증 사진',u.storageBytes,u.storageLimit,`사진 ${fN(u.receiptCount)}장${avg?` · 평균 ${fBytes(avg)}/장 · 지금 크기로 약 ${fN(left)}장 더 저장 가능`:''}`)+
    `<div style="font-size:.78em;color:var(--text-muted)">${esc(fTime(u.at))} 기준, 앱이 DB에서 직접 계산한 값입니다. Supabase 대시보드의 Usage 화면은 몇 시간 단위로 갱신되어 조금 다를 수 있습니다.</div>`+
    (u.storageBytes/u.storageLimit>=0.8||u.dbBytes/u.dbLimit>=0.8?'<div class="info-box warn" style="font-size:.85em;margin-top:8px">⚠️ 무료 한도의 80%를 넘었습니다. 유료 플랜(월 $25)으로 바꾸거나 오래된 사진 정리를 준비하세요. (영수증은 6년 보관 의무가 있으니 지우기 전에 로컬 백업을 확인하세요)</div>':'');
};
window.doBackup=async()=>{
  const m=$('#bkMsg');if(m)m.innerHTML='<div class="info-box" style="margin-top:8px">백업하는 중... (처음에는 영수증 사진을 내려받느라 시간이 걸릴 수 있습니다)</div>';
  const r=await api.backupNow();
  if(!m)return;
  if(r.ok){m.innerHTML=`<div class="info-box success" style="margin-top:8px">✅ 백업했습니다: ${esc(r.file)}${r.photos?` · 영수증 사진 ${r.photos}장 저장`:''}${r.photoErrors?` · 사진 ${r.photoErrors}장은 내려받지 못했습니다`:''}</div>`;const l=$('#bkLast');if(l)l.textContent=fTime(r.at);}
  else m.innerHTML=`<div class="info-box err" style="margin-top:8px">❌ ${esc(r.error||'실패')}</div>`;
};
window.chooseBackupDir=async()=>{const r=await api.backupChooseDir();if(r.ok)loadBackup();else if(r.error)alert(r.error);};
window.exportConn=async()=>{
  if(!confirm('연결 파일에는 앱 DB 비밀번호가 들어 있습니다.\n직원 컴퓨터에서 불러온 뒤에는 파일을 지워 주세요. 계속할까요?'))return;
  const r=await api.cloudExportConfig();
  if(r.ok)$('#connMsg').innerHTML=`<div class="info-box success" style="margin-top:8px">✅ 저장했습니다: ${esc(r.path)}<br>직원 컴퓨터의 첫 화면에서 [연결 파일 불러오기]로 선택하세요. 직원은 자기 이메일과 비밀번호로 로그인합니다.</div>`;
  else if(r.error)$('#connMsg').innerHTML=`<div class="info-box err" style="margin-top:8px">❌ ${esc(r.error)}</div>`;
};
window.doImportOld=async()=>{
  if(!confirm('선택한 파일의 데이터를 Supabase로 올립니다. 계속할까요?'))return;
  const m=$('#impMsg');m.innerHTML='<div class="info-box" style="margin-top:8px">⏳ 가져오는 중... 영수증 사진이 많으면 몇 분 걸릴 수 있습니다.</div>';
  const r=await api.importOldDb();
  if(r.ok){
    const t=r.tables||{};
    m.innerHTML=`<div class="info-box success" style="margin-top:8px">✅ 가져왔습니다. 거래처 ${t.customers||0}, 제품 ${t.catalog||0}, PO ${t.purchase_orders||0}, Expense ${t.expenses||0}건 · 영수증 사진 ${r.receipts.uploaded}장${r.receipts.missing?` (찾지 못한 사진 ${r.receipts.missing}장)`:''}</div>`;
    setTimeout(loadBackup,2500);
  }else m.innerHTML=r.error?`<div class="info-box err" style="margin-top:8px">❌ ${esc(r.error)}</div>`:'';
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
    if(p.state==='closing')updBar('💾 앱을 닫기 전에 백업하는 중입니다...','#7F8C8D');
    if(p.state==='done'){const l=$('#bkLast');if(l)l.textContent=fTime(p.at);}
  });
}

// ============================================================
// 시작 화면: 연결 설정 → 로그인 → (인터넷이 없으면) 오프라인 보기
// ============================================================
function gate(html){
  let g=document.getElementById('gate');
  if(!g){g=document.createElement('div');g.id='gate';document.body.appendChild(g);}
  g.innerHTML=`<div class="gate-box"><div class="gate-logo">🎓 나만의 경영박사</div>${html}</div>`;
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
      <button class="btn gray" onclick="importConn()">📄 연결 파일 불러오기</button>
      <span>${fromSettings?'<button class="btn gray" onclick="closeGate()">취소</button> ':''}<button class="btn" onclick="setupTest()">🔌 연결 테스트</button> <button class="btn green" onclick="setupSave()">저장</button></span>
    </div><div id="gateMsg"></div>`);
};
const suConf=()=>({poolerUri:$('#suUri').value.trim(),appPassword:$('#suPw').value,publishableKey:$('#suKey').value.trim()});
window.setupTest=async()=>{gateMsg('<div class="info-box" style="margin-top:10px">확인하는 중...</div>');const r=await api.cloudTest(suConf());gateMsg(r.ok?'<div class="info-box success" style="margin-top:10px">✅ 연결되었습니다. 저장을 누르세요.</div>':`<div class="info-box err" style="margin-top:10px">❌ ${esc(r.error)}</div>`);};
window.setupSave=async()=>{gateMsg('<div class="info-box" style="margin-top:10px">확인하는 중...</div>');const r=await api.cloudSaveConfig(suConf());if(r.ok)showLogin();else gateMsg(`<div class="info-box err" style="margin-top:10px">❌ ${esc(r.error)}</div>`);};
window.importConn=async()=>{const r=await api.cloudImportConfig();if(r.ok){alert('연결 설정을 불러왔습니다.\n보안을 위해 연결 파일은 지워 주세요.');showLogin();}else if(r.error)gateMsg(`<div class="info-box err" style="margin-top:10px">❌ ${esc(r.error)}</div>`);};

window.showLogin=(msg)=>{
  gate(`<h3>로그인</h3>
    ${msg?`<div class="info-box warn">${esc(msg)}</div>`:''}
    <div class="fg"><label>이메일</label><input id="liEmail" type="email" autocomplete="username"></div>
    <div class="fg"><label>비밀번호</label><input id="liPw" type="password" autocomplete="current-password" onkeydown="if(event.key==='Enter')doLogin()"></div>
    <div style="display:flex;gap:8px;justify-content:space-between;margin-top:12px">
      <button class="btn gray" onclick="showSetup()">연결 설정 바꾸기</button>
      <button class="btn green" onclick="doLogin()" style="padding:10px 30px">로그인</button>
    </div><div id="gateMsg"></div>`);
  setTimeout(()=>$('#liEmail')?.focus(),50);
};
window.doLogin=async()=>{
  gateMsg('<div class="info-box" style="margin-top:10px">로그인하는 중...</div>');
  const r=await api.login($('#liEmail').value,$('#liPw').value);
  if(r.ok){closeGate();enterApp(r);return;}
  if(r.networkError){showNoNetwork(r.offlineAvailable);return;}
  gateMsg(`<div class="info-box err" style="margin-top:10px">❌ ${esc(r.error)}</div>`);
};
function showNoNetwork(offlineAvailable){
  gate(`<h3>📴 인터넷에 연결할 수 없습니다</h3>
    <div class="info-box warn">Supabase에 접속하지 못했습니다. 인터넷 연결을 확인하세요.${offlineAvailable?'<br>그동안 이 컴퓨터의 마지막 백업을 <strong>보기 전용</strong>으로 열 수 있습니다. (입력과 수정은 할 수 없습니다)':''}</div>
    <div style="display:flex;gap:8px;justify-content:flex-end;margin-top:12px">
      ${offlineAvailable?'<button class="btn" onclick="openOffline()">📖 오프라인으로 보기</button>':''}
      <button class="btn green" onclick="startApp()">🔄 다시 시도</button>
    </div><div id="gateMsg"></div>`);
}
window.openOffline=async()=>{const r=await api.goOffline();if(r.ok){closeGate();enterApp(r);}else gateMsg(`<div class="info-box err" style="margin-top:10px">❌ ${esc(r.error)}</div>`);};

function enterApp(st){
  window._appMode=st.mode;
  const old=document.getElementById('offBar');if(old)old.remove();
  if(st.mode==='offline'){
    const b=document.createElement('div');b.id='offBar';
    b.innerHTML=`📴 오프라인 보기 전용입니다. 마지막 백업: ${esc(fTime(st.lastBackup))} · 입력과 수정은 인터넷이 연결된 뒤에 할 수 있습니다. <button onclick="doReconnect()">🔌 다시 연결</button>`;
    document.body.appendChild(b);
  }
  load('dash');
}
window.startApp=async()=>{
  const st=await api.appState();
  if(!st.configured)return showSetup();
  if(st.mode==='online'||st.mode==='offline'){closeGate();return enterApp(st);}
  if(st.networkError)return showNoNetwork(st.offlineAvailable);
  showLogin(st.error?`자동 로그인에 실패했습니다: ${st.error}`:'');
};


function load(p){switch(p){
  case'dash':return loadDash();
  case'materials':return loadMaterials();
  case'cust':return loadCust();
  case'catalog':return loadCatalog();
  case'po':return loadPO();
  case'expense':return loadExpense();
  case'custReport':return loadCustReport();
  case'taxReport':return loadTaxReport();
  case'companyInfo':return loadCompanyInfo();
  case'backup':return loadBackup();
}}
startApp();

// Show app version in sidebar
if(window.api?.getAppVersion){
  window.api.getAppVersion().then(r=>{
    const el=document.getElementById('appVer');
    if(r.version)window._appVersion=r.version;
    if(el&&r.version){
      el.textContent=`v${r.version} | 나만의 경영박사`;
      // 버전 표시를 누르면 업데이트를 확인합니다.
      el.title='클릭하면 업데이트를 확인합니다';el.style.cursor='pointer';
      el.onclick=()=>window.api.updateCheck&&window.api.updateCheck();
    }
  });
}
