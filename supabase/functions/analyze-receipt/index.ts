// @ts-nocheck
// 나만의 경영박사: 영수증 자동 인식 서버 함수 (Supabase Edge Function "analyze-receipt")
//
// 컴퓨터 앱과 휴대폰 앱이 영수증 사진을 Supabase 저장소에 올리고 초안(expense_drafts)을 만든 뒤
// 이 함수를 부르면, 함수가 Azure Document Intelligence로 사진을 읽어 초안에 결과를 채웁니다.
// Azure 키는 이 함수의 Secrets(AZURE_DI_ENDPOINT, AZURE_DI_KEY)에만 있고, 앱이나 DB에는 저장하지 않습니다.
//
// 요청: POST { draft_id }  → 초안 하나 인식
//       POST { test: true } → Azure 연결 확인 + 이번 달 사용량
// 로그인한 사용자(Authorization: Bearer <사용자 토큰>)만 부를 수 있고, DB와 저장소는 그 사용자 권한(RLS)으로 접근합니다.
import { createClient } from 'npm:@supabase/supabase-js@2';

const API_VERSION = '2024-11-30';
const FREE_MONTHLY_LIMIT = 500;
const MAX_UPLOAD_BYTES = 4 * 1024 * 1024;
const TIME_ZONE = 'America/Toronto';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS'
};
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });

// ===== SHARED PARSE START =====
// 이 표시부터 'SHARED PARSE END'까지는 Supabase Edge Function(supabase/functions/analyze-receipt/index.ts)에도 똑같이 들어 있습니다.
// 한쪽을 수정하면 다른 쪽도 똑같이 수정하세요. (테스트가 두 부분이 같은지 확인합니다)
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

// ---------- 품목 라인 ----------
// 캐나다 영수증은 과세 품목 금액 옆에 H, HST, T 같은 표시를 붙이는 경우가 많습니다.
const TAX_MARK = /(?:\s|\d)(H|HST|T|HC|HT|GST|PST)\s*$/i;

// Azure Items 배열을 품목 라인으로 바꿉니다. 반환: [{ description, qty, unitPrice, amount, taxable }]
function parseItems(itemsField, hasTax) {
  const arr = itemsField && Array.isArray(itemsField.valueArray) ? itemsField.valueArray : [];
  const items = [];
  for (const it of arr) {
    const o = (it && it.valueObject) || {};
    const description = fieldString(o.Description || o.Name) || fieldString(it);
    let qty = fieldNumber(o.Quantity);
    const unitPrice = fieldNumber(o.Price);
    let amount = fieldNumber(o.TotalPrice);
    if (amount == null && unitPrice != null) amount = unitPrice * (qty || 1);
    if (amount == null) continue; // 금액이 없는 줄은 건너뜁니다.
    if (!qty) qty = 1;
    items.push({ description: description.slice(0, 200), qty: round2(qty), unitPrice: round2(unitPrice != null ? unitPrice : amount / qty), amount: round2(amount), mark: TAX_MARK.test(String(it.content || '')) });
  }
  // 과세 표시가 하나라도 있으면 표시된 줄만 과세로, 없으면 세금이 있는 영수증의 모든 줄을 과세로 봅니다.
  const anyMark = items.some(i => i.mark);
  return items.map(({ mark, ...i }) => ({ ...i, taxable: hasTax ? (anyMark ? mark : true) : false }));
}

// 영수증 HST 총액을 과세 라인의 금액 비율로 나눕니다. 반올림 차이는 마지막 과세 라인에 더해 합계를 맞춥니다.
// 반환: 각 라인에 hst가 붙은 새 배열
function allocateTax(items, totalTax) {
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

// Azure 분석 결과(JSON)를 Expense 입력값으로 바꿉니다.
// 반환: { merchant, date, subtotal, tax, total, hstRate, items[], confidence, warnings[] }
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
  if (!date) { date = fallbackDate || ''; warnings.push('날짜를 찾지 못해 당일 날짜를 넣었습니다.'); }

  const items = parseItems(f.Items, tax > 0);
  // 세율은 과세 품목 합계 기준으로 계산합니다. (면세 식료품이 섞인 영수증에서 13%가 6%처럼 보이지 않도록)
  const taxableBase = items.length ? items.filter(i => i.taxable).reduce((s, i) => s + i.amount, 0) : subtotal;
  const hstRate = taxableBase > 0 && tax > 0 ? snapRate(tax / taxableBase * 100) : 0;
  if (items.length) {
    const lineSum = round2(items.reduce((s, i) => s + i.amount, 0));
    if (Math.abs(lineSum - subtotal) > 0.05) warnings.push(`품목 품목 합계(${lineSum.toFixed(2)})가 세전 금액(${round2(subtotal).toFixed(2)})과 다릅니다. 누락된 품목이나 할인 항목이 있는지 확인하세요.`);
  }
  return {
    merchant, date,
    subtotal: round2(subtotal), tax: round2(tax), total: round2(total != null ? total : subtotal + tax),
    hstRate, items, confidence: typeof doc.confidence === 'number' ? doc.confidence : null, warnings
  };
}

