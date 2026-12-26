// 나만의 경영박사: 휴대폰 앱의 배달, 새 주문, 받을 돈 탭
// 배달할 주문을 예정일 순서로 보고, 배달 완료와 입금을 기록하고, 주문과 거래처를 입력하거나 고칩니다.
// 금액 계산과 입금 상태 계산은 DB 함수(create_po, add_payment, pay_orders 등)가 하므로 컴퓨터 앱과 결과가 같습니다.
// 보안: 인라인 이벤트(onclick="...")를 쓰지 않고, data-act 속성으로 버튼을 구분합니다. (CSP)
import { esc, localDate, round2, orderPreview, qtyText, dueLabel } from './core.js';

const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];
const fC = n => { const v = round2(n); return (v < 0 ? '−$' : '$') + Math.abs(v).toFixed(2); };
const METHODS = ['현금', '이체', '체크'];
const payBtns = (act, suffix, amt) => `<div class="obtns pay">${METHODS.map((m, i) => `<button${i ? ' class="navy"' : ''} data-act="${act}" data-method="${m}"${amt ? ` data-amt="${amt}"` : ''}>${m} ${suffix}</button>`).join('')}</div>`;
let ctx = null;         // { sb, app, markWrite, recentWrite, goTab }
let view = 'orders', past = false, search = '', orders = [], groups = [];
let openId = 0; // 펼쳐 둔 주문. past: 지난 주문 보기
let channel = null, rtTimer = null, searchTimer = null;

const rpc = async (fn, args) => {
  ctx.markWrite();
  const { data, error } = await ctx.sb.rpc(fn, args);
  if (error) throw new Error(friendly(error.message));
  return data;
};
const read = async (fn, args) => {
  const { data, error } = await ctx.sb.rpc(fn, args);
  if (error) throw new Error(friendly(error.message));
  return data;
};
function friendly(m) {
  m = String(m || '');
  if (/fetch|network/i.test(m)) return '인터넷에 연결할 수 없습니다. 연결을 확인하고 다시 시도하세요.';
  if (/does not exist|Could not find the function/i.test(m)) return 'Supabase에서 최신 setup.sql을 한 번 더 실행해 주세요. (사장님께 알려 주세요)';
  return m;
}
const payNote = (method, note) => [method, String(note || '').trim()].filter(Boolean).join(' · ');

// ---------- 시작 / 끝 ----------
export function showOrders(c, tab) {
  ctx = c; if (view !== tab) search = ''; view = tab; orders = []; past = false; hideUndo(); closeNote();
  if (tab === 'new') return showOrderForm();
  ctx.app.innerHTML = `
    <input id="oSearch" type="search" placeholder="${view === 'unpaid' ? '이름, 전화로 검색' : '모든 주문에서 찾기 (이름, 전화, 주소, 번호)'}" value="${esc(search)}" autocomplete="off">
    <div id="oList" style="margin-top:10px"><div class="center muted">불러오는 중...</div></div>`;
  $('#oSearch').oninput = e => { hideUndo(); search = e.target.value; clearTimeout(searchTimer); searchTimer = setTimeout(renderList, 300); };
  $('#oList').onclick = onListClick;
  renderList();
  startRealtime();
}
// 위쪽 숫자: 남은 배달, 받을 돈, 오늘 받은 돈
async function renderStats() {
  try {
    const t = await read('delivery_summary', { p_today: localDate() }), el = $('#stats');
    if (!el || view !== 'orders' || !$('#oList')) return;
    el.innerHTML = `<div><span>남은 배달</span><b>${Number(t.left)}건</b></div><div><span>받을 돈</span><b class="due">${fC(t.due)}</b></div><div><span>오늘 받은 돈</span><b>${fC(t.received)}</b></div>`;
    el.classList.remove('hidden');
  } catch (_) { }
}
export async function stopOrders() {
  clearTimeout(rtTimer);
  if (channel && ctx) { try { await ctx.sb.removeChannel(channel); } catch (_) { } }
  channel = null; hideUndo(); closeNote();
}

