// 영수증 사진 자동 인식 (Azure AI Document Intelligence, prebuilt-receipt 모델)
// - Azure 호출 부분과 결과 해석 부분을 나눠서, 해석 부분은 tests에서 직접 검사합니다.
// - 무료 등급(F0) 조건: 월 500페이지, 초당 1건, 파일 4MB 이하
const API_VERSION = '2024-11-30';
const FREE_MONTHLY_LIMIT = 500;
const MAX_UPLOAD_BYTES = 4 * 1024 * 1024;

const round2 = n => Math.round((Number(n) || 0) * 100) / 100;

function normalizeEndpoint(ep) {
  ep = String(ep || '').trim();
  // 테스트용 로컬 서버(http://127.0.0.1)만 예외로 허용합니다.
  if (!/^https:\/\/[^\s/]+/i.test(ep) && !/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?/i.test(ep)) throw new Error('엔드포인트는 https:// 로 시작해야 합니다.');
  return ep.replace(/\/+$/, '');
}

// Azure 필드 값을 숫자/문자로 꺼냅니다. (버전마다 valueCurrency / valueNumber 등 형태가 다릅니다)
function fieldNumber(f) {
  if (!f) return null;
  if (f.valueCurrency && f.valueCurrency.amount != null) return Number(f.valueCurrency.amount);
  if (f.valueNumber != null) return Number(f.valueNumber);
  if (f.content) { const n = parseFloat(String(f.content).replace(/[^0-9.\-]/g, '')); return isNaN(n) ? null : n; }
  return null;
}
function fieldString(f) {
  if (!f) return '';
  return String(f.valueString ?? f.content ?? '').replace(/\s+/g, ' ').trim();
}
function fieldDate(f) {
  if (!f) return '';
  if (f.valueDate && /^\d{4}-\d{2}-\d{2}/.test(f.valueDate)) return f.valueDate.slice(0, 10);
  return '';
}

// 캐나다에서 흔한 세율(HST 13/15, GST 5)에 가까우면 그 값으로 맞춥니다.
function snapRate(rate) {
  for (const r of [13, 15, 5, 14, 12, 11]) if (Math.abs(rate - r) <= 0.15) return r;
  return round2(rate);
}

// Azure 분석 결과(JSON)를 Expense 입력값으로 바꿉니다.
// 반환: { merchant, date, subtotal, tax, total, hstRate, confidence, warnings[] }
function parseReceiptResult(result, fallbackDate) {
  const doc = result && result.analyzeResult && result.analyzeResult.documents && result.analyzeResult.documents[0];
  if (!doc) throw new Error('영수증 내용을 찾지 못했습니다. 영수증이 잘 보이도록 다시 찍어 주세요.');
  const f = doc.fields || {};
  const warnings = [];
  const merchant = fieldString(f.MerchantName);
  let date = fieldDate(f.TransactionDate);
  const total = fieldNumber(f.Total);
  let tax = fieldNumber(f.TotalTax ?? f.Tax);
  let subtotal = fieldNumber(f.Subtotal);

  // 세금 항목이 여러 줄(TaxDetails)로만 나온 경우 합산합니다.
  if (tax == null && f.TaxDetails && Array.isArray(f.TaxDetails.valueArray)) {
    const sum = f.TaxDetails.valueArray.reduce((s, t) => s + (fieldNumber(t.valueObject && t.valueObject.Amount) || 0), 0);
    if (sum > 0) tax = sum;
  }
  if (subtotal == null && total != null && tax != null) subtotal = total - tax;
  if (tax == null && total != null && subtotal != null) tax = total - subtotal;
  if (subtotal == null && total != null) { subtotal = total; tax = 0; warnings.push('세금 금액을 찾지 못해 합계를 세전 금액으로 넣었습니다.'); }
  if (subtotal == null) { subtotal = 0; warnings.push('금액을 찾지 못했습니다.'); }
  if (tax == null) tax = 0;
  if (total != null && Math.abs(subtotal + tax - total) > 0.05) warnings.push('세전 금액 + 세금이 합계와 맞지 않습니다. 확인해 주세요.');
  if (!merchant) warnings.push('상호를 찾지 못했습니다.');
  if (!date) { date = fallbackDate || ''; warnings.push('날짜를 찾지 못해 오늘 날짜를 넣었습니다.'); }

  const hstRate = subtotal > 0 && tax > 0 ? snapRate(tax / subtotal * 100) : 0;
  return {
    merchant, date,
    subtotal: round2(subtotal), tax: round2(tax), total: round2(total != null ? total : subtotal + tax),
    hstRate, confidence: typeof doc.confidence === 'number' ? doc.confidence : null, warnings
  };
}

