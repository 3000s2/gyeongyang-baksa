// 휴대폰 앱의 계산·형식 함수 (화면과 Supabase에 의존하지 않으므로 tests에서 직접 검사합니다)

export const round2 = n => Math.round((Number(n) || 0) * 100) / 100;

// HST %를 바꿨을 때의 HST 금액: 세전 금액 × 세율
export function taxFromRate(subtotal, rate) {
  return Math.round((Number(subtotal) || 0) * (Number(rate) || 0)) / 100;
}

// 지출 항목: T2125의 줄 번호, 한국어 이름, 영어 이름 (src/app.js의 EXP_CATS와 같아야 합니다. 테스트가 확인)
// ===== EXP_CATS START =====
export const EXP_CATS = [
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
export { normName, merchantOf, sameShop, makeSuggester };

// 새 주문 화면의 예상 합계. 저장할 때는 DB 함수 create_po가 같은 규칙으로 다시 계산합니다. (테스트가 같은지 확인)
// lines: [{catId, qty, price?, name?}] (price가 있으면 그 단가, 없으면 제품 목록의 가격), catalog: [{id, price}]
// disc: 주문에 이미 있던 할인 {discount, type} (수정할 때만)
export function orderPreview(lines, catalog, hstRate, disc) {
  let sub = 0, count = 0;
  for (const l of lines || []) {
    const c = (catalog || []).find(x => String(x.id) === String(l.catId));
    const q = Math.round((parseFloat(l.qty) || 0) * 1000) / 1000;
    if ((!c && !l.name) || !(q > 0)) continue;
    const has = l.price != null && l.price !== '';
    count++; sub += round2(q * Number(has ? l.price : c ? c.price : 0));
  }
  sub = round2(sub);
  const dv = Number(disc && disc.discount) || 0, discount = disc && disc.type === '%' ? round2(sub * dv / 100) : round2(dv);
  const net = round2(sub - discount), hst = round2(net * (Number(hstRate) || 0) / 100);
  return { count, subtotal: sub, discount, hst, total: round2(net + hst) };
}

// 수량 글자: 소수 셋째 자리까지 + 단위
export const qtyText = (q, unit) => String(Math.round((Number(q) || 0) * 1000) / 1000) + (unit || '');

// 배달 예정일을 읽기 쉽게: '3일 늦음', '오늘', '내일', '12월 28일 (월)', '날짜 미정'
export function dueLabel(date, today) {
  if (!date) return { key: 'none', text: '날짜 미정' };
  const a = new Date(date + 'T12:00:00Z'), n = Math.round((a - new Date(today + 'T12:00:00Z')) / 86400000);
  const day = `${a.getUTCMonth() + 1}월 ${a.getUTCDate()}일 (${'일월화수목금토'[a.getUTCDay()]})`;
  if (n < 0) return { key: 'late', text: `${day}, ${-n}일 늦음` };
  return { key: date, text: n === 0 ? `오늘, ${day}` : n === 1 ? `내일, ${day}` : day };
}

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

// 토론토 기준 오늘 날짜 (YYYY-MM-DD). 휴대폰 시간대가 달라도 가게 기준 날짜를 씁니다.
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