// 다른 기기(컴퓨터, 다른 휴대폰)에서 주문이나 입금이 바뀌면 목록을 새로 고칩니다.
function startRealtime() {
  if (channel) return;
  const on = () => {
    if (ctx.recentWrite()) return;
    clearTimeout(rtTimer);
    rtTimer = setTimeout(() => {
      const a = document.activeElement;
      if (!$('#oList')) return;
      if (a && a.closest && a.closest('#oList') && /^(INPUT|SELECT)$/.test(a.tagName)) return; // 입력 중이면 기다립니다.
      renderList();
    }, 1000);
  };
  channel = ctx.sb.channel('gb-orders')
    .on('postgres_changes', { event: '*', schema: 'public', table: 'purchase_orders' }, on)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'payment_log' }, on)
    .subscribe();
}

// ---------- 목록 ----------
async function renderList() {
  const box = $('#oList'); if (!box) return;
  try {
    if (view === 'unpaid') {
      groups = await read('unpaid_by_customer', { p_search: search }) || [];
      if ($('#oList') !== box) return;
      box.innerHTML = groups.length ? renderGroups() : '<div class="card center muted">받을 돈이 없습니다.</div>';
    } else {
      // 평소에는 배달할 주문 전부, 검색하거나 [지난 주문 보기]를 누르면 모든 주문에서 찾습니다.
      const all = past || !!search.trim();
      const data = await read('delivery_orders', { p_filter: all ? 'all' : 'todo', p_search: search, p_today: localDate(), p_limit: all ? 60 : 200 }) || [];
      if ($('#oList') !== box) return;
      orders = data;
      // 배달과 입금이 모두 끝났으면 다음 배달을 펼칩니다.
      const cur = orders.find(o => o.id === openId);
      if (!cur || (cur.delivered && !(Number(cur.remaining) > 0))) openId = all ? 0 : (orders.find(o => !o.delivered) || {}).id || 0;
      if (all) box.innerHTML = `${past && !search.trim() ? '<div class="dday"><span>지난 주문까지 최근 60건</span><button class="light mini" data-act="todo">배달할 주문 보기</button></div>' : ''}`
        + (orders.length ? orders.map(renderCard).join('') : '<div class="card center muted">주문이 없습니다.</div>');
      else box.innerHTML = renderDays() + '<button class="light wide" data-act="past">지난 주문 보기</button>';
      renderStats();
    }
  } catch (err) { box.innerHTML = `<div class="msg err">${esc(err.message)}</div>`; }
}

const mapUrl = a => 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(a);
const telUrl = p => 'tel:' + String(p || '').replace(/[^0-9+]/g, '');

// 배달할 주문을 예정일별로 묶습니다. 늦은 배달이 맨 위, 날짜 미정과 오늘 배달 완료가 아래입니다.
// 배달 완료를 눌렀어도 돈을 다 받기 전에는, 펼쳐 둔 카드가 제자리에 남습니다. (이어서 입금을 누를 수 있도록)
function renderDays() {
  const t = localDate(), done = orders.filter(o => o.delivered && !(o.id === openId && Number(o.remaining) > 0));
  const days = [];
  for (const o of orders) {
    if (done.includes(o)) continue;
    const d = dueLabel(o.delivery_date, t), key = d.key === 'late' ? o.delivery_date : d.key;
    let g = days.find(x => x.key === key); if (!g) days.push(g = { key, late: d.key === 'late', text: d.text, list: [] });
    g.list.push(o);
  }
  const head = (text, n, cls) => `<div class="dday${cls || ''}"><span>${esc(text)}</span><span>${n}건</span></div>`;
  return (days.length ? days.map(g => head(g.text, g.list.length, g.late ? ' late' : '') + g.list.map(renderCard).join('')).join('')
    : '<div class="card center muted">배달할 주문이 없습니다.</div>')
    + (done.length ? head('오늘 배달 완료', done.length) + done.map(renderCard).join('') : '');
}

