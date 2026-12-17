// 나만의 경영박사: 휴대폰 영수증 앱 (PWA)
// 사진을 찍으면 Supabase 저장소에 올리고, 초안(expense_drafts)을 만든 뒤 서버 함수(analyze-receipt)로 인식합니다.
// 확인 대기 목록은 컴퓨터 앱과 같은 데이터라서 어느 쪽에서든 확인하고 저장할 수 있습니다.
import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.120.1/+esm';
import { round2, allocateTax, taxFromRate, buildSaveParams, localDate, storagePathFor, parseConfigHash, checkConfig, fitSize, esc } from './core.js';

const CFG_KEY = 'gb_cfg';
const BUCKET = 'receipts';
const FN = 'analyze-receipt';
const $ = s => document.querySelector(s);
const app = $('#app');
let sb = null, user = null;
const items = {}; // draftId → 품목 라인 (편집 중인 값)

// ---------- 설정 (QR 코드 또는 직접 입력) ----------
function loadCfg() {
  const fromHash = parseConfigHash(location.hash);
  if (fromHash) {
    localStorage.setItem(CFG_KEY, JSON.stringify(fromHash));
    history.replaceState(null, '', location.pathname + location.search); // 주소창에서 설정 값을 지웁니다.
    return fromHash;
  }
  try { const c = JSON.parse(localStorage.getItem(CFG_KEY) || 'null'); return c && checkConfig(c.url, c.key); } catch (_) { return null; }
}

function showSetup(msg) {
  $('#hdrBtns').classList.add('hidden'); $('#who').textContent = '';
  app.innerHTML = `<div class="card"><h2>처음 설정</h2>
    <div class="msg info">컴퓨터 앱의 <b>Company Info → 📱 휴대폰 앱 연결</b>에서 QR 코드를 띄우고, 휴대폰 카메라로 찍으면 자동으로 설정됩니다.</div>
    ${msg ? `<div class="msg err">${esc(msg)}</div>` : ''}
    <details><summary class="muted">직접 입력하기</summary>
      <label>Supabase 주소</label><input id="cfgUrl" placeholder="https://xxxx.supabase.co" autocapitalize="off">
      <label>Publishable key</label><input id="cfgKey" placeholder="sb_publishable_..." autocapitalize="off">
      <div class="actions"><button id="cfgSave">저장</button></div>
    </details></div>`;
  const b = $('#cfgSave');
  if (b) b.onclick = () => {
    const c = checkConfig($('#cfgUrl').value, $('#cfgKey').value);
    if (!c) return showSetup('주소나 키 형식이 올바르지 않습니다. (secret 키는 넣지 마세요)');
    localStorage.setItem(CFG_KEY, JSON.stringify(c)); start();
  };
}

// ---------- 로그인 ----------
function showLogin(msg) {
  $('#hdrBtns').classList.add('hidden'); $('#who').textContent = '';
  app.innerHTML = `<div class="card"><h2>로그인</h2>
    ${msg ? `<div class="msg err">${esc(msg)}</div>` : ''}
    <label>이메일</label><input id="liEmail" type="email" autocomplete="username" autocapitalize="off">
    <label>비밀번호</label><input id="liPw" type="password" autocomplete="current-password">
    <div class="actions"><button class="green" id="liBtn">로그인</button></div>
    <p class="muted center" style="margin-top:14px"><a href="#" id="resetCfg">연결 설정 다시 하기</a></p></div>`;
  $('#liBtn').onclick = async () => {
    $('#liBtn').disabled = true;
    const { data, error } = await sb.auth.signInWithPassword({ email: $('#liEmail').value.trim(), password: $('#liPw').value });
    if (error) return showLogin(/invalid login/i.test(error.message) ? '이메일 또는 비밀번호가 맞지 않습니다.' : (/fetch/i.test(error.message) ? '인터넷에 연결할 수 없습니다.' : error.message));
    user = data.user; showMain();
  };
  $('#liPw').onkeydown = e => { if (e.key === 'Enter') $('#liBtn').click(); };
  $('#resetCfg').onclick = e => { e.preventDefault(); localStorage.removeItem(CFG_KEY); showSetup(); };
}