// ---------- Azure 호출 ----------
// fetchImpl: Electron의 net.fetch 또는 Node fetch
async function testConnection(fetchImpl, endpoint, key) {
  const url = `${normalizeEndpoint(endpoint)}/documentintelligence/documentModels/prebuilt-receipt?api-version=${API_VERSION}`;
  const r = await fetchImpl(url, { headers: { 'Ocp-Apim-Subscription-Key': key } });
  if (r.ok) return { ok: true };
  const body = await r.text().catch(() => '');
  if (r.status === 401) return { ok: false, error: '키가 올바르지 않습니다 (401). 키 1을 다시 복사해 주세요.' };
  if (r.status === 404) return { ok: false, error: '엔드포인트가 올바르지 않습니다 (404).' };
  return { ok: false, error: `HTTP ${r.status}: ${body.slice(0, 200)}` };
}

async function analyzeReceipt(fetchImpl, endpoint, key, buffer, opts = {}) {
  if (buffer.length > MAX_UPLOAD_BYTES) throw new Error('파일이 4MB보다 큽니다. (무료 등급 제한)');
  const sleep = opts.sleep || (ms => new Promise(r => setTimeout(r, ms)));
  const url = `${normalizeEndpoint(endpoint)}/documentintelligence/documentModels/prebuilt-receipt:analyze?api-version=${API_VERSION}&locale=en-CA`;
  let r = await fetchImpl(url, {
    method: 'POST',
    headers: { 'Ocp-Apim-Subscription-Key': key, 'Content-Type': 'application/json' },
    body: JSON.stringify({ base64Source: buffer.toString('base64') })
  });
  if (r.status === 429) { await sleep(1500); return analyzeReceipt(fetchImpl, endpoint, key, buffer, { ...opts, retried: true }); }
  if (r.status !== 202) {
    const body = await r.text().catch(() => '');
    if (r.status === 401) throw new Error('Azure 키가 올바르지 않습니다.');
    if (r.status === 403) throw new Error('Azure 사용 한도를 넘었거나 권한이 없습니다. (무료 등급은 월 500페이지)');
    throw new Error(`Azure 오류 HTTP ${r.status}: ${body.slice(0, 200)}`);
  }
  const opUrl = r.headers.get('operation-location');
  if (!opUrl) throw new Error('Azure 응답에 결과 주소가 없습니다.');
  const deadline = Date.now() + (opts.timeoutMs || 60000);
  while (Date.now() < deadline) {
    await sleep(opts.pollMs || 1100); // 무료 등급은 초당 1건
    r = await fetchImpl(opUrl, { headers: { 'Ocp-Apim-Subscription-Key': key } });
    if (r.status === 429) continue;
    if (!r.ok) throw new Error(`Azure 결과 조회 오류 HTTP ${r.status}`);
    const j = await r.json();
    if (j.status === 'succeeded') return j;
    if (j.status === 'failed') throw new Error('Azure가 영수증을 분석하지 못했습니다: ' + ((j.error && j.error.message) || ''));
  }
  throw new Error('Azure 응답 시간이 초과되었습니다.');
}

module.exports = { API_VERSION, FREE_MONTHLY_LIMIT, MAX_UPLOAD_BYTES, normalizeEndpoint, parseReceiptResult, snapRate, testConnection, analyzeReceipt };