function renderCard(o) {
  const rem = Number(o.remaining) || 0, open = o.id === openId;
  return `<div class="card ocard${o.delivered ? ' done' : ''}" data-id="${o.id}">
    <div class="ohead" data-act="open"><div><b>${esc(o.name || '(거래처 없음)')}</b>
      <div class="muted">${o.delivered ? '<span class="green-t">배달 완료</span> · ' : ''}${past || search.trim() ? `${esc(o.delivery_date || o.order_date)} · ` : ''}${(o.items || []).map(i => `${esc(i.name)} ${esc(qtyText(i.qty))}`).join(', ') || '품목 없음'}</div></div>
      <span class="amt ${rem > 0 ? 'red-t' : 'muted'}">${rem > 0 ? fC(rem) : '받음'}</span></div>
    ${o.cust_note ? `<div class="note-box">${esc(o.cust_note)}</div>` : ''}
    <div class="odetail${open ? '' : ' hidden'}">
      ${o.address ? `<div class="oline">${esc(o.address)}</div>` : ''}
      ${o.note ? `<div class="oline">주문 메모: ${esc(o.note)}</div>` : ''}
      <div class="muted">주문 ${o.id} · 배달 예정일 ${esc(o.delivery_date || '미정')}</div>
      <div class="obtns">${o.address ? `<a class="btn light" href="${esc(mapUrl(o.address))}" target="_blank" rel="noopener">길 찾기</a>` : ''}${o.phone ? `<a class="btn light" href="${esc(telUrl(o.phone))}">전화</a>` : ''}
        <button class="${o.delivered ? 'light' : 'navy'}" data-act="deliv" data-on="${o.delivered ? 0 : 1}">${o.delivered ? '배달 완료 취소' : '배달 완료'}</button></div>
      <div class="oamt"><span>남은 돈${Number(o.paid) > 0 ? ` <span class="muted">(합계 ${fC(o.total)} 중 ${fC(o.paid)} 받음)</span>` : ''}</span><b class="${rem > 0 ? 'red-t' : 'green-t'}">${fC(rem)}</b></div>
      ${rem > 0 ? payBtns('pay', '받음', rem) + '<button class="light wide" data-act="partial">일부만 받았을 때</button>' : ''}
      <div class="opartial hidden">
        <label>받은 금액 ($)</label><input type="number" inputmode="decimal" step="0.01" min="0" class="pAmt" value="${rem > 0 ? rem.toFixed(2) : ''}">
        <label>메모 (선택)</label><input class="pNote" placeholder="예: 나머지는 다음 주">
        ${payBtns('paypart', '기록')}
      </div>
      ${(o.payments || []).length ? `<details class="opays"><summary class="muted">입금 기록 ${o.payments.length}건</summary>
        ${o.payments.map(p => `<div class="opay">${esc(p.date)} · <b>${fC(p.amount)}</b> ${p.note ? `· ${esc(p.note)}` : ''} <button class="light mini" data-act="delpay" data-log="${p.id}">지우기</button></div>`).join('')}</details>` : ''}
      <div class="obtns"><button class="light" data-act="edit">주문 수정</button>${o.customer_id ? '<button class="light" data-act="cust">거래처 · 노트 수정</button>' : ''}</div>
    </div>
  </div>`;
}

function renderGroups() {
  const total = round2(groups.reduce((s, g) => s + Number(g.owed), 0));
  return `<div class="card"><div class="ohead"><span>받을 돈 합계 <span class="muted">${groups.length}곳</span></span><b class="red-t" style="font-size:24px">${fC(total)}</b></div></div>
    ${groups.map(g => `<div class="card ogroup" data-cid="${g.customer_id}">
      <div class="ohead" data-act="gopen"><div><b>${esc(g.name)}</b>
        <div class="muted">주문 ${g.count}건 · 가장 오래된 주문 ${esc(g.oldest)}</div></div>
        <span class="amt red-t">${fC(g.owed)}</span></div>
      <div class="gbody hidden">
        ${(g.orders || []).map(o => `<label class="gorder"><input type="checkbox" class="gchk" value="${o.id}" data-rem="${o.remaining}" checked>
          <span>주문 ${o.id} · ${esc(o.order_date)}</span><b>${fC(o.remaining)}</b></label>`).join('')}
        <label>받은 금액 ($)</label><input type="number" inputmode="decimal" step="0.01" min="0" class="gAmt" value="${Number(g.owed).toFixed(2)}">
        <div class="muted" style="margin-top:4px">오래된 주문부터 남은 돈을 채웁니다.</div>
        ${payBtns('gpay', '받음')}
      </div></div>`).join('')}`;
}

