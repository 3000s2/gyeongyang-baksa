// 나만의 경영박사: 휴대폰 앱의 배달, 새 주문, 미수금, 재고 탭
// 미배달 주문을 예정일 순서로 보고, 배달 완료와 입금을 기록하고, 주문과 거래처를 입력하거나 고칩니다.
// 금액 계산과 입금 상태 계산은 DB 함수(create_po, add_payment, pay_orders 등)가 하므로 컴퓨터 앱과 결과가 같습니다.
// 보안: 인라인 이벤트(onclick="...")를 쓰지 않고, data-act 속성으로 버튼을 구분합니다. (CSP)
import { esc, localDate, round2, orderPreview, qtyText, dueLabel, stockRows, pageOf, pagerHtml, UNITS, unitPrice, unitSort, packText, ORDER_SOURCES } from './core.js';

const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];
const fC = n => { const v = round2(n); return (v < 0 ? '−$' : '$') + Math.abs(v).toFixed(2); };
const METHODS = ['현금', '이체', '체크'];
const payBtns = (act, suffix, amt) => `<div class="obtns pay">${METHODS.map((m, i) => `<button${i ? ' class="navy"' : ''} data-act="${act}" data-method="${m}"${amt ? ` data-amt="${amt}"` : ''}>${m} ${suffix}</button>`).join('')}</div>`;
let ctx = null;         // { sb, app, markWrite, recentWrite, goTab }
let view = 'orders', past = false, search = '', orders = [], groups = [], stock = [];
const PAGE = 20; let page = 1;
let openId = 0; // 펼쳐 둔 주문. past: 전체 주문 조회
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
  if (/does not exist|Could not find the function/i.test(m)) return 'Supabase에서 최신 setup.sql을 한 번 더 실행해 주세요. (관리자에게 문의하세요)';
  return m;
}
const payNote = (method, note) => [method, String(note || '').trim()].filter(Boolean).join(' · ');

// ---------- 시작 / 끝 ----------
export function showOrders(c, tab) {
  ctx = c; if (view !== tab) search = ''; if (view !== tab) page = 1; view = tab; orders = []; past = false; hideUndo(); closeNote();
  if (tab === 'new') return showOrderForm();
  ctx.app.innerHTML = `
    <input id="oSearch" type="search" placeholder="${view === 'stock' ? '제품 이름으로 검색' : view === 'unpaid' ? '이름, 전화로 검색' : '전체 주문 검색 (이름, 전화, 주소, 번호)'}" value="${esc(search)}" autocomplete="off">
    <div id="oList" style="margin-top:10px"><div class="center muted">불러오는 중...</div></div>`;
  $('#oSearch').oninput = e => { hideUndo(); search = e.target.value; page = 1; clearTimeout(searchTimer); searchTimer = setTimeout(renderList, 300); };
  $('#oList').onclick = onListClick;
  renderList();
  startRealtime();
}
// 위쪽 숫자: 미배달, 미수금, 당일 입금액
async function renderStats() {
  try {
    const t = await read('delivery_summary', { p_today: localDate() }), el = $('#stats');
    if (!el || view !== 'orders' || !$('#oList')) return;
    el.innerHTML = `<div><span>미배달</span><b>${Number(t.left)}건</b></div><div><span>미수금</span><b class="due">${fC(t.due)}</b></div><div><span>당일 입금액</span><b>${fC(t.received)}</b></div>`;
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
      if ($$('#oList [data-dirty]').some(x => x.offsetParent !== null)) return; // 적다 만 입금액, 재고 수량이 지워지지 않게 합니다.
      if (a && a.closest && a.closest('#oList') && /^(INPUT|SELECT)$/.test(a.tagName)) return; // 입력 중이면 기다립니다.
      renderList();
    }, 1000);
  };
  channel = ctx.sb.channel('gb-orders')
    .on('postgres_changes', { event: '*', schema: 'public', table: 'purchase_orders' }, on)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'payment_log' }, on)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'stock_moves' }, on)
    .subscribe();
}

// ---------- 목록 ----------
async function renderList() {
  const box = $('#oList'); if (!box) return;
  try {
    if (view === 'stock') {
      stock = await loadStock();
      if ($('#oList') !== box) return;
      const q = search.trim().toLowerCase(), list = stock.filter(s => !q || s.name.toLowerCase().includes(q));
      const P = pageOf(list, page, PAGE); page = P.cur;
      box.innerHTML = list.length ? P.rows.map(renderStock).join('') + pagerHtml(list.length, page, PAGE) : `<div class="card center muted">${stock.length ? '검색 결과가 없습니다.' : '등록한 제품이 없습니다. 컴퓨터 앱의 [생산재고]에서 먼저 등록하세요.'}</div>`;
    } else if (view === 'unpaid') {
      groups = await read('unpaid_by_customer', { p_search: search }) || [];
      if ($('#oList') !== box) return;
      box.innerHTML = groups.length ? renderGroups() + pagerHtml(groups.length, page, PAGE) : '<div class="card center muted">미수금이 없습니다.</div>';
    } else {
      // 평소에는 미배달 주문 전부, 검색하거나 [전체 주문 조회]를 누르면 모든 주문에서 찾습니다.
      const all = past || !!search.trim();
      const data = await read('delivery_orders', { p_filter: all ? 'all' : 'todo', p_search: search, p_today: localDate(), p_limit: PAGE, p_offset: (page - 1) * PAGE }) || [];
      if ($('#oList') !== box) return;
      if (!data.length && page > 1) { page--; return renderList(); } // 마지막 페이지의 주문이 모두 없어진 경우
      orders = data;
      const pager = pagerHtml(orders.length ? Number(orders[0].count) : 0, page, PAGE);
      if (all) box.innerHTML = `${past && !search.trim() ? '<div class="dday"><span>전체 주문 (과거 포함)</span><button class="light mini" data-act="todo">미배달 주문 보기</button></div>' : ''}`
        + (orders.length ? orders.map(renderCard).join('') + pager : '<div class="card center muted">주문이 없습니다.</div>');
      else box.innerHTML = renderDays() + pager + '<button class="light wide" data-act="past">전체 주문 조회</button>';
      renderStats();
    }
  } catch (err) { box.innerHTML = `<div class="msg err">${esc(err.message)}</div>`; }
}