// ---------- 메인 화면 ----------
function showMain() {
  $('#hdrBtns').classList.remove('hidden'); $('#who').textContent = user.email || '';
  app.innerHTML = `
    <div class="card">
      <label class="btn green big" for="camIn">📷 영수증 찍기</label>
      <input id="camIn" type="file" accept="image/*" capture="environment" class="hidden">
      <div style="height:8px"></div>
      <label class="btn light big" for="galIn" style="padding:13px;font-size:16px">🖼 앨범에서 고르기 (여러 장)</label>
      <input id="galIn" type="file" accept="image/*" multiple class="hidden">
      <div id="queue" class="queue"></div>
      <div id="usage" class="muted" style="margin-top:8px"></div>
    </div>
    <div style="display:flex;justify-content:space-between;align-items:center;margin:4px 2px 8px">
      <h2 style="margin:0">확인 대기</h2><button class="light" style="padding:7px 12px;font-size:13px" id="btnRefresh">🔄 새로 고침</button></div>
    <div id="drafts"><div class="center muted">불러오는 중...</div></div>`;
  $('#camIn').onchange = e => { uploadFiles([...e.target.files]); e.target.value = ''; };
  $('#galIn').onchange = e => { uploadFiles([...e.target.files]); e.target.value = ''; };
  $('#btnRefresh').onclick = () => renderDrafts();
  renderDrafts(); showUsage();
}

async function showUsage() {
  const { data } = await sb.from('settings').select('value').eq('key', `azure_di_usage_${localDate().slice(0, 7)}`).maybeSingle();
  const el = $('#usage'); if (el) el.textContent = `이번 달 자동 인식 사용: ${Number(data && data.value) || 0} / 500장`;
}

// ---------- 사진 올리기 ----------
// 사진을 줄여서(긴 변 2400px, JPEG) 올립니다. 줄일 수 없는 형식이면 원본을 올립니다.
async function shrink(file) {
  try {
    const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
    const { width, height } = fitSize(bmp.width, bmp.height);
    if (file.size <= 1.5 * 1024 * 1024 && width === bmp.width && /jpe?g$/i.test(file.type)) { bmp.close?.(); return { blob: file, ext: '.jpg' }; }
    const cv = document.createElement('canvas'); cv.width = width; cv.height = height;
    cv.getContext('2d').drawImage(bmp, 0, 0, width, height); bmp.close?.();
    let blob = await new Promise(r => cv.toBlob(r, 'image/jpeg', 0.85));
    if (blob && blob.size > 3.8 * 1024 * 1024) blob = await new Promise(r => cv.toBlob(r, 'image/jpeg', 0.7));
    if (blob) return { blob, ext: '.jpg' };
  } catch (_) { }
  const ext = (file.name.match(/\.[a-z0-9]+$/i) || ['.jpg'])[0].toLowerCase();
  return { blob: file, ext };
}
async function sha1Hex(file) {
  const buf = await crypto.subtle.digest('SHA-1', await file.arrayBuffer());
  return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
}
function qline(name) {
  const d = document.createElement('div'); $('#queue').prepend(d);
  return t => { d.innerHTML = `${esc(name)} · ${t}`; };
}