async function onListClick(e) {
  const b = e.target.closest('[data-act]');
  if (!b) {
    const chk = e.target.closest('.gchk');
    if (chk) { const g = chk.closest('.ogroup'); const s = $$(`.ogroup[data-cid="${g.dataset.cid}"] .gchk`).filter(c => c.checked).reduce((t, c) => t + Number(c.dataset.rem), 0); g.querySelector('.gAmt').value = round2(s).toFixed(2); }
    return;
  }
  const act = b.dataset.act;
  if (act === 'gopen') { b.closest('.ogroup').querySelector('.gbody').classList.toggle('hidden'); return; }
  if (act === 'gpay') return groupPay(b);
  if (act === 'past' || act === 'todo') { past = act === 'past'; openId = 0; window.scrollTo(0, 0); return renderList(); }
  const card = b.closest('.ocard'); if (!card) return;
  const id = Number(card.dataset.id);
  const o = orders.find(x => x.id === id);
  const who = o && o.name ? o.name : '주문 ' + id; // showUndo가 esc()로 감쌉니다.
  if (act === 'open') { const d = card.querySelector('.odetail'); d.classList.toggle('hidden'); openId = d.classList.contains('hidden') ? 0 : id; return; }
  if (act === 'edit') return showOrderForm(id);
  if (act === 'cust') return showCustomerForm(o.customer_id);
  if (act === 'partial') { const p = card.querySelector('.opartial'); p.classList.toggle('hidden'); if (!p.classList.contains('hidden')) p.querySelector('.pAmt').focus(); return; }
  b.disabled = true;
  try {
    if (act === 'deliv') {
      await rpc('set_delivered', { p_po: id, p_on: b.dataset.on === '1' });
      if (b.dataset.on === '1') showUndo(`${who}: 배달 완료로 표시했습니다.`, () => rpc('set_delivered', { p_po: id, p_on: false }));
    } else if (act === 'pay' || act === 'paypart') {
      const method = b.dataset.method;
      let amt = Number(b.dataset.amt), note = '';
      if (act === 'paypart') {
        amt = round2(card.querySelector('.pAmt').value); note = card.querySelector('.pNote').value;
        if (!(amt > 0)) throw new Error('받은 금액을 입력하세요.');
        const rem = Number(o && o.remaining) || 0;
        if (amt - rem > 0.004 && !confirm(rem > 0 ? `받을 돈은 ${fC(rem)}인데 ${fC(amt)}를 입력하셨습니다. ${fC(round2(amt - rem))}를 더 받은 것으로 기록할까요?` : `이 주문은 이미 다 받았습니다. 그래도 ${fC(amt)}를 기록할까요?`)) { b.disabled = false; return; }
      }
      const r = await rpc('add_payment', { p_po: id, p_amount: amt, p_date: localDate(), p_note: payNote(method, note) });
      showUndo(`${who}: ${method} ${fC(amt)}을 기록했습니다.${Number(r.remaining) > 0 ? ` (남은 돈 ${fC(r.remaining)})` : ''}`, () => rpc('delete_payment', { p_po: id, p_log: r.log_id }));
    } else if (act === 'delpay') {
      if (!confirm('이 입금 기록을 지울까요?')) { b.disabled = false; return; }
      await rpc('delete_payment', { p_po: id, p_log: Number(b.dataset.log) });
    }
    await renderList();
  } catch (err) { b.disabled = false; alert(err.message); }
}

async function groupPay(b) {
  const g = b.closest('.ogroup');
  const ids = [...g.querySelectorAll('.gchk')].filter(c => c.checked).map(c => Number(c.value));
  if (!ids.length) return alert('입금할 주문을 고르세요.');
  const amt = round2(g.querySelector('.gAmt').value);
  if (!(amt > 0)) return alert('받은 금액을 입력하세요.');
  const owed = round2([...g.querySelectorAll('.gchk')].filter(c => c.checked).reduce((t, c) => t + Number(c.dataset.rem), 0));
  if (amt - owed > 0.004 && !confirm(`고른 주문의 남은 돈은 ${fC(owed)}인데 ${fC(amt)}를 입력하셨습니다. 남는 ${fC(round2(amt - owed))}는 가장 최근 주문에 더 받은 것으로 기록할까요?`)) return;
  b.disabled = true;
  try {
    const method = b.dataset.method;
    const r = await rpc('pay_orders', { p_po_ids: ids, p_amount: amt, p_date: localDate(), p_note: payNote(method, '') });
    const pays = (r && r.payments) || [];
    showUndo(`${method} ${fC(amt)}을 주문 ${new Set(pays.map(p => p.po_id)).size}건에 나눠 기록했습니다.`, async () => {
      for (const p of pays) await rpc('delete_payment', { p_po: p.po_id, p_log: p.log_id });
    });
    await renderList();
  } catch (err) { b.disabled = false; alert(err.message); }
}