// ---------- 재고 (생산 수량 입력) ----------
async function rows(q) { const { data, error } = await q; if (error) throw new Error(friendly(error.message)); return data || []; }
async function loadStock() {
  const sb = ctx.sb;
  // Supabase는 한 번에 1000줄까지만 돌려주므로, 재고 기록은 끝까지 나눠서 읽습니다.
  const moves = async () => { const all = []; for (let a = 0; ; a += 1000) { const r = await rows(sb.from('stock_moves').select('catalog_id,qty,unit,unit_qty').order('id').range(a, a + 999)); all.push(...r); if (r.length < 1000) return all; } };
  const [catalog, mv, open] = await Promise.all([rows(sb.from('catalog').select('id,name,unit,price')), moves(),
    rows(sb.from('purchase_orders').select('payment_status,order_status,po_items(catalog_id,qty,unit)').or('delivered.is.null,delivered.eq.0'))]);
  return stockRows(catalog, mv, open);
}
// 입력할 단위 목록. 단위로 파는 제품은 모든 판매 단위, 아니면 수량 한 칸
const stockUnits = s => s.byUnit ? [...new Set([...UNITS, ...Object.keys(s.haveU), ...Object.keys(s.needU)])].filter(u => u || s.haveU['']).sort(unitSort) : [''];
const cnt = (s, m, u) => u ? qtyText(m[u] || 0) + '개' : qtyText(m[u] || 0, s.unit);
function renderStock(s) {
  const cell = (label, n, cls) => `<div><span>${label}</span><b class="${cls || ''}">${esc(n)}</b></div>`;
  const used = stockUnits(s).filter(u => s.haveU[u] || s.needU[u]);
  // 무게로 파는 제품은 무게마다 한 줄씩 표시합니다. (합계는 표시하지 않음)
  const table = !used.length ? '<div class="muted" style="margin:6px 0 10px">현재고와 미배달 주문이 없습니다.</div>'
    : `<table class="wt"><tr><th>무게</th><th>현재고</th><th>미배달</th><th>부족</th></tr>${used.map(u => `<tr><td><b>${esc(u || '무게 미지정')}</b></td><td>${esc(cnt(s, s.haveU, u))}</td><td>${s.needU[u] ? esc(cnt(s, s.needU, u)) : '-'}</td><td>${s.short[u] ? `<b class="red-t">${esc(cnt(s, s.short, u))}</b>` : '-'}</td></tr>`).join('')}</table>`;
  return `<div class="card scard" data-sid="${s.id}">
    <div class="ohead"><b>${esc(s.name)}</b></div>
    ${s.byUnit ? table : `<div class="snum">${cell('현재고', qtyText(s.have, s.unit))}${cell('미배달 주문', qtyText(s.need, s.unit))}${cell('부족', s.make > 0 ? qtyText(s.make, s.unit) : '없음', s.make > 0 ? 'red-t' : 'green-t')}</div>`}
    <div class="obtns"><button data-act="sopen" data-kind="make">생산 입고</button><button class="light" data-act="sopen" data-kind="set">재고 실사 조정</button></div>
    <div class="sform hidden"><b class="slabel"></b>
      <div class="sunits">${stockUnits(s).map(u => `<div class="wcard${s.short[u] ? ' need' : ''}"><b>${s.byUnit ? esc(u || '무게 미지정 (kg)') : `수량${s.unit ? ` (${esc(s.unit)})` : ''}`}</b><div class="muted">현재고 ${esc(cnt(s, s.haveU, u))} · 미배달 ${esc(cnt(s, s.needU, u))}</div>
        <div class="stp"><button class="light" data-act="step" data-d="-1" aria-label="줄이기">−</button><input class="sQty" data-u="${esc(u)}" type="number" inputmode="${u ? 'numeric' : 'decimal'}" step="${u ? 1 : 'any'}" min="0" placeholder="0" aria-label="${esc(u)} 개수"><button class="light" data-act="step" data-d="1" aria-label="늘리기">+</button></div></div>`).join('')}</div>
      <button class="wide" data-act="ssave">저장</button></div>
  </div>`;
}
async function onStockClick(b) {
  const card = b.closest('.scard'), s = stock.find(x => x.id === Number(card.dataset.sid)), f = card.querySelector('.sform'), inps = [...card.querySelectorAll('.sQty')];
  if (b.dataset.act === 'step') { const i = b.parentNode.querySelector('input'); i.value = Math.max((parseFloat(i.value) || 0) + Number(b.dataset.d), 0); return; }
  if (b.dataset.act === 'sopen') {
    const k = b.dataset.kind;
    if (f.dataset.kind === k && !f.classList.contains('hidden')) { f.classList.add('hidden'); return; }
    f.dataset.kind = k; f.classList.remove('hidden');
    card.querySelector('.slabel').textContent = k === 'set' ? (s.byUnit ? '세어 본 개수를 무게별로 입력하세요' : '실사 수량') : (s.byUnit ? '생산한 개수를 무게별로 입력하세요' : '생산 수량');
    for (const i of inps) i.value = k === 'set' ? (s.haveU[i.dataset.u] || 0) : (s.short[i.dataset.u] || '');
    if (inps.length === 1) { inps[0].focus(); inps[0].select(); }
    return;
  }
  const k = f.dataset.kind;
  if (inps.some(i => i.value !== '' && !(parseFloat(i.value) >= 0))) return alert('개수는 0 이상이어야 합니다.');
  const frac = inps.find(i => i.dataset.u && (parseFloat(i.value) || 0) !== (s.haveU[i.dataset.u] || 0) && (parseFloat(i.value) || 0) % 1 !== 0);
  if (frac) return alert(`${frac.dataset.u}: 개수는 1, 2처럼 정수로 입력하세요.`);
  const list = inps.map(i => ({ unit: i.dataset.u, qty: parseFloat(i.value) || 0, empty: i.value === '' })).filter(x => k === 'set' ? !x.empty && x.qty !== (s.haveU[x.unit] || 0) : x.qty > 0).map(({ unit, qty }) => ({ unit, qty }));
  if (!list.length) return alert(k === 'set' ? '변경된 수량이 없습니다.' : '수량을 입력하세요.');
  b.disabled = true;
  try {
    const r = await rpc('add_stock_units', { p_catalog: s.id, p_kind: k, p_rows: list, p_note: '' });
    await renderList();
    if ((r.move_ids || []).length) showUndo(`${s.name}: ${k === 'set' ? '재고 조정' : '생산 입고'} ${packText(Object.fromEntries(list.map(x => [x.unit, x.qty])), s.unit) || '0개'}`, () => rpc('delete_stock_moves', { p_ids: r.move_ids }));
  } catch (err) { b.disabled = false; alert(err.message); }
}

