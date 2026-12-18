// 휴대폰 앱의 계산·형식 함수 (화면과 Supabase에 의존하지 않으므로 tests에서 직접 검사합니다)

export const round2 = n => Math.round((Number(n) || 0) * 100) / 100;

// HST %를 바꿨을 때의 HST 금액: 세전 금액 × 세율
export function taxFromRate(subtotal, rate) {
  return Math.round((Number(subtotal) || 0) * (Number(rate) || 0)) / 100;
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
    p_items: items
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