// ---------- 방금 한 일 되돌리기 ([취소] 띠) ----------
// 기록은 누르는 순간 저장됩니다. 잘못 눌렀으면 10초 안에 [취소]를 누르세요.
// (사라진 뒤에도 주문 카드의 '입금 기록'에서 지울 수 있습니다)
let undoTimer = null;
function hideUndo() { clearTimeout(undoTimer); const u = $('#undoBar'); if (u) u.remove(); }
function showUndo(text, fn) {
  hideUndo();
  const bar = document.createElement('div'); bar.id = 'undoBar';
  bar.innerHTML = `<span>${esc(text)}</span><button id="undoBtn">취소</button>`;
  document.body.appendChild(bar);
  $('#undoBtn').onclick = async () => {
    $('#undoBtn').disabled = true;
    try { await fn(); hideUndo(); await renderList(); } catch (err) { hideUndo(); alert('취소하지 못했습니다: ' + err.message); }
  };
  undoTimer = setTimeout(hideUndo, 10000);
}

// ---------- 새 주문 ----------
let form = null; // { order(수정할 때), catalog, hstRate, disc, customer, lines:[{catId, qty, price, name}] }
// 거래처 노트 알림 (알레르기 등). [확인했습니다]를 눌러야 닫힙니다.
function closeNote() { const n = $('#noteAlert'); if (n) n.remove(); }
function showNote(name, note) {
  closeNote(); if (!String(note || '').trim()) return;
  const d = document.createElement('div'); d.id = 'noteAlert';
  d.innerHTML = `<div role="alertdialog" aria-label="거래처 노트"><div class="muted">${esc(name)} 님 노트</div><div class="nt">${esc(note)}</div><button class="big" id="noteOk">확인했습니다</button></div>`;
  document.body.appendChild(d); $('#noteOk').onclick = closeNote; $('#noteOk').focus();
}
// 새 주문과 주문 수정이 같은 화면을 씁니다. editId가 있으면 그 주문을 고칩니다.
async function showOrderForm(editId) {
  hideUndo(); $('#stats').classList.add('hidden'); window.scrollTo(0, 0);
  ctx.app.innerHTML = '<div class="center muted" style="padding:30px">불러오는 중...</div>';
  let f, o = null; const at = view;
  try {
    f = await read('order_form', { p_search: '' });
    if (editId) { o = (await read('delivery_orders', { p_filter: 'all', p_search: '#' + editId, p_today: localDate(), p_limit: 1 }))[0]; if (!o) throw new Error('주문을 찾지 못했습니다. (다른 곳에서 지웠을 수 있습니다)'); }
  } catch (err) { ctx.app.innerHTML = `<div class="msg err">${esc(err.message)}</div>`; return; }
  if (view !== at) return; // 불러오는 사이에 다른 탭으로 옮긴 경우
  form = { order: o, catalog: f.catalog || [], hstRate: Number(o ? o.hst_rate : f.hst_rate) || 0, disc: o ? { discount: o.discount, type: o.discount_type } : null, customer: null,
    lines: o ? o.items.map(i => ({ catId: i.catId || '', qty: Number(i.qty), price: Number(i.price), name: i.name })) : [{ catId: '', qty: 1 }] };
  if (o) $('#title').textContent = '주문 수정';
  ctx.app.innerHTML = `
    <div class="card">
      ${o ? `<div class="muted">주문 ${o.id}</div>${o.invoice_date ? `<div class="msg warn">${esc(o.invoice_date)}에 인보이스를 발행한 주문입니다. 금액이나 품목을 고치면 컴퓨터 앱에서 인보이스를 다시 출력해 보내 주세요.</div>` : ''}` : ''}
      <label style="margin-top:0">거래처 *</label>
      <div id="nfCustSel"></div>
      <input id="nfCust" type="search" placeholder="이름, 전화로 검색" autocomplete="off">
      <div id="nfCustList"></div>
      <button class="light mini" id="nfNewCust" style="margin-top:6px">처음 주문하는 거래처 등록</button>
      <div id="nfCustForm" class="hidden" style="margin-top:8px;padding:10px;border:1px solid var(--border);border-radius:8px">
        <label style="margin-top:0">이름 *</label><input id="ncName">
        <label>전화</label><input id="ncPhone" type="tel">
        <label>주소</label><input id="ncAddr">
        <label>노트 (다음 주문 때 알림으로 뜹니다)</label><textarea id="ncNote" placeholder="예: 땅콩 알레르기, 맵지 않게"></textarea>
        <div class="actions"><button class="gray" id="ncCancel">취소</button><button id="ncSave">거래처 등록</button></div>
      </div>
      <div class="row"><div><label>주문일</label><input type="date" id="nfDate" value="${esc(o ? o.order_date : localDate())}"></div>
        <div><label>배달 예정일</label><input type="date" id="nfDeliv" value="${esc(o ? o.delivery_date || '' : localDate())}"></div></div>
      <label>품목 *</label>
      <div id="nfLines"></div>
      <button class="light mini" id="nfAddLine">품목 추가</button>
      <div class="row"><div><label>결제 방법</label><select id="nfPay"><option value="CASH">현금</option><option value="E-transfer">이체 (E-transfer)</option><option value="Cheque">체크 (Cheque)</option></select></div></div>
      <label>주문 메모</label><input id="nfNote" placeholder="예: 문 앞에 두기" value="${esc(o ? o.note || '' : '')}">
      <div id="nfTotal" class="msg info"></div>
      <div id="nfMsg"></div>
      <div class="actions"><button class="gray" id="nfCancel">취소</button><button id="nfSave">${o ? '수정 저장' : '주문 저장'}</button></div>
      ${o ? '<button class="light wide red-t" id="nfDel">이 주문 지우기</button>' : ''}
    </div>`;
  if (o) { $('#nfPay').value = ['E-transfer', 'Cheque'].includes(o.method) ? o.method : 'CASH'; $('#nfDel').onclick = deleteOrder; }
  $('#nfCancel').onclick = () => ctx.goTab('orders');
  $('#nfCust').oninput = e => { clearTimeout(searchTimer); searchTimer = setTimeout(() => findCustomers(e.target.value), 250); };
  $('#nfCustList').onclick = e => { const b = e.target.closest('[data-cust]'); if (b) pickCustomer(JSON.parse(b.dataset.cust)); };
  $('#nfNewCust').onclick = () => { $('#nfCustForm').classList.remove('hidden'); $('#ncName').value = $('#nfCust').value; $('#ncName').focus(); };
  $('#ncCancel').onclick = () => $('#nfCustForm').classList.add('hidden');
  $('#ncSave').onclick = saveCustomer;
  $('#nfAddLine').onclick = () => { form.lines.push({ catId: '', qty: 1 }); renderLines(); };
  $('#nfLines').onchange = $('#nfLines').oninput = e => {
    const row = e.target.closest('[data-line]'); if (!row) return;
    const k = Number(row.dataset.line);
    if (e.target.classList.contains('lnCat')) { form.lines[k] = { catId: e.target.value, qty: form.lines[k].qty }; if (form.order) return renderLines(); }
    if (e.target.classList.contains('lnQty')) form.lines[k].qty = e.target.value;
    if (e.target.classList.contains('lnPrice')) form.lines[k].price = e.target.value;
    renderTotal();
  };
  $('#nfLines').onclick = e => { const b = e.target.closest('[data-rmline]'); if (!b) return; form.lines.splice(Number(b.dataset.rmline), 1); if (!form.lines.length) form.lines.push({ catId: '', qty: 1 }); renderLines(); };
  $('#nfSave').onclick = saveOrder;
  renderLines();
  if (o) pickCustomer({ id: o.customer_id, name: o.name, phone: o.phone, address: o.address, note: o.cust_note }, true); else findCustomers('');
}