const mapUrl = a => 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(a);
const telUrl = p => 'tel:' + String(p || '').replace(/[^0-9+]/g, '');

// 미배달 주문을 예정일별로 묶습니다. 늦은 배달이 맨 위, 날짜 미정과 오늘 배달 완료가 아래입니다.
function renderDays() {
  const t = localDate(), done = orders.filter(o => o.delivered);
  const days = [];
  for (const o of orders) {
    if (done.includes(o)) continue;
    const d = dueLabel(o.delivery_date, t), key = d.key === 'late' ? o.delivery_date : d.key;
    let g = days.find(x => x.key === key); if (!g) days.push(g = { key, late: d.key === 'late', text: d.text, list: [] });
    g.list.push(o);
  }
  const head = (text, n, cls) => `<div class="dday${cls || ''}"><span>${esc(text)}</span><span>${n}건</span></div>`;
  return (days.length ? days.map(g => head(g.text, g.list.length, g.late ? ' late' : '') + g.list.map(renderCard).join('')).join('')
    : '<div class="card center muted">미배달 주문이 없습니다.</div>')
    + (done.length ? head('오늘 배달 완료', done.length) + done.map(renderCard).join('') : '');
}

const noOf = o => o.no ?? o.id; // 화면에 표시하는 주문 번호
function renderCard(o) {
  const rem = Number(o.remaining) || 0, open = o.id === openId, back = Number(o.refunded) || 0, full = back > 0 && back >= Number(o.total) - 0.004;
  return `<div class="card ocard${o.delivered ? ' done' : ''}" data-id="${o.id}">
    <div class="ohead" data-act="open"><div><b>${esc(o.name || '(거래처 없음)')}</b>
      <div class="muted">${o.delivered ? '<span class="green-t">배달 완료</span> · ' : ''}${past || search.trim() ? `${esc(o.delivery_date || o.order_date)} · ` : ''}${full ? '<s>' : ''}${(o.items || []).map(i => `${esc(i.name)} × ${esc(qtyText(i.qty))}`).join(', ') || '품목 없음'}${full ? '</s>' : ''}${back > 0 ? ` · <span class="red-t">${full ? '환불' : '일부 환불'}</span>` : ''}</div></div>
      <span class="amt ${rem > 0 ? 'red-t' : 'muted'}">${rem > 0 ? fC(rem) : full ? '환불' : '완납'}</span></div>
    ${o.cust_note ? `<div class="note-box">${esc(o.cust_note)}</div>` : ''}
    <div class="odetail${open ? '' : ' hidden'}">
      ${o.address ? `<div class="oline">${o.temp_address ? '<b class="red-t">임시 배송 주소</b> ' : ''}${esc(o.address)}</div>` : ''}
      ${o.note ? `<div class="oline">주문 메모: ${esc(o.note)}</div>` : ''}
      <div class="muted">주문 ${noOf(o)} · 배달 예정일 ${esc(o.delivery_date || '미정')} ${esc(o.delivery_time || '')}${o.order_source ? ` · ${esc(o.order_source)}` : ''}${Number(o.delivery_fee) > 0 ? ` · 배달비 ${fC(o.delivery_fee)}` : ''}</div>
      <div class="obtns">${o.address ? `<a class="btn light" href="${esc(mapUrl(o.address))}" target="_blank" rel="noopener">길 찾기</a>` : ''}${o.phone ? `<a class="btn light" href="${esc(telUrl(o.phone))}">전화</a>` : ''}
        <button class="${o.delivered ? 'light' : 'navy'}" data-act="deliv" data-on="${o.delivered ? 0 : 1}">${o.delivered ? '배달 완료 취소' : '배달 완료'}</button></div>
      <div class="oamt"><span>잔액${Number(o.paid) > 0 ? ` <span class="muted">(합계 ${fC(o.total)} 중 ${fC(o.paid)} 입금)</span>` : ''}</span><b class="${rem > 0 ? 'red-t' : 'green-t'}">${fC(rem)}</b></div>
      ${Number(o.refunded) > 0 ? `<div class="muted">이 주문에서 ${fC(o.refunded)} 환불됨</div>` : ''}
      ${rem > 0 ? payBtns('pay', '수금', rem) + '<button class="light wide" data-act="partial">부분 입금</button>' : ''}
      <div class="opartial hidden">
        <label>입금액 ($)</label><input type="number" inputmode="decimal" step="0.01" min="0" class="pAmt" value="${rem > 0 ? rem.toFixed(2) : ''}">
        <label>메모 (선택)</label><input class="pNote" placeholder="예: 잔액은 다음 주 입금 예정">
        ${payBtns('paypart', '기록')}
      </div>
      ${(o.payments || []).length ? `<details class="opays"><summary class="muted">입금 기록 ${o.payments.length}건</summary>
        ${o.payments.map(p => `<div class="opay">${esc(p.date)} · <b>${fC(p.amount)}</b> ${p.note ? `· ${esc(p.note)}` : ''} ${p.refund ? '' : `<button class="light mini" data-act="delpay" data-log="${p.id}">삭제</button>`}</div>`).join('')}</details>` : ''}
      <div class="obtns"><button class="light" data-act="edit">주문 수정</button>${o.customer_id ? '<button class="light" data-act="cust">거래처 정보 수정</button>' : ''}</div>
      <button class="light wide" data-act="refund">환불 · 반품</button>
    </div>
  </div>`;
}