async function uploadFiles(files) {
  for (const f of files) {
    const name = f.name && !/^image\.\w+$/i.test(f.name) ? f.name : `영수증_${new Date().toTimeString().slice(0, 8).replace(/:/g, '')}`;
    const set = qline(name);
    try {
      set('<span class="spin"></span> 준비 중');
      const hash = await sha1Hex(f);
      const { data: dup } = await sb.from('expense_drafts').select('id').eq('file_hash', hash).maybeSingle();
      if (dup) { set('⚠️ 이미 올린 사진입니다'); continue; }
      const { blob, ext } = await shrink(f);
      set('<span class="spin"></span> 올리는 중');
      const sp = storagePathFor(name.replace(/\.[a-z0-9]+$/i, ''), ext, localDate());
      const up = await sb.storage.from(BUCKET).upload(sp, blob, { contentType: blob.type || 'image/jpeg', upsert: false });
      if (up.error) throw new Error('사진 업로드 실패: ' + up.error.message);
      const ins = await sb.from('expense_drafts').insert({ file_rel: sp, file_hash: hash, source_name: name, date: localDate(), created_by: user.email || '' }).select('id').single();
      if (ins.error) { await sb.storage.from(BUCKET).remove([sp]); throw new Error(/duplicate|unique/i.test(ins.error.message) ? '이미 올린 사진입니다' : ins.error.message); }
      set('<span class="spin"></span> 인식 중');
      const r = await analyze(ins.data.id);
      set(r.ok ? '✅ 인식 완료 · 아래에서 확인 후 저장하세요' : `⚠️ 올렸지만 인식 실패: ${esc(r.error)}`);
    } catch (e) { set(`❌ ${esc(e.message || e)}`); }
    renderDrafts();
  }
  showUsage();
}

// 서버 함수 호출. 함수가 돌려준 { ok, error }를 그대로 씁니다.
async function analyze(draftId) {
  const { data, error } = await sb.functions.invoke(FN, { body: { draft_id: draftId } });
  if (!error) return data || { ok: false, error: '응답 없음' };
  let detail = null; try { detail = await error.context.json(); } catch (_) { }
  if (detail && detail.error) return { ok: false, ...detail };
  const status = error.context && error.context.status;
  const msg = status === 404 ? '서버 함수(analyze-receipt)가 배포되지 않았습니다.' : status === 401 ? '로그인이 만료되었습니다. 다시 로그인하세요.' : (error.message || '서버 함수 오류');
  await sb.from('expense_drafts').update({ error: msg }).eq('id', draftId).eq('status', 'pending');
  return { ok: false, error: msg };
}

// ---------- 확인 대기 목록 ----------
async function renderDrafts() {
  const box = $('#drafts'); if (!box) return;
  const { data, error } = await sb.from('expense_drafts').select('*').eq('status', 'pending').order('id', { ascending: false });
  if (error) { box.innerHTML = `<div class="msg err">${esc(error.message)}</div>`; return; }
  if (!data.length) { box.innerHTML = '<div class="card center muted">확인 대기 중인 영수증이 없습니다.</div>'; return; }
  const urls = {};
  const signed = await sb.storage.from(BUCKET).createSignedUrls(data.map(d => d.file_rel), 600);
  (signed.data || []).forEach(s => { if (s.signedUrl) urls[s.path] = s.signedUrl; });
  box.innerHTML = data.map(d => {
    let it = []; try { it = JSON.parse(d.items_json || '[]') || []; } catch (_) { }
    items[d.id] = it;
    const pending = !d.error && !d.merchant && !d.subtotal && !d.warnings;
    const img = urls[d.file_rel];
    return `<div class="card" id="c${d.id}">
      ${img ? (/\.pdf$/i.test(d.file_rel) ? `<a class="btn light" href="${esc(img)}" target="_blank" rel="noopener">PDF 보기</a>` : `<a href="${esc(img)}" target="_blank" rel="noopener"><img class="thumb" src="${esc(img)}" alt="영수증"></a>`) : ''}
      <div class="muted" style="margin-top:4px">${esc(d.source_name || '')}${d.created_by ? ' · ' + esc(d.created_by) : ''}</div>
      ${d.error ? `<div class="msg err">❌ ${esc(d.error)}<br>직접 입력해서 저장하거나 다시 인식하세요.</div>` : ''}
      ${pending ? '<div class="msg info">⏳ 아직 인식 결과가 없습니다. 잠시 뒤 새로 고침하거나 다시 인식하세요.</div>' : ''}
      ${d.warnings ? `<div class="msg warn">⚠️ ${esc(d.warnings).replace(/\n/g, '<br>⚠️ ')}</div>` : ''}
      <label>Expense 이름 *</label><input id="n${d.id}" value="${esc(d.name || d.merchant || '')}">
      <div class="row"><div><label>날짜 *</label><input type="date" id="dt${d.id}" value="${esc(d.date || localDate())}"></div>
        <div><label>세전 금액</label><input type="number" inputmode="decimal" step="0.01" id="a${d.id}" value="${Number(d.subtotal) || 0}"></div></div>
      <div class="row"><div><label>HST %</label><input type="number" inputmode="decimal" step="0.01" id="r${d.id}" value="${Number(d.hst_rate) || 0}" data-recalc="${d.id}"></div>
        <div><label>HST ($)</label><input type="number" inputmode="decimal" step="0.01" id="t${d.id}" value="${Number(d.tax) || 0}" data-rerender="${d.id}"></div></div>
      <label>품목 (HST 과세 체크된 줄에 HST를 금액 비율로 나눕니다)</label><div id="it${d.id}"></div>
      <label>메모</label><input id="no${d.id}" value="${esc(d.merchant ? '가맹점: ' + d.merchant : '')}">
      <div class="muted" style="margin-top:6px">영수증 합계: <b>$${round2(d.total).toFixed(2)}</b></div>
      <div class="actions"><button class="gray" data-cancel="${d.id}">취소</button><button class="light" data-retry="${d.id}">🔄 다시 인식</button><button class="green" data-save="${d.id}">저장</button></div>
      <div id="m${d.id}"></div></div>`;
  }).join('');
  data.forEach(d => renderItems(d.id));
}