async function findCustomers(q) {
  const box = $('#nfCustList'); if (!box) return;
  try {
    const f = await read('order_form', { p_search: q || '' });
    const cs = (f.customers || []).slice(0, q ? 20 : 6);
    box.innerHTML = cs.length ? cs.map(c => `<button class="light custpick" data-cust="${esc(JSON.stringify(c))}">${esc(c.name)} <span class="muted">${esc([c.phone, c.address].filter(Boolean).join(' · '))}</span></button>`).join('')
      : `<div class="muted" style="padding:6px 2px">찾는 거래처가 없습니다. 아래에서 새로 등록하세요.</div>`;
  } catch (err) { box.innerHTML = `<div class="msg err">${esc(err.message)}</div>`; }
}
// quiet: 이미 고른 거래처를 다시 보여 줄 때는 노트를 알림으로 띄우지 않습니다.
function pickCustomer(c, quiet) {
  form.customer = c;
  $('#nfCustSel').innerHTML = `<div class="msg ok"><b>${esc(c.name)}</b><br><span class="muted">${esc([c.phone, c.address].filter(Boolean).join(' · '))}</span></div>${c.note ? `<div class="note-box">${esc(c.note)}</div>` : ''}`;
  if (!quiet) showNote(c.name, c.note);
  $('#nfCust').value = ''; $('#nfCustList').innerHTML = ''; $('#nfCustForm').classList.add('hidden');
  renderTotal();
}
async function saveCustomer() {
  const b = $('#ncSave'); b.disabled = true;
  try {
    const d = { p_name: $('#ncName').value, p_phone: $('#ncPhone').value, p_address: $('#ncAddr').value, p_note: $('#ncNote').value };
    let r = await rpc('add_customer', { ...d, p_confirm: false });
    if (r.need_confirm) {
      const same = r.same.map(x => [x.name, x.phone, x.address].filter(Boolean).join(', ')).join('\n');
      if (!confirm(`같은 이름의 거래처가 이미 있습니다.\n\n${same}\n\n다른 분이면 이름 뒤에 A, B, C를 붙여 구분합니다. 새로 등록할까요?`)) { b.disabled = false; return; }
      r = await rpc('add_customer', { ...d, p_confirm: true });
    }
    form.customer = { id: r.id, name: r.name, phone: d.p_phone, address: d.p_address };
    pickCustomer({ ...form.customer, note: '' }); // 방금 직접 적은 노트는 알림으로 다시 띄우지 않습니다.
  } catch (err) { alert(err.message); }
  b.disabled = false;
}
function renderLines() {
  const opts = sel => '<option value="">제품 선택</option>' + form.catalog.map(c => `<option value="${c.id}"${String(c.id) === String(sel) ? ' selected' : ''}>${esc(c.name)} (${fC(c.price)})</option>`).join('');
  const gone = l => !l.catId && l.name ? `<option value="" selected>${esc(l.name)} (목록에서 지운 제품)</option>` : '';
  $('#nfLines').innerHTML = form.lines.map((l, k) => `<div class="nline" data-line="${k}">
      <select class="lnCat">${gone(l)}${opts(l.catId)}</select>
      <input class="lnQty" type="number" inputmode="decimal" step="any" min="0" value="${esc(l.qty)}" aria-label="수량">
      <button class="light mini" data-rmline="${k}" aria-label="품목 빼기">×</button>
      ${form.order && (l.catId || l.name) ? `<label class="lnp">단가 ($) <input class="lnPrice" type="number" inputmode="decimal" step="0.01" min="0" value="${esc(l.price != null ? l.price : (form.catalog.find(c => String(c.id) === String(l.catId)) || {}).price)}"></label>` : ''}</div>`).join('')
    + (form.catalog.length ? '' : '<div class="msg warn">등록한 제품이 없습니다. 컴퓨터 앱의 [제품과 재고]에서 먼저 제품을 넣어 주세요.</div>');
  renderTotal();
}
function renderTotal() {
  const el = $('#nfTotal'); if (!el) return;
  const p = orderPreview(form.lines, form.catalog, form.hstRate, form.disc);
  el.innerHTML = p.count ? `소계 ${fC(p.subtotal)}${p.discount > 0 ? ` − 할인 ${fC(p.discount)}` : ''}${p.hst > 0 ? ` + HST ${fC(p.hst)}` : ''} = <b>합계 ${fC(p.total)}</b>`
    : '제품과 수량을 고르면 합계가 보입니다.';
}
async function saveOrder() {
  const msg = $('#nfMsg'); msg.innerHTML = '';
  if (!form.customer) { msg.innerHTML = '<div class="msg err">거래처를 고르세요.</div>'; return; }
  const items = form.lines.filter(l => (l.catId || l.name) && Number(l.qty) > 0).map(l => ({ catId: l.catId ? Number(l.catId) : null, name: l.name || '', qty: Number(l.qty), price: l.price ?? null }));
  if (!items.length) { msg.innerHTML = '<div class="msg err">품목을 하나 이상 넣으세요.</div>'; return; }
  const b = $('#nfSave'); b.disabled = true;
  try {
    if (form.order) {
      const r = await rpc('update_po', { p_id: form.order.id, p_version: form.order.version, p_customer: form.customer.id, p_order_date: $('#nfDate').value,
        p_delivery_date: $('#nfDeliv').value, p_items: items, p_payment_method: $('#nfPay').value, p_note: $('#nfNote').value });
      if (r.conflict) throw new Error(CONFLICT);
      openId = form.order.id; ctx.goTab('orders');
      const over = round2(Number(r.paid) - Number(r.total));
      if (over > 0) alert(`저장했습니다. 이미 받은 돈이 새 합계보다 ${fC(over)} 많습니다. 돌려줄 돈이 있는지 확인하세요.`);
      return;
    }
    const r = await rpc('create_po', { p_customer: form.customer.id, p_order_date: $('#nfDate').value, p_delivery_date: $('#nfDeliv').value,
      p_items: items, p_payment_method: $('#nfPay').value, p_note: $('#nfNote').value });
    openId = Number(r.id); ctx.goTab('orders');
    showUndo(`${form.customer.name} 주문 ${fC(r.total)}을 저장했습니다.`, async () => {
      ctx.markWrite();
      const { error } = await ctx.sb.from('purchase_orders').delete().eq('id', r.id);
      if (error) throw new Error(friendly(error.message));
    });
  } catch (err) { b.disabled = false; msg.innerHTML = `<div class="msg err">${esc(err.message)}</div>`; }
}