function renderGroups() {
  const total = round2(groups.reduce((s, g) => s + Number(g.owed), 0));
  const P = pageOf(groups, page, PAGE); page = P.cur;
  return `<div class="card"><div class="ohead"><span>미수금 합계 <span class="muted">${groups.length}곳</span></span><b class="red-t" style="font-size:24px">${fC(total)}</b></div></div>
    ${P.rows.map(g => `<div class="card ogroup" data-cid="${g.customer_id}">
      <div class="ohead" data-act="gopen"><div><b>${esc(g.name)}</b>
        <div class="muted">주문 ${g.count}건 · 가장 오래된 주문 ${esc(g.oldest)}</div></div>
        <span class="amt red-t">${fC(g.owed)}</span></div>
      <div class="gbody hidden">
        ${(g.orders || []).map(o => `<label class="gorder"><input type="checkbox" class="gchk" value="${o.id}" data-rem="${o.remaining}" checked>
          <span>주문 ${noOf(o)} · ${esc(o.order_date)}</span><b>${fC(o.remaining)}</b></label>`).join('')}
        <label>입금액 ($)</label><input type="number" inputmode="decimal" step="0.01" min="0" class="gAmt" value="${Number(g.owed).toFixed(2)}">
        <div class="muted" style="margin-top:4px">오래된 주문부터 순서대로 충당됩니다.</div>
        ${payBtns('gpay', '수금')}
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
  if (act === 'sopen' || act === 'ssave' || act === 'step') return onStockClick(b);
  if (act === 'pg') { page = Number(b.dataset.n); openId = 0; window.scrollTo(0, 0); return renderList(); }
  if (act === 'past' || act === 'todo') { past = act === 'past'; page = 1; openId = 0; window.scrollTo(0, 0); return renderList(); }
  const card = b.closest('.ocard'); if (!card) return;
  const id = Number(card.dataset.id);
  const o = orders.find(x => x.id === id);
  const who = o && o.name ? o.name : '주문 ' + (o ? noOf(o) : ''); // showUndo가 esc()로 감쌉니다.
  if (act === 'open') { const d = card.querySelector('.odetail'); d.classList.toggle('hidden'); openId = d.classList.contains('hidden') ? 0 : id; return; }
  if (act === 'edit') { if (Number(o.refunded) > 0) return alert('환불이 등록된 주문입니다. 수정하려면 컴퓨터 앱의 주문 화면에서 환불 기록을 먼저 삭제하세요.'); return showOrderForm(id); }
  if (act === 'refund') return showRefundForm(o);
  if (act === 'cust') return showCustomerForm(o.customer_id);
  if (act === 'partial') { const p = card.querySelector('.opartial'); p.classList.toggle('hidden'); if (!p.classList.contains('hidden')) p.querySelector('.pAmt').focus(); return; }
  b.disabled = true;
  try {
    if (act === 'deliv') {
      await rpc('set_delivered', { p_po: id, p_on: b.dataset.on === '1' });
      if (b.dataset.on === '1') showUndo(`${who}: 배달 완료로 처리했습니다.`, () => rpc('set_delivered', { p_po: id, p_on: false }));
      // 아직 미수금이 있으면 카드를 제자리에 두어, 이어서 입금을 누를 수 있게 합니다.
      if (b.dataset.on === '1' && o && Number(o.remaining) > 0) { o.delivered = 1; openId = id; card.outerHTML = renderCard(o); renderStats(); return; }
    } else if (act === 'pay' || act === 'paypart') {
      const method = b.dataset.method;
      let amt = Number(b.dataset.amt), note = '';
      if (act === 'paypart') {
        amt = round2(card.querySelector('.pAmt').value); note = card.querySelector('.pNote').value;
        if (!(amt > 0)) throw new Error('입금액을 입력하세요.');
        const rem = Number(o && o.remaining) || 0;
        if (amt - rem > 0.004 && !confirm(rem > 0 ? `잔액은 ${fC(rem)}인데 ${fC(amt)}를 입력했습니다. ${fC(round2(amt - rem))}를 초과 입금으로 기록하시겠습니까?` : `이미 입금이 완료된 주문입니다. ${fC(amt)}를 추가로 등록하시겠습니까?`)) { b.disabled = false; return; }
      }
      if (act === 'pay') { // 그 사이에 다른 기기에서 입금했으면 두 번 기록하지 않습니다.
        const now = (await read('delivery_orders', { p_filter: 'all', p_search: 'id:' + id, p_today: localDate(), p_limit: 200 }) || []).find(x => Number(x.id) === id);
        if (!now || Math.abs(Number(now.remaining) - amt) > 0.004) { await renderList(); throw new Error(now ? `잔액이 ${fC(now.remaining)}(으)로 변경되었습니다. 다른 기기에서 먼저 처리했을 수 있습니다. 확인한 뒤 다시 처리하세요.` : '주문을 찾지 못했습니다. (다른 기기에서 삭제 또는 취소되었을 수 있습니다)'); }
      }
      const r = await rpc('add_payment', { p_po: id, p_amount: amt, p_date: localDate(), p_note: payNote(method, note) });
      showUndo(`${who}: ${method} ${fC(amt)}을 기록했습니다.${Number(r.remaining) > 0 ? ` (잔액 ${fC(r.remaining)})` : ''}`, () => rpc('delete_payment', { p_po: id, p_log: r.log_id }));
    } else if (act === 'delpay') {
      if (!confirm('이 입금 기록을 삭제하시겠습니까?')) { b.disabled = false; return; }
      await rpc('delete_payment', { p_po: id, p_log: Number(b.dataset.log) });
    }
    await renderList();
  } catch (err) { b.disabled = false; alert(err.message); }
}

async function groupPay(b) {
  const g = b.closest('.ogroup');
  const ids = [...g.querySelectorAll('.gchk')].filter(c => c.checked).map(c => Number(c.value));
  if (!ids.length) return alert('입금할 주문을 선택하세요.');
  const amt = round2(g.querySelector('.gAmt').value);
  if (!(amt > 0)) return alert('입금액을 입력하세요.');
  const owed = round2([...g.querySelectorAll('.gchk')].filter(c => c.checked).reduce((t, c) => t + Number(c.dataset.rem), 0));
  if (amt - owed > 0.004 && !confirm(`선택한 주문의 잔액은 ${fC(owed)}인데 ${fC(amt)}를 입력했습니다. 초과분 ${fC(round2(amt - owed))}는 가장 최근 주문의 초과 입금으로 기록하시겠습니까?`)) return;
  b.disabled = true;
  try {
    const method = b.dataset.method;
    const r = await rpc('pay_orders', { p_po_ids: ids, p_amount: amt, p_date: localDate(), p_note: payNote(method, '') });
    const pays = (r && r.payments) || [];
    showUndo(`${method} ${fC(amt)}을 주문 ${new Set(pays.map(p => p.po_id)).size}건에 배분하여 입금 처리했습니다.`, async () => {
      for (const p of pays) await rpc('delete_payment', { p_po: p.po_id, p_log: p.log_id });
    });
    await renderList();
  } catch (err) { b.disabled = false; alert(err.message); }
}