function renderItems(id) {
  const box = $('#it' + id); if (!box) return;
  const list = items[id] || [];
  const al = allocateTax(list, parseFloat($('#t' + id).value) || 0);
  const sum = round2(list.reduce((s, i) => s + (Number(i.amount) || 0), 0));
  const sub = parseFloat($('#a' + id).value) || 0;
  box.innerHTML = `<table><tr><th>품목</th><th style="width:84px">금액</th><th style="width:40px">과세</th><th style="width:56px">HST</th><th style="width:28px"></th></tr>
    ${list.length ? '' : '<tr><td colspan="5" class="muted center">인식된 품목이 없습니다.</td></tr>'}
    ${list.map((it, k) => `<tr>
      <td><input value="${esc(it.description)}" data-f="description" data-id="${id}" data-k="${k}"></td>
      <td><input type="number" inputmode="decimal" step="0.01" value="${Number(it.amount) || 0}" data-f="amount" data-id="${id}" data-k="${k}"></td>
      <td class="center"><input type="checkbox" ${it.taxable ? 'checked' : ''} data-f="taxable" data-id="${id}" data-k="${k}"></td>
      <td>${al[k].hst ? al[k].hst.toFixed(2) : '—'}</td>
      <td><button class="light" style="padding:4px 8px" data-del="${id}" data-k="${k}">✕</button></td></tr>`).join('')}</table>
    <div class="muted" style="display:flex;justify-content:space-between;align-items:center;margin-top:6px">
      <span>라인 합계 $${sum.toFixed(2)}${list.length && Math.abs(sum - sub) > 0.005 ? ` · <span style="color:var(--red)">세전 금액과 $${round2(sum - sub).toFixed(2)} 차이</span> <a href="#" data-uselines="${id}">맞추기</a>` : ''}</span>
      <button class="light" style="padding:5px 10px;font-size:13px" data-add="${id}">+ 줄</button></div>`;
}