// ===== SHARED PARSE END =====


// ---------- 서버 전용 부분 ----------
function publishableKey() {
  try { const keys = JSON.parse(Deno.env.get('SUPABASE_PUBLISHABLE_KEYS') || '{}'); if (keys.default) return keys.default; } catch (_) { }
  return Deno.env.get('SUPABASE_PUBLISHABLE_KEY') || Deno.env.get('SUPABASE_ANON_KEY') || '';
}
function azureConfig() {
  const endpoint = (Deno.env.get('AZURE_DI_ENDPOINT') || '').trim();
  const key = (Deno.env.get('AZURE_DI_KEY') || '').trim();
  if (!endpoint || !key) throw new Error('서버에 Azure 설정이 없습니다. Supabase → Edge Functions → Secrets에 AZURE_DI_ENDPOINT와 AZURE_DI_KEY를 넣어 주세요.');
  return { endpoint: normalizeEndpoint(endpoint), key };
}
// 토론토 기준 당일 날짜 (YYYY-MM-DD)
function localDate(d = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
}
function toBase64(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function analyzeWithAzure(cfg, bytes) {
  if (bytes.length > MAX_UPLOAD_BYTES) throw new Error('사진이 4MB보다 큽니다. (Azure 무료 등급 제한)');
  const url = `${cfg.endpoint}/documentintelligence/documentModels/prebuilt-receipt:analyze?api-version=${API_VERSION}&locale=en-CA`;
  let r;
  for (let attempt = 0; attempt < 3; attempt++) {
    r = await fetch(url, { method: 'POST', headers: { 'Ocp-Apim-Subscription-Key': cfg.key, 'Content-Type': 'application/json' }, body: JSON.stringify({ base64Source: toBase64(bytes) }) });
    if (r.status !== 429) break;
    await sleep(1500); // 무료 등급은 초당 1건
  }
  if (r.status !== 202) {
    const body = await r.text().catch(() => '');
    if (r.status === 401) throw new Error('Azure 키가 올바르지 않습니다. (서버 Secrets의 AZURE_DI_KEY 확인)');
    if (r.status === 403) throw new Error('Azure 사용 한도를 넘었거나 권한이 없습니다. (무료 등급은 월 500페이지)');
    throw new Error(`Azure 오류 HTTP ${r.status}: ${body.slice(0, 200)}`);
  }
  const opUrl = r.headers.get('operation-location');
  if (!opUrl) throw new Error('Azure 응답에 결과 주소가 없습니다.');
  const deadline = Date.now() + 60000;
  while (Date.now() < deadline) {
    await sleep(1100);
    r = await fetch(opUrl, { headers: { 'Ocp-Apim-Subscription-Key': cfg.key } });
    if (r.status === 429) continue;
    if (!r.ok) throw new Error(`Azure 결과 조회 오류 HTTP ${r.status}`);
    const j = await r.json();
    if (j.status === 'succeeded') return j;
    if (j.status === 'failed') throw new Error('Azure가 영수증을 분석하지 못했습니다: ' + ((j.error && j.error.message) || ''));
  }
  throw new Error('Azure 응답 시간이 초과되었습니다.');
}

async function usage(db) {
  const key = `azure_di_usage_${localDate().slice(0, 7)}`;
  const { data } = await db.from('settings').select('value').eq('key', key).maybeSingle();
  return { key, month: localDate().slice(0, 7), count: Number(data && data.value) || 0, limit: FREE_MONTHLY_LIMIT };
}

// 이전에 같은 가맹점으로 저장한 지출명을 찾아 기본값으로 씁니다. (예: H-Mart → 식자재)
async function suggestName(db, merchant) {
  if (!merchant) return '';
  const { data } = await db.from('expenses').select('name').like('note', `%가맹점: ${merchant}%`).order('id', { ascending: false }).limit(1);
  return data && data[0] ? data[0].name : merchant;
}

async function handle(req) {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return json({ ok: false, error: 'POST만 허용합니다.' }, 405);
  const auth = req.headers.get('Authorization') || '';
  if (!/^Bearer\s+\S+/.test(auth)) return json({ ok: false, error: '로그인이 필요합니다.' }, 401);
  const db = createClient(Deno.env.get('SUPABASE_URL'), publishableKey(), { global: { headers: { Authorization: auth } }, auth: { persistSession: false } });
  const { data: u, error: ue } = await db.auth.getUser(auth.replace(/^Bearer\s+/, ''));
  if (ue || !u || !u.user) return json({ ok: false, error: '로그인이 만료되었습니다. 다시 로그인해 주세요.' }, 401);

  let body = {};
  try { body = await req.json(); } catch (_) { }

  if (body.test) {
    try {
      const cfg = azureConfig();
      const r = await fetch(`${cfg.endpoint}/documentintelligence/documentModels/prebuilt-receipt?api-version=${API_VERSION}`, { headers: { 'Ocp-Apim-Subscription-Key': cfg.key } });
      const us = await usage(db);
      if (r.ok) return json({ ok: true, usage: us });
      if (r.status === 401) return json({ ok: false, error: 'Azure 키가 올바르지 않습니다. (AZURE_DI_KEY)', usage: us });
      if (r.status === 404) return json({ ok: false, error: 'Azure 엔드포인트가 올바르지 않습니다. (AZURE_DI_ENDPOINT)', usage: us });
      return json({ ok: false, error: `Azure HTTP ${r.status}`, usage: us });
    } catch (e) { return json({ ok: false, error: e.message }); }
  }

  const draftId = Number(body.draft_id);
  if (!draftId) return json({ ok: false, error: 'draft_id가 필요합니다.' }, 400);
  const { data: draft, error: de } = await db.from('expense_drafts').select('*').eq('id', draftId).maybeSingle();
  if (de) return json({ ok: false, error: de.message }, 500);
  if (!draft) return json({ ok: false, error: '초안을 찾지 못했습니다.' }, 404);
  if (draft.status !== 'pending') return json({ ok: false, error: '이미 처리된 항목입니다.' }, 409);

  try {
    const cfg = azureConfig();
    const us = await usage(db);
    if (us.count >= us.limit) throw new Error(`이번 달 무료 한도(${us.limit}장)를 모두 사용했습니다. 다음 달에 다시 시도하거나 직접 입력하세요.`);
    const { data: file, error: fe } = await db.storage.from('receipts').download(draft.file_rel);
    if (fe || !file) throw new Error('사진을 저장소에서 찾지 못했습니다.');
    const bytes = new Uint8Array(await file.arrayBuffer());
    // 사용량은 여러 기기에서 동시에 늘 수 있으므로 DB 함수로 1을 더합니다.
    await db.rpc('bump_ai_usage', { p_key: us.key });
    const result = await analyzeWithAzure(cfg, bytes);
    const p = parseReceiptResult(result, localDate());
    const upd = {
      merchant: p.merchant, name: await suggestName(db, p.merchant), date: p.date, subtotal: p.subtotal, tax: p.tax, total: p.total,
      hst_rate: p.hstRate, warnings: p.warnings.join('\n'), items_json: JSON.stringify(p.items || []), error: ''
    };
    const { error: ue2 } = await db.from('expense_drafts').update(upd).eq('id', draftId).eq('status', 'pending');
    if (ue2) throw new Error(ue2.message);
    return json({ ok: true, draft_id: draftId, result: p });
  } catch (e) {
    await db.from('expense_drafts').update({ error: e.message }).eq('id', draftId).eq('status', 'pending');
    return json({ ok: false, draft_id: draftId, error: e.message });
  }
}

Deno.serve(async (req) => {
  try { return await handle(req); }
  catch (e) { return json({ ok: false, error: String((e && e.message) || e) }, 500); }
});