// ---------- 방금 한 일 되돌리기 ([취소] 띠) ----------
// 기록은 누르는 순간 저장됩니다. 잘못 눌렀으면 10초 안에 [취소]를 누르세요.
// (사라진 뒤에도 주문 카드의 '입금 기록'에서 삭제할 수 있습니다)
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
// 거래처 특이사항 알림 (알레르기 등). [확인했습니다]를 눌러야 닫힙니다.
function closeNote() { const n = $('#noteAlert'); if (n) n.remove(); }
function showNote(name, note) {
  closeNote(); if (!String(note || '').trim()) return;
  const d = document.createElement('div'); d.id = 'noteAlert';
  d.innerHTML = `<div role="alertdialog" aria-label="거래처 특이사항"><div class="muted">${esc(name)} 님 특이사항</div><div class="nt">${esc(note)}</div><button class="big" id="noteOk">확인했습니다</button></div>`;
  document.body.appendChild(d); $('#noteOk').onclick = closeNote; $('#noteOk').focus();
}
// 새 주문과 주문 수정이 같은 화면을 씁니다. editId가 있으면 그 주문을 고칩니다.
async function showOrderForm(editId) {
  hideUndo(); $('#stats').classList.add('hidden'); window.scrollTo(0, 0);
  ctx.app.innerHTML = '<div class="center muted" style="padding:30px">불러오는 중...</div>';
  let f, o = null; const at = view;
  try {
    f = await read('order_form', { p_search: '' });
    if (editId) { o = (await read('delivery_orders', { p_filter: 'all', p_search: 'id:' + editId, p_today: localDate(), p_limit: 200 }) || []).find(x => Number(x.id) === editId); if (!o) throw new Error('주문을 찾지 못했습니다. (다른 기기에서 삭제되었을 수 있습니다)'); }
  } catch (err) { ctx.app.innerHTML = `<div class="msg err">${esc(err.message)}</div>`; return; }
  if (view !== at) return; // 불러오는 사이에 다른 탭으로 옮긴 경우
  form = { order: o, catalog: f.catalog || [], hstRate: Number(o ? o.hst_rate : f.hst_rate) || 0, disc: o ? { discount: o.discount, type: o.discount_type } : null, customer: null,
    lines: o ? o.items.map(i => ({ catId: i.catId || '', qty: Number(i.qty), price: Number(i.price), name: i.name, unit: i.unit || '', taxable: i.taxable })) : [{ catId: '', qty: 1 }] };
  if (o) $('#title').textContent = '주문 수정';
  const cur = o ? o.order_source || '' : '', srcOpts = '<option value="">선택 안 함</option>' + [...new Set([...ORDER_SOURCES, ...(f.sources || []), cur])].filter(Boolean).map(s => `<option value="${esc(s)}"${s === cur ? ' selected' : ''}>${esc(s)}</option>`).join('') + '<option value="*">직접 입력</option>';
  ctx.app.innerHTML = `
    <div class="card">
      ${o ? `<div class="muted">주문 ${noOf(o)}</div>${o.invoice_date ? `<div class="msg warn">${esc(o.invoice_date)}에 인보이스를 발행한 주문입니다. 금액이나 품목을 수정하면 컴퓨터 앱에서 인보이스를 다시 발행하여 전달하세요.</div>` : ''}` : ''}
      <label style="margin-top:0">거래처 *</label>
      <div id="nfCustSel"></div>
      <input id="nfCust" type="search" placeholder="이름, 전화로 검색" autocomplete="off">
      <div id="nfCustList"></div>
      <button class="light mini" id="nfNewCust" style="margin-top:6px">신규 거래처 등록</button>
      <div id="nfCustForm" class="hidden" style="margin-top:8px;padding:10px;border:1px solid var(--border);border-radius:8px">
        <label style="margin-top:0">이름 *</label><input id="ncName">
        <label>전화</label><input id="ncPhone" type="tel">
        <label>주소</label><input id="ncAddr">
        <label>특이사항 (주문 등록 시 알림 표시)</label><textarea id="ncNote" placeholder="예: 땅콩 알레르기, 맵지 않게"></textarea>
        <div class="actions"><button class="gray" id="ncCancel">취소</button><button id="ncSave">거래처 등록</button></div>
      </div>
      <div class="row"><div><label>주문일</label><input type="date" max="9999-12-31" id="nfDate" value="${esc(o ? o.order_date : localDate())}"></div>
        <div><label>배달 예정일</label><input type="date" max="9999-12-31" id="nfDeliv" value="${esc(o ? o.delivery_date || '' : localDate())}"></div></div>
      <div class="row"><div><label>배달 시간</label><input type="time" id="nfTime" value="${esc(o ? o.delivery_time || '' : '10:00')}"></div>
        <div><label>배달비 ($)</label><input type="number" inputmode="decimal" id="nfFee" step="0.01" min="0" value="${o ? Number(o.delivery_fee) || 0 : 0}"></div></div>
      <label>임시 배송 주소 (이 주문만 다른 곳으로 배달할 때)</label><input id="nfAddr" placeholder="비워 두면 거래처 주소로 배달합니다" value="${esc(o ? o.temp_address || '' : '')}">
      <label>품목 *</label>
      <div id="nfLines"></div>
      <button class="light mini" id="nfAddLine">품목 추가</button>
      <div class="row"><div><label>결제 방법</label><select id="nfPay"><option value="CASH">현금</option><option value="E-transfer">이체 (E-transfer)</option><option value="Cheque">체크 (Cheque)</option></select></div>
        <div><label>주문 경로</label><select id="nfSrc">${srcOpts}</select></div></div>
      <input id="nfSrcT" class="hidden" placeholder="주문 경로 입력 (예: 전화)" style="margin-top:6px">
      <label>주문 메모</label><input id="nfNote" placeholder="예: 문 앞 배송" value="${esc(o ? o.note || '' : '')}">
      <div id="nfTotal" class="msg info"></div>
      <div id="nfMsg"></div>
      <div class="actions"><button class="gray" id="nfCancel">취소</button><button id="nfSave">${o ? '수정 저장' : '주문 등록'}</button></div>
      ${o ? `<button class="light wide red-t" id="nfDel">${canDelete(o) ? '주문 삭제' : '주문 취소'}</button>` : ''}
    </div>`;
  if (o) { $('#nfPay').value = ['E-transfer', 'Cheque'].includes(o.method) ? o.method : 'CASH'; $('#nfDel').onclick = deleteOrder; }
  $('#nfFee').oninput = renderTotal;
  $('#nfSrc').onchange = e => { const on = e.target.value === '*'; $('#nfSrcT').classList.toggle('hidden', !on); if (on) $('#nfSrcT').focus(); };
  $('#nfCancel').onclick = () => { if (ctx.okToLeave()) ctx.goTab('orders'); };
  $('#nfCust').oninput = e => { clearTimeout(searchTimer); searchTimer = setTimeout(() => findCustomers(e.target.value), 250); };
  $('#nfCustList').onclick = e => { const m = e.target.closest('[data-more]'); if (m) { m.disabled = true; return findCustomers($('#nfCust').value, Number(m.dataset.more)); } const b = e.target.closest('[data-cust]'); if (b) pickCustomer(JSON.parse(b.dataset.cust)); };
  $('#nfNewCust').onclick = () => { const v = $('#nfCust').value.trim(); $('#nfCustForm').classList.remove('hidden'); $('#nfCustList').innerHTML = ''; if (v) $(/^[\d\s()+-]+$/.test(v) ? '#ncPhone' : '#ncName').value = v; $('#ncName').focus(); };
  $('#ncCancel').onclick = () => $('#nfCustForm').classList.add('hidden');
  $('#ncSave').onclick = saveCustomer;
  $('#nfAddLine').onclick = () => { form.lines.push({ catId: '', qty: 1 }); renderLines(); };
  $('#nfLines').onchange = $('#nfLines').oninput = e => {
    const row = e.target.closest('[data-line]'); if (!row) return;
    const k = Number(row.dataset.line);
    if (e.target.classList.contains('lnCat')) { if (String(form.lines[k].catId) === e.target.value) return; const c = form.catalog.find(x => String(x.id) === e.target.value); form.lines[k] = { catId: e.target.value, qty: form.lines[k].qty, unit: '', price: unitPrice(c, '') }; return renderLines(); }
    if (e.target.classList.contains('lnUnit')) { const l = form.lines[k], c = form.catalog.find(x => String(x.id) === String(l.catId)); if (l.unit === e.target.value) return; l.unit = e.target.value; if (c) { l.name = ''; l.price = unitPrice(c, l.unit); } return renderLines(); }
    if (e.target.classList.contains('lnQty')) form.lines[k].qty = e.target.value;
    if (e.target.classList.contains('lnPrice')) form.lines[k].price = e.target.value;
    renderTotal();
  };
  $('#nfLines').onclick = e => { const b = e.target.closest('[data-rmline]'); if (!b) return; form.lines.splice(Number(b.dataset.rmline), 1); if (!form.lines.length) form.lines.push({ catId: '', qty: 1 }); renderLines(); };
  $('#nfSave').onclick = saveOrder;
  renderLines();
  if (o) pickCustomer({ id: o.customer_id, name: o.name, phone: o.phone, address: o.cust_address, note: o.cust_note }, true);
}