// 목록 안의 입력과 버튼 (이벤트 위임)
app.addEventListener('input', e => {
  const t = e.target, id = Number(t.dataset.id || t.dataset.recalc || t.dataset.rerender);
  if (t.dataset.f) {
    const it = (items[id] || [])[Number(t.dataset.k)]; if (!it) return;
    if (t.dataset.f === 'description') it.description = t.value;
    else if (t.dataset.f === 'amount') { it.amount = round2(t.value); if (it.qty) it.unitPrice = round2(it.amount / it.qty); renderItemsKeepFocus(id, t); }
  } else if (t.dataset.recalc) {
    $('#t' + id).value = taxFromRate(items[id] || [], $('#a' + id).value, t.value).toFixed(2); renderItems(id);
  } else if (t.dataset.rerender) renderItems(id);
});
// 금액을 입력하는 동안 표를 다시 그려도 커서가 사라지지 않게 합니다.
function renderItemsKeepFocus(id, t) {
  const k = t.dataset.k, pos = t.selectionStart;
  renderItems(id);
  const n = document.querySelector(`#it${id} input[data-f="amount"][data-k="${k}"]`);
  if (n) { n.focus(); try { n.setSelectionRange(pos, pos); } catch (_) { } }
}
app.addEventListener('change', e => {
  const t = e.target;
  if (t.dataset.f === 'taxable') { const it = (items[t.dataset.id] || [])[Number(t.dataset.k)]; if (it) { it.taxable = t.checked; renderItems(Number(t.dataset.id)); } }
});
app.addEventListener('click', async e => {
  const t = e.target.closest('[data-save],[data-cancel],[data-retry],[data-del],[data-add],[data-uselines]'); if (!t) return;
  e.preventDefault();
  if (t.dataset.del) { (items[t.dataset.del] || []).splice(Number(t.dataset.k), 1); return renderItems(Number(t.dataset.del)); }
  if (t.dataset.add) { const id = Number(t.dataset.add); (items[id] = items[id] || []).push({ description: '', qty: 1, unitPrice: 0, amount: 0, taxable: (parseFloat($('#t' + id).value) || 0) > 0 }); return renderItems(id); }
  if (t.dataset.uselines) { const id = Number(t.dataset.uselines); $('#a' + id).value = round2((items[id] || []).reduce((s, i) => s + (Number(i.amount) || 0), 0)).toFixed(2); return renderItems(id); }
  const id = Number(t.dataset.save || t.dataset.cancel || t.dataset.retry);
  const msg = h => { const m = $('#m' + id); if (m) m.innerHTML = h; };
  t.disabled = true;
  try {
    if (t.dataset.save) {
      const p = buildSaveParams(id, { name: $('#n' + id).value, date: $('#dt' + id).value, amount: $('#a' + id).value, hstRate: $('#r' + id).value, tax: $('#t' + id).value, note: $('#no' + id).value, items: items[id] || [] });
      if (!p.p_name) throw new Error('Expense 이름을 입력하세요.');
      if (!p.p_date) throw new Error('날짜를 입력하세요.');
      const { error } = await sb.rpc('save_receipt_draft', p);
      if (error) throw new Error(error.message);
      $('#c' + id).innerHTML = `<div class="msg ok">✅ 저장했습니다: ${esc(p.p_name)} · $${(p.p_amount + p.p_tax).toFixed(2)}</div>`;
      setTimeout(renderDrafts, 1500);
    } else if (t.dataset.cancel) {
      if (!confirm('이 영수증 가져오기를 취소할까요?\n올린 사진과 인식 결과를 지웁니다.')) { t.disabled = false; return; }
      const { data: d } = await sb.from('expense_drafts').select('file_rel').eq('id', id).eq('status', 'pending').maybeSingle();
      const { error } = await sb.from('expense_drafts').delete().eq('id', id).eq('status', 'pending');
      if (error) throw new Error(error.message);
      if (d) await sb.storage.from(BUCKET).remove([d.file_rel]);
      renderDrafts();
    } else if (t.dataset.retry) {
      msg('<div class="msg info"><span class="spin"></span> 다시 인식하는 중...</div>');
      const r = await analyze(id);
      if (!r.ok) throw new Error(r.error);
      renderDrafts(); showUsage();
    }
  } catch (err) { msg(`<div class="msg err">❌ ${esc(err.message || err)}</div>`); t.disabled = false; }
});

// ---------- 시작 ----------
async function start() {
  const cfg = loadCfg();
  if (!cfg) return showSetup();
  sb = createClient(cfg.url, cfg.key, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false } });
  $('#btnLogout').onclick = async () => { if (!confirm('로그아웃할까요?')) return; await sb.auth.signOut(); user = null; showLogin(); };
  const { data } = await sb.auth.getSession();
  if (!data.session) return showLogin();
  user = data.session.user; showMain();
}
if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => { });
window.addEventListener('hashchange', () => { if (parseConfigHash(location.hash)) start(); });
start();
