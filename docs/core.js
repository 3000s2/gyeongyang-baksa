// 휴대폰 앱의 계산·형식 함수 (화면과 Supabase에 의존하지 않으므로 tests에서 직접 검사합니다)

export const round2 = n => Math.round((Number(n) || 0) * 100) / 100;

// electron/receipt-ai.js의 allocateTax와 같은 규칙입니다. (테스트가 결과가 같은지 확인합니다)
// 영수증 HST 총액을 과세 라인의 금액 비율로 나누고, 반올림 차이는 마지막 과세 라인에 더합니다.
export function allocateTax(items, totalTax) {
  totalTax = round2(totalTax);
  const out = items.map(i => ({ ...i, hst: 0 }));
  const taxable = out.filter(i => i.taxable && i.amount > 0);
  const base = taxable.reduce((s, i) => s + i.amount, 0);
  if (!(totalTax > 0) || !(base > 0)) return out;
  let used = 0;
  taxable.forEach((i, idx) => {
    if (idx === taxable.length - 1) i.hst = round2(totalTax - used);
    else { i.hst = round2(totalTax * i.amount / base); used = round2(used + i.hst); }
  });
  return out;
}

// HST %를 바꿨을 때의 HST 금액: 품목이 있으면 과세 라인 합계에, 없으면 세전 금액에 세율을 곱합니다.
export function taxFromRate(items, subtotal, rate) {
  const base = items.length ? items.filter(i => i.taxable).reduce((s, i) => s + (Number(i.amount) || 0), 0) : (Number(subtotal) || 0);
  return Math.round(base * (Number(rate) || 0)) / 100;
}

// save_receipt_draft(DB 함수)에 넘길 값. 컴퓨터 앱(electron/main.js의 ai-draft-save)과 같은 형식입니다.
export function buildSaveParams(draftId, f) {
  const tax = round2(f.tax);
  const lines = allocateTax((Array.isArray(f.items) ? f.items : [])
    .map(i => ({ description: String(i.description || '').trim().slice(0, 200), qty: Number(i.qty) || 1, unitPrice: Number(i.unitPrice) || 0, amount: round2(i.amount), taxable: !!i.taxable }))
    .filter(i => i.description || i.amount), tax);
  return {
    p_draft_id: Number(draftId),
    p_name: String(f.name || '').trim(),
    p_date: f.date || '',
    p_amount: round2(f.amount),
    p_hst_rate: Number(f.hstRate) || 0,
    p_tax: tax,
    p_note: f.note || '',
    p_items: lines.map(l => ({ description: l.description, qty: l.qty, unit_price: l.unitPrice, amount: l.amount, taxable: l.taxable ? 1 : 0, hst: l.hst }))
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

// 사진 크기 계산: 긴 변을 2400px 이하로 (Storage 용량과 Azure 4MB 제한)
export function fitSize(w, h, max = 2400) {
  const s = Math.min(1, max / Math.max(w, h));
  return { width: Math.round(w * s), height: Math.round(h * s) };
}

export const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