const CONFLICT = '다른 사람이 먼저 바꿨거나 입금을 기록했습니다. [취소]를 누르고 다시 열어서 고쳐 주세요.';
async function deleteOrder() {
  if (!confirm(`주문 ${form.order.id} (${form.customer ? form.customer.name : ''})을 지울까요?\n품목과 입금 기록도 함께 지워집니다. 컴퓨터 앱의 변경 기록에서 되돌릴 수 있습니다.`)) return;
  const b = $('#nfDel'); b.disabled = true;
  try {
    ctx.markWrite();
    const { error } = await ctx.sb.from('purchase_orders').delete().eq('id', form.order.id);
    if (error) throw new Error(friendly(error.message));
    openId = 0; ctx.goTab('orders');
  } catch (err) { b.disabled = false; alert(err.message); }
}

// ---------- 거래처 수정 (이름, 전화, 주소, 노트) ----------
async function showCustomerForm(id) {
  hideUndo(); $('#stats').classList.add('hidden'); window.scrollTo(0, 0);
  const at = view;
  const { data: c, error } = await ctx.sb.from('customers').select('id,name,base_name,phone,address,note,row_version').eq('id', id).maybeSingle();
  if (view !== at) return;
  if (error || !c) return alert(error ? friendly(error.message) : '거래처를 찾지 못했습니다. (다른 곳에서 지웠을 수 있습니다)');
  $('#title').textContent = '거래처 수정';
  ctx.app.innerHTML = `<div class="card">
      ${c.base_name && c.base_name !== c.name ? `<div class="msg info">같은 이름이 있어서 화면에는 <b>${esc(c.name)}</b>(으)로 보입니다.</div>` : ''}
      <label>이름 *</label><input id="ceName" value="${esc(c.base_name || c.name)}">
      <label>전화</label><input id="cePhone" type="tel" value="${esc(c.phone || '')}">
      <label>주소</label><input id="ceAddr" value="${esc(c.address || '')}">
      <label>노트 (주문을 넣을 때 알림으로 뜹니다)</label><textarea id="ceNote" placeholder="예: 땅콩 알레르기, 맵지 않게">${esc(c.note || '')}</textarea>
      <div class="actions"><button class="gray" id="ceCancel">취소</button><button id="ceSave">저장</button></div></div>`;
  $('#ceCancel').onclick = () => ctx.goTab('orders');
  $('#ceSave').onclick = async () => {
    const b = $('#ceSave'); b.disabled = true;
    try {
      const r = await rpc('update_customer', { p_id: c.id, p_name: $('#ceName').value, p_phone: $('#cePhone').value, p_address: $('#ceAddr').value, p_note: $('#ceNote').value, p_version: c.row_version });
      if (r.conflict) throw new Error(CONFLICT);
      ctx.goTab('orders');
    } catch (err) { b.disabled = false; alert(err.message); }
  };
}
