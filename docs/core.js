// 휴대폰 앱의 계산·형식 함수 (화면과 Supabase에 의존하지 않으므로 tests에서 직접 검사합니다)

// 소수 계산 오차(예: 1.005가 1.00499…로 저장됨) 때문에 DB와 1센트 어긋나지 않도록 아주 작은 값을 더해 반올림합니다.
export const round2 = n => { const v = Number(n) || 0; return Math.sign(v) * Math.round(Math.abs(v) * 100 + 1e-6) / 100; };

// HST %를 바꿨을 때의 HST 금액: 세전 금액 × 세율
export function taxFromRate(subtotal, rate) {
  return round2((Number(subtotal) || 0) * (Number(rate) || 0) / 100);
}

// 지출 항목: T2125의 줄 번호, 한국어 이름, 영어 이름 (src/app.js의 EXP_CATS와 같아야 합니다. 테스트가 확인)
// ===== EXP_CATS START =====
export const EXP_CATS = [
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
export { normName, merchantOf, sameShop, makeSuggester };

// 판매 단위 (src/app.js의 UNITS와 같아야 합니다. 테스트가 확인)
export const UNITS = ['400g','800g','1kg','1.5kg','1.8kg','2kg','3kg','4kg','5kg','10kg','20kg','30lb'];
// 제품의 단위별 단가. 등록하지 않은 단위는 '' (주문할 때 직접 입력), 단위가 없으면 기본 단가
export const unitPrice = (c, unit) => !c ? '' : unit ? ((c.prices || {})[unit] ?? '') : (Number(c.price) || '');

// 새 주문 화면의 예상 합계. 저장할 때는 DB 함수 create_po가 같은 규칙으로 다시 계산합니다. (테스트가 같은지 확인)
// lines: [{catId, qty, price?, name?}] (price가 있으면 그 단가, 없으면 제품 목록의 가격), catalog: [{id, price, taxable}]
// disc: 주문에 이미 있던 할인 {discount, type} (수정할 때만)
// 주문 경로 목록. 직접 입력한 경로도 다음부터 목록에 나옵니다. (src/app.js의 ORDER_SOURCES와 같아야 합니다)
export const ORDER_SOURCES = ['카카오', '인스타', '고향폰 오픈챗', '고향폰 카카오'];
export function orderPreview(lines, catalog, hstRate, disc, fee) {
  let sub = 0, taxSub = 0, count = 0;
  for (const l of lines || []) {
    const c = (catalog || []).find(x => String(x.id) === String(l.catId));
    const q = Math.round((parseFloat(l.qty) || 0) * 1000) / 1000;
    if ((!c && !l.name) || !(q > 0)) continue;
    const has = l.price != null && l.price !== '';
    const amt = round2(q * Number(has ? l.price : c ? c.price : 0)), tax = l.taxable ?? (c ? c.taxable : 1);
    count++; sub += amt; if (tax == null || Number(tax) !== 0) taxSub += amt;
  }
  sub = round2(sub);
  const dv = Number(disc && disc.discount) || 0, discount = disc && disc.type === '%' ? round2(sub * dv / 100) : round2(dv);
  const net = round2(sub - discount), f = round2(fee), hst = sub ? round2(round2(taxSub - (discount - f) * taxSub / sub) * (Number(hstRate) || 0) / 100) : 0;
  return { count, subtotal: sub, discount, fee: f, hst, total: round2(net + f + hst) };
}

// 목록을 페이지로 나눕니다. 지워서 줄어든 경우에는 마지막 페이지를 표시합니다.
export function pageOf(list, pg, size) {
  const cur = Math.min(Math.max(pg || 1, 1), Math.max(Math.ceil((list || []).length / size), 1));
  return { cur, rows: (list || []).slice((cur - 1) * size, cur * size) };
}
// 페이지 버튼. 한 페이지면 아무것도 보여 주지 않습니다.
export function pagerHtml(total, cur, size) {
  const n = Math.ceil(total / size); if (n <= 1) return '';
  return `<div class="pager"><button class="light" data-act="pg" data-n="${cur - 1}"${cur <= 1 ? ' disabled' : ''}>이전</button><span>${cur} / ${n}쪽 <small>모두 ${total}건</small></span><button class="light" data-act="pg" data-n="${cur + 1}"${cur >= n ? ' disabled' : ''}>다음</button></div>`;
}

// 수량 글자: 소수 셋째 자리까지 + 단위
export const qtyText = (q, unit) => String(Math.round((Number(q) || 0) * 1000) / 1000) + (unit || '');

// 배달 예정일을 읽기 쉽게: '3일 지연', '오늘', '내일', '12월 28일 (월)', '날짜 미정'
export function dueLabel(date, today) {
  if (!date) return { key: 'none', text: '날짜 미정' };
  const a = new Date(date + 'T12:00:00Z'), n = Math.round((a - new Date(today + 'T12:00:00Z')) / 86400000);
  const day = `${a.getUTCMonth() + 1}월 ${a.getUTCDate()}일 (${'일월화수목금토'[a.getUTCDay()]})`;
  if (n < 0) return { key: 'late', text: `${day}, ${-n}일 지연` };
  return { key: date, text: n === 0 ? `오늘, ${day}` : n === 1 ? `내일, ${day}` : day };
}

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
export { unitKg, unitSort, stockShort };
// 무게별 개수를 글자로. 예: '400g 5개, 1kg 3개' (무게가 없는 것은 수량 그대로)
export const packText = (m, unit) => Object.keys(m || {}).filter(u => m[u]).sort(unitSort).map(u => u ? `${u} ${qtyText(m[u])}개` : qtyText(m[u], unit)).join(', ');

// 제품별 재고: 현재고, 출고 예정(미배달 주문), 생산 필요. 만들 것이 있는 제품을 먼저, 그다음은 이름 순서로 돌려줍니다.
export function stockRows(catalog, moves, orders) {
  const r3 = n => Math.round(n * 1000) / 1000, have = {}, need = {};
  const add = (m, id, u, n) => { const x = m[id] = m[id] || {}; x[u || ''] = r3((x[u || ''] || 0) + Number(n)); };
  for (const m of moves || []) add(have, m.catalog_id, m.unit, m.unit_qty ?? m.qty);
  for (const o of orders || []) {
    if (o.payment_status === 'Cancelled' || ['canceled', 'cancelled', 'rejected', 'missed'].includes(o.order_status || '')) continue;
    for (const i of o.po_items || []) if (i.catalog_id != null) add(need, i.catalog_id, i.unit, i.qty);
  }
  const kg = m => r3(Object.keys(m).reduce((s, u) => s + m[u] * unitKg(u), 0));
  return (catalog || []).map(c => { const h = have[c.id] || {}, n = need[c.id] || {}, x = stockShort(h, n);
    return { id: c.id, name: c.name, unit: c.unit || '', haveU: h, needU: n, short: x.short, have: kg(h), need: kg(n), make: x.make, byUnit: byUnit(c, h, n) }; })
    .sort((a, b) => (b.make > 0) - (a.make > 0) || a.name.localeCompare(b.name));
}
// 판매 단위별로 재고를 넣는 제품인지: 기본 단가 없이 단위로 파는 제품이거나, 단위로 된 재고나 주문이 있는 제품
export const byUnit = (c, have, need) => (c.unit === 'kg' && !(Number(c.price) > 0)) || [...Object.keys(have || {}), ...Object.keys(need || {})].some(u => u);

// save_receipt_draft(DB 함수)에 넘길 값. 컴퓨터 앱(electron/main.js의 ai-draft-save)과 같은 형식입니다.
// 품목 라인은 '무엇을 샀는지' 기록용이고, 세금은 영수증의 HST 총액만 씁니다. (라인별 HST는 나누지 않음)
export function buildSaveParams(draftId, f) {
  const items = (Array.isArray(f.items) ? f.items : [])
    .map(i => ({ description: String(i.description || '').trim().slice(0, 200), qty: Number(i.qty) || 1, unit_price: Number(i.unitPrice) || 0, amount: round2(i.amount), taxable: 0, hst: 0 }))
    .filter(i => i.description || i.amount);
  return {
    p_draft_id: Number(draftId),
    p_name: String(f.name || '').trim(),
    p_date: f.date || '',
    p_amount: round2(f.amount),
    p_hst_rate: Number(f.hstRate) || 0,
    p_tax: round2(f.tax),
    p_note: f.note || '',
    p_items: items,
    p_category: String(f.category || '')
  };
}

// 토론토 기준 당일 날짜 (YYYY-MM-DD). 휴대폰 시간대가 달라도 가게 기준 날짜를 씁니다.
export function localDate(d = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Toronto', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
}

// Storage 경로: 컴퓨터 앱(electron/cloud.js의 storagePathFor)과 같은 형식 YYYY/MM/YYYYMMDD_이름_임의값.jpg
export function storagePathFor(name, ext, date, rand = Math.random().toString(36).slice(2, 8)) {
  const d = /^\d{4}-\d{2}/.test(date || '') ? date : localDate();
  const safe = String(name || 'receipt').normalize('NFC').replace(/[^a-zA-Z0-9가-힣_-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40) || 'receipt';
  return `${d.slice(0, 4)}/${d.slice(5, 7)}/${d.replace(/-/g, '')}_${safe}_${rand}${String(ext).toLowerCase()}`;
}

// QR 코드 주소의 #cfg=... 부분 (컴퓨터 앱이 만든 { u: Supabase 주소, k: publishable 키 })
export function parseConfigHash(hash) {
  const m = String(hash || '').match(/cfg=([A-Za-z0-9_-]+)/);
  if (!m) return null;
  try {
    const b64 = m[1].replace(/-/g, '+').replace(/_/g, '/');
    const bin = atob(b64 + '==='.slice((b64.length + 3) % 4));
    const o = JSON.parse(new TextDecoder().decode(Uint8Array.from(bin, c => c.charCodeAt(0))));
    return checkConfig(o.u, o.k);
  } catch (_) { return null; }
}
export function checkConfig(url, key) {
  url = String(url || '').trim().replace(/\/+$/, '');
  key = String(key || '').trim();
  if (!/^https:\/\/[a-z0-9-]+\.supabase\.co$/i.test(url)) return null;
  if (!/^(sb_publishable_|eyJ)/.test(key)) return null; // secret 키는 받지 않습니다.
  return { url, key };
}

// 사진 크기 규칙 (컴퓨터 앱 electron/image-util.js와 같은 규칙입니다. 테스트가 결과를 비교합니다)
// 짧은 변은 1200px 이하(글자를 읽기에 충분하고 용량을 크게 줄임), 긴 변은 Azure 제한인 10000px 이하.
export const SHORT_MAX = 1200;
export const LONG_MAX = 10000;
export function fitSize(w, h, shortMax = SHORT_MAX, longMax = LONG_MAX) {
  const s = Math.min(1, shortMax / Math.min(w, h), longMax / Math.max(w, h));
  return { width: Math.max(1, Math.round(w * s)), height: Math.max(1, Math.round(h * s)) };
}

// 긴 영수증 여러 장을 위에서부터 이어 붙일 때의 배치.
// 모든 사진을 같은 폭으로 맞추고(가장 넓은 사진 폭, 최대 1200px), 전체 높이가 10000px를 넘으면 전체를 줄입니다.
export function stitchLayout(sizes, maxW = SHORT_MAX, maxH = LONG_MAX) {
  if (!sizes.length) throw new Error('합칠 사진이 없습니다.');
  let width = Math.min(maxW, Math.max(...sizes.map(s => s.width)));
  const heights = w => sizes.map(s => Math.max(1, Math.round(s.height * w / s.width)));
  let hs = heights(width);
  let total = hs.reduce((a, b) => a + b, 0);
  if (total > maxH) {
    width = Math.max(1, Math.floor(width * maxH / total));
    hs = heights(width);
    total = hs.reduce((a, b) => a + b, 0);
    while (total > maxH && width > 1) { width--; hs = heights(width); total = hs.reduce((a, b) => a + b, 0); }
  }
  let y = 0;
  const rects = hs.map(h => { const r = { y, height: h }; y += h; return r; });
  return { width, height: total, rects };
}

export const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