async function findCustomers(q, show = 8) { // [더 보기]를 누를 때마다 20곳씩 더 보여 줍니다.
  const box = $('#nfCustList'); if (!box) return;
  q = String(q || '').trim();
  if (!q) { box.innerHTML = ''; return; } // 거래처가 많아도 화면이 길어지지 않도록, 검색할 때만 목록을 보여 줍니다.
  try {
    const f = await read('order_form', { p_search: q, p_limit: show + 1 });
    if ($('#nfCustList') !== box || $('#nfCust').value.trim() !== q) return; // 그 사이에 더 입력했으면 이전 결과는 버립니다.
    const cs = (f.customers || []).slice(0, show);
    box.innerHTML = cs.length ? cs.map(c => `<button class="light custpick" data-cust="${esc(JSON.stringify(c))}">${esc(c.name)} <span class="muted">${esc([c.phone, c.address].filter(Boolean).join(' · '))}</span></button>`).join('') + ((f.customers || []).length > show ? `<button class="light wide" data-more="${show + 20}">더 보기</button>` : '')
      : `<div class="muted" style="padding:6px 2px">검색 결과가 없습니다. 아래에서 신규 거래처를 등록하세요.</div>`;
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
      if (!confirm(`같은 이름의 거래처가 이미 있습니다.\n\n${same}\n\n별도의 거래처인 경우 이름 뒤에 A, B, C를 붙여 구분합니다. 신규 등록하시겠습니까?`)) { b.disabled = false; return; }
      r = await rpc('add_customer', { ...d, p_confirm: true });
    }
    form.customer = { id: r.id, name: r.name, phone: d.p_phone, address: d.p_address };
    pickCustomer({ ...form.customer, note: '' }); // 방금 직접 적은 노트는 알림으로 다시 띄우지 않습니다.
  } catch (err) { alert(err.message); }
  b.disabled = false;
}
function renderLines() {
  const opts = sel => '<option value="">제품 선택</option>' + form.catalog.map(c => `<option value="${c.id}"${String(c.id) === String(sel) ? ' selected' : ''}>${esc(c.name)}</option>`).join('');
  const gone = l => !l.catId && l.name ? `<option value="" selected>${esc(l.name)} (삭제된 제품)</option>` : '';
  const unitOpts = l => { const c = form.catalog.find(x => String(x.id) === String(l.catId)), list = l.unit && !UNITS.includes(l.unit) ? [l.unit, ...UNITS] : UNITS;
    return `<option value="">${c && !(Number(c.price) > 0) ? '무게 선택' : '무게 없음'}</option>` + list.map(u => `<option${u === l.unit ? ' selected' : ''}>${esc(u)}</option>`).join(''); };
  $('#nfLines').innerHTML = form.lines.map((l, k) => `<div class="nline" data-line="${k}">
      <select class="lnCat">${gone(l)}${opts(l.catId)}</select>
      <label class="lnp q">수량<input class="lnQty" type="number" inputmode="decimal" step="any" min="0" value="${esc(l.qty)}"></label>
      <button class="light mini" data-rmline="${k}" aria-label="품목 삭제">×</button>
      ${l.catId || l.name ? `<label class="lnp">무게<select class="lnUnit">${unitOpts(l)}</select></label><label class="lnp">단가 ($)<input class="lnPrice" type="number" inputmode="decimal" step="0.01" min="0" value="${esc(l.price ?? '')}" placeholder="입력"></label>` : ''}</div>`).join('')
    + (form.catalog.length ? '' : '<div class="msg warn">등록한 제품이 없습니다. 컴퓨터 앱의 [생산재고]에서 먼저 제품을 등록하세요.</div>');
  renderTotal();
}
function renderTotal() {
  const el = $('#nfTotal'); if (!el) return;
  const p = orderPreview(form.lines, form.catalog, form.hstRate, form.disc, $('#nfFee') ? $('#nfFee').value : 0);
  el.innerHTML = p.count ? `소계 ${fC(p.subtotal)}${p.discount > 0 ? ` − 할인 ${fC(p.discount)}` : ''}${p.fee > 0 ? ` + 배달비 ${fC(p.fee)}` : ''}${p.hst > 0 ? ` + HST ${fC(p.hst)}` : ''} = <b>합계 ${fC(p.total)}</b>`
    : '제품과 수량을 선택하면 합계가 표시됩니다.';
}
async function saveOrder() {
  const msg = $('#nfMsg'); msg.innerHTML = '';
  const newC = !form.customer && !$('#nfCustForm').classList.contains('hidden') && $('#ncName').value.trim();
  if (!form.customer && !newC) { msg.innerHTML = '<div class="msg err">거래처를 검색해서 선택하세요. 처음 주문하는 거래처는 [신규 거래처 등록]을 누르세요.</div>'; return; }
  const badDate = ['#nfDate', '#nfDeliv'].map($).find(x => x.validity.badInput || (x.value && !/^(20\d\d|2100)-/.test(x.value)));
  if (badDate) { msg.innerHTML = '<div class="msg err">날짜를 확인하세요. 연도 4자리, 월, 일을 모두 입력해야 합니다.</div>'; return; }
  if (form.lines.some(l => (l.catId || l.name) && !(Number(l.qty) > 0))) { msg.innerHTML = '<div class="msg err">수량이 입력되지 않은 품목이 있습니다. 수량을 입력하거나 품목을 삭제하세요.</div>'; return; }
  const bad = form.lines.find(l => (l.catId || l.name) && (l.price === '' || l.price == null));
  if (bad) { msg.innerHTML = `<div class="msg err">${bad.catId && !bad.unit ? '무게를 선택하세요.' : '단가를 입력하세요.'}</div>`; return; }
  const items = form.lines.filter(l => (l.catId || l.name) && Number(l.qty) > 0).map(l => ({ catId: l.catId ? Number(l.catId) : null, name: l.name || '', qty: Number(l.qty), unit: l.unit || '', price: l.price ?? null, taxable: l.taxable ?? null }));
  if (!items.length) { msg.innerHTML = '<div class="msg err">품목을 1개 이상 입력하세요.</div>'; return; }
  if (Number($('#nfFee').value) < 0) { msg.innerHTML = '<div class="msg err">배달비는 0 이상이어야 합니다.</div>'; return; }
  const p_extra = { deliveryTime: $('#nfTime').value, deliveryFee: Number($('#nfFee').value) || 0, orderSource: $('#nfSrc').value === '*' ? $('#nfSrcT').value.trim() : $('#nfSrc').value, deliveryAddress: $('#nfAddr').value.trim() };
  const b = $('#nfSave'); b.disabled = true;
  if (newC) { await saveCustomer(); if (!form.customer) { b.disabled = false; return; } } // 신규 거래처를 적어 둔 채로 저장하면 거래처부터 등록합니다.
  try {
    if (form.order) {
      const r = await rpc('update_po', { p_id: form.order.id, p_version: form.order.version, p_customer: form.customer.id, p_order_date: $('#nfDate').value,
        p_delivery_date: $('#nfDeliv').value, p_items: items, p_payment_method: $('#nfPay').value, p_note: $('#nfNote').value, p_extra });
      if (r.conflict) throw new Error(CONFLICT);
      openId = form.order.id; ctx.goTab('orders');
      const over = round2(Number(r.paid) - Number(r.total));
      if (over > 0) alert(`저장했습니다. 기존 입금액이 변경된 합계보다 ${fC(over)} 많습니다. 환불이 필요한지 확인하세요.`);
      return;
    }
    const r = await rpc('create_po', { p_customer: form.customer.id, p_order_date: $('#nfDate').value, p_delivery_date: $('#nfDeliv').value,
      p_items: items, p_payment_method: $('#nfPay').value, p_note: $('#nfNote').value, p_extra });
    openId = Number(r.id); ctx.goTab('orders');
    showUndo(`${form.customer.name} 주문 ${fC(r.total)}을 저장했습니다.`, async () => {
      ctx.markWrite();
      const { error } = await ctx.sb.from('purchase_orders').delete().eq('id', r.id);
      if (error) throw new Error(friendly(error.message));
    });
  } catch (err) { b.disabled = false; msg.innerHTML = `<div class="msg err">${esc(err.message)}</div>`; }
}

const CONFLICT = '다른 사용자가 먼저 변경했거나 입금을 등록했습니다. [취소]를 누르고 다시 열어 수정하세요.';
// 주문 번호가 중간에 비지 않도록, 인보이스를 발행하지 않은 가장 최근 주문만 삭제하고 나머지는 취소합니다. (DB도 같은 규칙으로 막습니다)
const canDelete = o => Number(o.no) === Number(o.last_no) && !o.invoice_date;
async function cancelOrder() {
  const id = form.order.id, no = noOf(form.order);
  if (!confirm(`주문 ${no}번(${form.customer ? form.customer.name : ''})을 취소하시겠습니까?\n주문은 "취소됨"으로 남고 매출, 미수금, 재고, 배달 목록에서 제외됩니다.`)) return;
  const b = $('#nfDel'); b.disabled = true;
  try {
    await rpc('cancel_po', { p_id: id, p_on: true });
    openId = 0; ctx.goTab('orders');
    showUndo(`주문 ${no}번을 취소했습니다.`, () => rpc('cancel_po', { p_id: id, p_on: false }));
  } catch (err) { b.disabled = false; alert(err.message); }
}
async function deleteOrder() {
  if (!canDelete(form.order)) return cancelOrder();
  if (!confirm(`주문 ${noOf(form.order)}번(${form.customer ? form.customer.name : ''})을 삭제하시겠습니까?\n품목과 입금 기록도 함께 삭제되고, 이 번호는 다음 주문에 다시 사용됩니다. 컴퓨터 앱의 변경 기록에서 복원할 수 있습니다.`)) return;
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
  if (error || !c) return alert(error ? friendly(error.message) : '거래처를 찾지 못했습니다. (다른 기기에서 삭제되었을 수 있습니다)');
  $('#title').textContent = '거래처 수정';
  ctx.app.innerHTML = `<div class="card">
      ${c.base_name && c.base_name !== c.name ? `<div class="msg info">동명의 거래처가 있어 화면에는 <b>${esc(c.name)}</b>(으)로 표시됩니다.</div>` : ''}
      <label>이름 *</label><input id="ceName" value="${esc(c.base_name || c.name)}">
      <label>전화</label><input id="cePhone" type="tel" value="${esc(c.phone || '')}">
      <label>주소</label><input id="ceAddr" value="${esc(c.address || '')}">
      <label>특이사항 (주문 등록 시 알림 표시)</label><textarea id="ceNote" placeholder="예: 땅콩 알레르기, 맵지 않게">${esc(c.note || '')}</textarea>
      <div class="actions"><button class="gray" id="ceCancel">취소</button><button id="ceSave">저장</button></div></div>`;
  $('#ceCancel').onclick = () => { if (ctx.okToLeave()) ctx.goTab('orders'); };
  $('#ceSave').onclick = async () => {
    const b = $('#ceSave'); b.disabled = true;
    try {
      const r = await rpc('update_customer', { p_id: c.id, p_name: $('#ceName').value, p_phone: $('#cePhone').value, p_address: $('#ceAddr').value, p_note: $('#ceNote').value, p_version: c.row_version });
      if (r.conflict) throw new Error(CONFLICT);
      ctx.goTab('orders');
    } catch (err) { b.disabled = false; alert(err.message); }
  };
}

// ---------- 환불 · 반품 ----------
// 금액은 DB 함수 refund_po가 계산합니다. 입력하는 동안에는 p_dry로 계산만 해서 표시합니다.
function showRefundForm(o) {
  hideUndo(); $('#stats').classList.add('hidden'); window.scrollTo(0, 0); $('#title').textContent = '환불 · 반품';
  let mode = 'items', timer = null;
  ctx.app.innerHTML = `<div class="card"><b>${esc(o.name || '')}</b> <span class="muted">주문 ${noOf(o)}</span>
      ${o.delivered ? '' : '<div class="msg info">미배달 주문은 금액 환불만 가능합니다. 품목이나 수량을 변경하려면 [주문 수정]을 이용하세요.</div>'}
      <div class="seg2${o.delivered ? '' : ' hidden'}" id="rfMode"><button class="on" data-m="items">품목 반품</button><button data-m="amount">금액 환불</button></div>
      <div id="rfItems">${o.items.map(i => { const left = round3(Number(i.qty) - Number(i.returned)); return `<label>${esc(i.name)} (${esc(qtyText(left))}까지)</label><input class="rfQ" data-id="${i.itemId}" type="number" inputmode="decimal" step="any" min="0" placeholder="반품 수량"${left > 0 ? '' : ' disabled'}>`; }).join('')}
        <label class="gorder"><input type="checkbox" id="rfStock"><span>반품 제품을 재고로 입고 (재판매 가능한 경우)</span></label></div>
      <div id="rfAmtBox" class="hidden"><label>환불 금액 ($, HST 포함)</label><input id="rfAmt" type="number" inputmode="decimal" step="0.01" min="0"></div>
      <label>이유 (선택)</label><input id="rfNote" placeholder="예: 제품 불량, 오배송">
      <div id="rfSum"></div>
      ${payBtns('rf', '환불')}
      <button class="gray wide" id="rfCancel">취소</button></div>`;
  const args = () => ({ p_po: o.id, p_items: mode === 'items' ? $$('.rfQ').map(i => ({ itemId: Number(i.dataset.id), qty: parseFloat(i.value) || 0 })).filter(i => i.qty !== 0) : [],
    p_amount: mode === 'amount' ? parseFloat($('#rfAmt').value) || 0 : 0, p_date: localDate(), p_note: $('#rfNote').value, p_restock: mode === 'items' && $('#rfStock').checked });
  const empty = a => mode === 'items' ? !a.p_items.length : !(a.p_amount > 0);
  const calc = () => { clearTimeout(timer); timer = setTimeout(async () => {
    const box = $('#rfSum'); if (!box) return; const a = args(); if (empty(a)) { box.innerHTML = ''; return; }
    try {
      const r = await read('refund_po', { ...a, p_method: '현금', p_dry: true }); if ($('#rfSum') !== box) return;
      box.innerHTML = `<div class="msg info">환불 <b>${fC(r.total)}</b>${Number(r.hst) > 0 ? ` (HST ${fC(r.hst)} 포함)` : ''}<br>${Number(r.offset) > 0 ? `미수금 상계 ${fC(r.offset)}<br>` : ''}고객 지급액 <b>${fC(r.cash)}</b></div>`;
    } catch (err) { box.innerHTML = `<div class="msg err">${esc(err.message)}</div>`; }
  }, 300); };
  $('#rfMode').onclick = e => { const b = e.target.closest('[data-m]'); if (!b) return; mode = b.dataset.m; $$('#rfMode button').forEach(x => x.classList.toggle('on', x === b)); $('#rfItems').classList.toggle('hidden', mode !== 'items'); $('#rfAmtBox').classList.toggle('hidden', mode === 'items'); calc(); };
  if (!o.delivered) $('#rfMode [data-m=amount]').click();
  $$('.rfQ').forEach(i => { i.oninput = calc; }); $('#rfAmt').oninput = calc;
  $('#rfCancel').onclick = () => { if (ctx.okToLeave()) ctx.goTab('orders'); };
  $$('[data-act=rf]').forEach(b => { b.onclick = async () => {
    const a = args(); if (empty(a)) return alert(mode === 'items' ? '반품 수량을 입력하세요.' : '환불 금액을 입력하세요.');
    $$('[data-act=rf]').forEach(x => { x.disabled = true; });
    try {
      const r = await rpc('refund_po', { ...a, p_method: b.dataset.method, p_dry: false });
      openId = o.id; ctx.goTab('orders');
      showUndo('주문 ' + noOf(o) + `: 환불 ${fC(r.total)}을 기록했습니다.`, async () => { ctx.markWrite(); const { error } = await ctx.sb.from('purchase_orders').delete().eq('id', r.id); if (error) throw new Error(friendly(error.message)); });
    } catch (err) { $$('[data-act=rf]').forEach(x => { x.disabled = false; }); alert(err.message); }
  }; });
}
const round3 = n => Math.round(n * 1000) / 1000;
