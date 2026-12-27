// 나만의 경영박사: 휴대폰 영수증 앱 (PWA)
// 사진을 찍으면 Supabase 저장소에 올리고, 초안(expense_drafts)을 만든 뒤 서버 함수(analyze-receipt)로 인식합니다.
// 확인 대기 목록은 컴퓨터 앱과 같은 데이터라서 어디서나 확인하고 저장할 수 있습니다.
import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.120.1/+esm';
import { showOrders, stopOrders } from './orders.js';
import { round2, taxFromRate, buildSaveParams, EXP_CATS, makeSuggester, localDate, storagePathFor, parseConfigHash, checkConfig, fitSize, stitchLayout, esc, pageOf, pagerHtml } from './core.js';

const CFG_KEY = 'gb_cfg';
const BUCKET = 'receipts';
const FN = 'analyze-receipt';
const $ = s => document.querySelector(s);
const app = $('#app');
let sb = null, sbKey = '', user = null;
const items = {}; // draftId → 품목 라인 (편집 중인 값)

// ---------- 설정 (QR 코드 또는 직접 입력) ----------
function loadCfg() {
  const fromHash = parseConfigHash(location.hash);
  if (fromHash) {
    localStorage.setItem(CFG_KEY, JSON.stringify(fromHash));
    history.replaceState(null, '', location.pathname + location.search); // 주소창에서 설정 값을 삭제합니다.
    return fromHash;
  }
  try { const c = JSON.parse(localStorage.getItem(CFG_KEY) || 'null'); return c && checkConfig(c.url, c.key); } catch (_) { return null; }
}
// 앱에 미리 넣어 둔 연결 정보(connection.json). 있으면 QR 코드 없이 바로 로그인합니다.
async function bundledCfg() {
  try { const r = await fetch('./connection.json'); if (!r.ok) return null; const o = await r.json(); return checkConfig(o.supabaseUrl, o.publishableKey); } catch (_) { return null; }
}

function showSetup(msg) {
  hideTabs();
  $('#hdrBtns').classList.add('hidden'); $('#who').textContent = '';
  app.innerHTML = `<div class="card"><h2>처음 설정</h2>
    <div class="msg info">컴퓨터 앱의 <b>회사 정보 → 휴대폰 앱 연결</b>에서 QR 코드를 띄우고, 휴대폰 카메라로 촬영하면 자동으로 설정됩니다.</div>
    ${msg ? `<div class="msg err">${esc(msg)}</div>` : ''}
    <details><summary class="muted">직접 입력하기</summary>
      <label>Supabase 주소</label><input id="cfgUrl" placeholder="https://xxxx.supabase.co" autocapitalize="off">
      <label>Publishable key</label><input id="cfgKey" placeholder="sb_publishable_..." autocapitalize="off">
      <div class="actions"><button id="cfgSave">저장</button></div>
    </details></div>`;
  const b = $('#cfgSave');
  if (b) b.onclick = () => {
    const c = checkConfig($('#cfgUrl').value, $('#cfgKey').value);
    if (!c) return showSetup('주소나 키 형식이 올바르지 않습니다. (secret 키는 입력하지 마세요)');
    localStorage.setItem(CFG_KEY, JSON.stringify(c)); start();
  };
}

// ---------- 로그인 ----------
function showLogin(msg) {
  hideTabs();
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
let longParts = []; // 긴 영수증: 위에서부터 차례로 찍은 사진들

// 아래쪽 탭: 배달 / 새 주문 / 미수금 / 재고 / 영수증 (마지막으로 쓴 탭을 기억합니다. 새 주문은 입력 화면이라서 기억하지 않습니다)
const TAB_KEY = 'gb_tab', TABS = ['orders', 'new', 'unpaid', 'stock', 'receipts'];
// 입력하다가 다른 탭을 누르면 먼저 물어봅니다. 저장하고 이동할 때는 묻지 않습니다. (버튼은 showMain을 바로 부릅니다)
document.addEventListener('input', e => { const t = e.target; if (t.closest && t.closest('#app') && t.type !== 'checkbox' && t.type !== 'search') t.dataset.dirty = '1'; }, true);
const okToLeave = () => ![...app.querySelectorAll('[data-dirty]')].some(x => x.offsetParent !== null) || confirm('저장하지 않은 내용이 있습니다. 저장하지 않고 이동하시겠습니까?');
window.addEventListener('beforeunload', e => { if ([...app.querySelectorAll('[data-dirty]')].some(x => x.offsetParent !== null)) e.preventDefault(); });
function showMain(tab) {
  $('#hdrBtns').classList.remove('hidden'); $('#who').textContent = user.email || '';
  if (!tab) { try { tab = localStorage.getItem(TAB_KEY); } catch (_) { } }
  if (!TABS.includes(tab)) tab = 'orders';
  if (tab !== 'new') { try { localStorage.setItem(TAB_KEY, tab); } catch (_) { } }
  document.body.classList.add('has-tabs');
  const tabs = $('#tabs'); tabs.classList.remove('hidden');
  tabs.querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.tab === tab));
  tabs.onclick = e => { const b = e.target.closest('[data-tab]'); if (b && okToLeave()) showMain(b.dataset.tab); };
  $('#title').textContent = { orders: '배달', new: '새 주문', unpaid: '미수금', stock: '재고', receipts: '영수증' }[tab];
  $('#stats').classList.add('hidden');
  window.scrollTo(0, 0);
  if (tab !== 'receipts') {
    stopRealtime();
    showOrders({ sb, app, markWrite, recentWrite: () => Date.now() - lastWrite < 3000, goTab: showMain, okToLeave }, tab);
    return;
  }
  stopOrders();
  showReceipts();
}
function hideTabs() { $('#title').textContent = '나만의 경영박사'; $('#stats').classList.add('hidden'); document.body.classList.remove('has-tabs'); const t = $('#tabs'); if (t) t.classList.add('hidden'); stopOrders(); }

function showReceipts() {
  longParts = [];
  app.innerHTML = `
    <div class="card">
      <label class="btn green big" for="camIn">영수증 촬영</label>
      <input id="camIn" type="file" accept="image/*" capture="environment" class="hidden">
      <div style="height:8px"></div>
      <div class="row">
        <div><label class="btn light big" for="galIn" style="padding:13px;font-size:15px">앨범에서 선택</label></div>
        <div><button class="light big" id="btnLong" style="padding:13px;font-size:15px">긴 영수증</button></div>
      </div>
      <input id="galIn" type="file" accept="image/*" multiple class="hidden">
      <div id="longBox" class="hidden"></div>
      <div id="queue" class="queue"></div>
      <div id="usage" class="muted" style="margin-top:8px"></div>
    </div>
    <div style="display:flex;justify-content:space-between;align-items:center;margin:4px 2px 8px">
      <h2 style="margin:0">확인 대기</h2><button class="light" style="padding:7px 12px;font-size:13px" id="btnRefresh">새로 고침</button></div>
    <div id="drafts"><div class="center muted">불러오는 중...</div></div>`;
  $('#camIn').onchange = e => { uploadEach([...e.target.files]); e.target.value = ''; };
  $('#galIn').onchange = e => { uploadEach([...e.target.files]); e.target.value = ''; };
  $('#btnLong').onclick = () => { longParts = []; renderLong(); };
  $('#btnRefresh').onclick = () => renderDrafts();
  renderDrafts(); showUsage(); startRealtime();
}

// ---------- 실시간 반영 ----------
// 컴퓨터나 다른 휴대폰에서 영수증을 올리거나 저장·취소하면 목록을 바로 새로 고칩니다.
// 이 휴대폰이 방금 바꾼 것의 알림은 무시하고, 입력 중이면 안내만 띄웁니다.
let draftPg = 1; // 확인 대기 영수증은 10장씩 표시합니다.
let rtChannel = null, lastWrite = 0, rtTimer = null;
const markWrite = () => { lastWrite = Date.now(); };
function startRealtime() {
  if (rtChannel) return;
  rtChannel = sb.channel('gb-drafts').on('postgres_changes', { event: '*', schema: 'public', table: 'expense_drafts' }, () => {
    if (Date.now() - lastWrite < 3000) return;
    clearTimeout(rtTimer);
    rtTimer = setTimeout(() => {
      const a = document.activeElement;
      if (a && a.closest && a.closest('#drafts') && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName)) {
        const box = $('#drafts'); if (!box || $('#rtNote')) return;
        box.insertAdjacentHTML('afterbegin', '<div class="msg info" id="rtNote">다른 기기에서 변경된 내용이 있습니다. <a href="#" id="rtGo">새로 고침</a></div>');
        $('#rtGo').onclick = e => { e.preventDefault(); renderDrafts(); };
        return;
      }
      renderDrafts();
    }, 1000);
  }).subscribe();
}
async function stopRealtime() { if (rtChannel) { try { await sb.removeChannel(rtChannel); } catch (_) { } rtChannel = null; } }

async function showUsage() {
  const { data } = await sb.from('settings').select('value').eq('key', `azure_di_usage_${localDate().slice(0, 7)}`).maybeSingle();
  const el = $('#usage'); if (el) el.textContent = `이번 달 자동 인식 사용: ${Number(data && data.value) || 0} / 500장`;
}

// ---------- 긴 영수증 (여러 장 이어 찍기) ----------
function renderLong() {
  const box = $('#longBox'); if (!box) return;
  box.classList.remove('hidden');
  box.innerHTML = `<div class="msg info" style="margin-top:12px"><b>긴 영수증</b><br>영수증 <b>맨 위부터 아래로</b> 차례대로 촬영하세요. 앞 사진과 <b>겹치는 줄이 없게</b> 촬영해야 품목이 중복 인식되지 않습니다. 촬영을 마치면 한 장으로 합쳐 업로드합니다.</div>
    ${longParts.map((f, k) => `<div class="queue"><div style="display:flex;justify-content:space-between;align-items:center">${k + 1}번째 부분 · ${esc(f.name || '사진')} <button class="light" style="padding:4px 10px;font-size:13px" data-longdel="${k}">×</button></div></div>`).join('')}
    <div class="row" style="margin-top:8px">
      <div><label class="btn green" for="longCam" style="width:100%">${longParts.length ? '다음 부분 촬영' : '첫 부분 촬영'}</label></div>
      <div><label class="btn light" for="longGal" style="width:100%">앨범에서 추가</label></div>
    </div>
    <input id="longCam" type="file" accept="image/*" capture="environment" class="hidden">
    <input id="longGal" type="file" accept="image/*" multiple class="hidden">
    <div class="actions"><button class="gray" id="longCancel">취소</button><button id="longDone" ${longParts.length >= 2 ? '' : 'disabled'}>촬영 완료 (${longParts.length}장 합쳐서 올리기)</button></div>`;
  $('#longCam').onchange = e => { longParts.push(...e.target.files); renderLong(); };
  $('#longGal').onchange = e => { longParts.push(...e.target.files); renderLong(); };
  $('#longCancel').onclick = () => { longParts = []; box.classList.add('hidden'); box.innerHTML = ''; };
  $('#longDone').onclick = async () => {
    const files = longParts; longParts = []; box.classList.add('hidden'); box.innerHTML = '';
    const set = qline(`긴 영수증 (${files.length}장)`);
    try {
      set('<span class="spin"></span> 사진을 이어 붙이는 중');
      const blob = await stitch(files);
      await uploadOne({ blob, ext: '.jpg', hash: await sha1Hex(new Blob(files)), name: `긴영수증_${files.length}장`, sourceName: `${files[0].name || '사진'} 외 ${files.length - 1}장 (긴 영수증)` }, set);
    } catch (e) { set(`${esc(e.message || e)}`); }
    renderDrafts(); showUsage();
  };
}
app.addEventListener('click', e => {
  const t = e.target.closest('[data-longdel]'); if (!t) return;
  longParts.splice(Number(t.dataset.longdel), 1); renderLong();
});

// 여러 장을 위에서부터 같은 폭으로 이어 붙여 JPEG 한 장으로 만듭니다.
async function stitch(files) {
  const bmps = [];
  try {
    for (const f of files) bmps.push(await createImageBitmap(f, { imageOrientation: 'from-image' }));
  } catch (_) { bmps.forEach(b => b.close?.()); throw new Error('사진을 읽지 못했습니다. 카메라로 다시 촬영하세요.'); }
  const L = stitchLayout(bmps.map(b => ({ width: b.width, height: b.height })));
  const cv = document.createElement('canvas'); cv.width = L.width; cv.height = L.height;
  const g = cv.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, L.width, L.height);
  bmps.forEach((b, k) => { g.drawImage(b, 0, L.rects[k].y, L.width, L.rects[k].height); b.close?.(); });
  return toJpeg(cv);
}
// JPEG로 저장하되 Azure 무료 등급 한도(4MB)보다 작게 만듭니다.
async function toJpeg(cv) {
  let q = 0.8, blob = await new Promise(r => cv.toBlob(r, 'image/jpeg', q));
  while (blob && blob.size > 3.8 * 1024 * 1024 && q > 0.4) { q -= 0.15; blob = await new Promise(r => cv.toBlob(r, 'image/jpeg', q)); }
  if (!blob) throw new Error('사진을 만들지 못했습니다.');
  return blob;
}

// ---------- 사진 첨부 ----------
// 사진을 줄여서(짧은 변 1200px, JPEG) 올립니다. 줄일 수 없는 형식이면 원본을 올립니다.
async function shrink(file) {
  try {
    const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
    const { width, height } = fitSize(bmp.width, bmp.height);
    if (file.size <= 600 * 1024 && width === bmp.width && /jpe?g$/i.test(file.type)) { bmp.close?.(); return { blob: file, ext: '.jpg' }; }
    const cv = document.createElement('canvas'); cv.width = width; cv.height = height;
    cv.getContext('2d').drawImage(bmp, 0, 0, width, height); bmp.close?.();
    return { blob: await toJpeg(cv), ext: '.jpg' };
  } catch (_) { }
  const ext = (file.name.match(/\.[a-z0-9]+$/i) || ['.jpg'])[0].toLowerCase();
  return { blob: file, ext };
}
async function sha1Hex(blob) {
  const buf = await crypto.subtle.digest('SHA-1', await blob.arrayBuffer());
  return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
}
function qline(name) {
  const d = document.createElement('div'); $('#queue').prepend(d);
  return t => { d.innerHTML = `${esc(name)} · ${t}`; };
}

// 사진마다 영수증 1건으로 올립니다.
async function uploadEach(files) {
  for (const f of files) {
    const name = f.name && !/^image\.\w+$/i.test(f.name) ? f.name : `영수증_${new Date().toTimeString().slice(0, 8).replace(/:/g, '')}`;
    const set = qline(name);
    try {
      set('<span class="spin"></span> 준비 중');
      const hash = await sha1Hex(f);
      const { blob, ext } = await shrink(f);
      await uploadOne({ blob, ext, hash, name: name.replace(/\.[a-z0-9]+$/i, ''), sourceName: name }, set);
    } catch (e) { set(`${esc(e.message || e)}`); }
    renderDrafts();
  }
  showUsage();
}

// 영수증 1건: 같은 사진인지 확인 → 저장소에 올리기 → 초안 만들기 → 서버 함수로 인식
async function uploadOne({ blob, ext, hash, name, sourceName }, set) {
  const { data: dup } = await sb.from('expense_drafts').select('id').eq('file_hash', hash).maybeSingle();
  if (dup) { set('이미 등록된 사진입니다'); return; }
  set('<span class="spin"></span> 올리는 중');
  const sp = storagePathFor(name, ext, localDate());
  markWrite();
  const up = await sb.storage.from(BUCKET).upload(sp, blob, { contentType: blob.type || 'image/jpeg', upsert: false });
  if (up.error) throw new Error('사진 업로드 실패: ' + up.error.message);
  const ins = await sb.from('expense_drafts').insert({ file_rel: sp, file_hash: hash, source_name: sourceName, date: localDate(), created_by: user.email || '' }).select('id').single();
  if (ins.error) { await sb.storage.from(BUCKET).remove([sp]); throw new Error(/duplicate|unique/i.test(ins.error.message) ? '이미 등록된 사진입니다' : ins.error.message); }
  set('<span class="spin"></span> 인식 중');
  const r = await analyze(ins.data.id);
  set(r.ok ? '인식 완료 · 아래에서 확인 후 저장하세요' : `업로드 완료, 인식 실패: ${esc(r.error)}`);
}

// 서버 함수 호출. 함수가 돌려준 { ok, error }를 그대로 씁니다.
async function analyze(draftId) {
  markWrite();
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
  const { data: allDrafts, error } = await sb.from('expense_drafts').select('*').eq('status', 'pending').order('id', { ascending: false });
  if (error) { box.innerHTML = `<div class="msg err">${esc(error.message)}</div>`; return; }
  const { cur, rows: data } = pageOf(allDrafts, draftPg, 10); draftPg = cur;
  if (!data.length) { box.innerHTML = '<div class="card center muted">확인 대기 중인 영수증이 없습니다.</div>'; return; }
  // 비슷한 가게의 기존 지출로 지출명과 항목을 미리 채웁니다. (예: 'H MART #123'은 'H Mart'와 같은 가게)
  const cr = await sb.from('expenses').select('name,note,category').order('id', { ascending: false }).limit(2000);
  const sug = makeSuggester(cr.data);
  const nameOf = d => { const n = d.name || d.merchant || ''; if (n && n !== d.merchant) return n; return sug({ merchant: d.merchant }).name || n; };
  const catOf = d => sug({ name: nameOf(d), merchant: d.merchant }).category;
  const catOpts = sel => '<option value="">비용 항목 선택 (미분류)</option>' + EXP_CATS.map(e => `<option value="${e[0]}"${e[0] === sel ? ' selected' : ''}>${e[0]} ${esc(e[1])}</option>`).join('');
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
      ${d.error ? `<div class="msg err">${esc(d.error)}<br>직접 입력해서 저장하거나 다시 인식하세요.</div>` : ''}
      ${pending ? '<div class="msg info">아직 인식 결과가 없습니다. 잠시 뒤 새로 고침하거나 다시 인식하세요.</div>' : ''}
      ${d.warnings ? `<div class="msg warn">${esc(d.warnings).replace(/\n/g, '<br>')}</div>` : ''}
      <label>지출명 *</label><input id="n${d.id}" value="${esc(nameOf(d))}">
      <label>비용 항목 (T2125)</label><select id="cat${d.id}">${catOpts(catOf(d))}</select>
      <div class="row"><div><label>날짜 *</label><input type="date" max="9999-12-31" id="dt${d.id}" value="${esc(d.date || localDate())}"></div>
        <div><label>세전 금액</label><input type="number" inputmode="decimal" step="0.01" id="a${d.id}" value="${Number(d.subtotal) || 0}" data-sum="${d.id}"></div></div>
      <div class="row"><div><label>HST %</label><input type="number" inputmode="decimal" step="0.01" id="r${d.id}" value="${Number(d.hst_rate) || 0}" data-recalc="${d.id}"></div>
        <div><label>HST ($)</label><input type="number" inputmode="decimal" step="0.01" id="t${d.id}" value="${Number(d.tax) || 0}" data-sum="${d.id}"></div></div>
      <div style="margin-top:8px;font-size:.92em">합계 <b id="s${d.id}"></b> <span id="sc${d.id}" data-receipt="${Number(d.total) || 0}"></span></div>
      <details style="margin-top:8px"><summary class="muted">품목 ${it.length}줄 (기록용, 세금 계산에 미반영)</summary><div id="it${d.id}"></div></details>
      <label>메모</label><input id="no${d.id}" value="${esc(d.merchant ? '가맹점: ' + d.merchant : '')}">
      <div class="actions"><button class="gray" data-cancel="${d.id}">취소</button><button class="light" data-retry="${d.id}">다시 인식</button><button class="green" data-save="${d.id}">저장</button></div>
      <div id="m${d.id}"></div></div>`;
  }).join('');
  data.forEach(d => { renderItems(d.id); renderSum(d.id); });
  if (allDrafts.length > 10) { box.insertAdjacentHTML('beforeend', pagerHtml(allDrafts.length, cur, 10)); box.querySelectorAll('[data-act=pg]').forEach(b => { b.onclick = () => { draftPg = Number(b.dataset.n); renderDrafts(); box.scrollIntoView(); }; }); }
}

// 세전 금액 + HST가 영수증 합계와 같은지 표시합니다.
function renderSum(id) {
  const a = parseFloat($('#a' + id).value) || 0, t = parseFloat($('#t' + id).value) || 0;
  const sum = round2(a + t), el = $('#sc' + id), rt = Number(el.dataset.receipt) || 0;
  $('#s' + id).textContent = '$' + sum.toFixed(2);
  el.innerHTML = !rt ? '' : (Math.abs(sum - rt) < 0.015 ? '<span style="color:var(--green)">✓ 영수증 합계와 같음</span>' : `<span style="color:var(--red)">영수증 합계 $${rt.toFixed(2)}와 $${round2(sum - rt).toFixed(2)} 차이</span>`);
}

function renderItems(id) {
  const box = $('#it' + id); if (!box) return;
  const list = items[id] || [];
  const num = (it, k, f, l) => `<label>${l}<input type="number" inputmode="decimal" step="any" value="${Number(it[f]) || 0}" data-f="${f}" data-id="${id}" data-k="${k}"></label>`;
  box.innerHTML = (list.length ? '' : '<div class="muted center">인식된 품목이 없습니다.</div>') + list.map((it, k) => `<div class="ritem">
      <div class="rtop"><input aria-label="품목" value="${esc(it.description)}" data-f="description" data-id="${id}" data-k="${k}"><button class="light mini" data-del="${id}" data-k="${k}" aria-label="품목 삭제">×</button></div>
      <div class="rnum">${num(it, k, 'qty', '수량')}${num(it, k, 'unitPrice', '단가 ($)')}${num(it, k, 'amount', '금액 ($)')}</div></div>`).join('')
    + `<div class="muted" style="display:flex;justify-content:space-between;align-items:center;margin-top:6px"><span id="itSum${id}"></span><button class="light mini" data-add="${id}">+ 품목 추가</button></div>`;
  renderItemSum(id);
}
// 품목 합계와 세전 금액을 비교합니다. 다르면 품목 합계로 바꿀 수 있습니다.
function renderItemSum(id) {
  const el = $('#itSum' + id); if (!el) return;
  const sum = round2((items[id] || []).reduce((s, i) => s + (Number(i.amount) || 0), 0)), diff = round2(sum - (parseFloat($('#a' + id).value) || 0));
  el.innerHTML = `품목 합계 $${sum.toFixed(2)}${(items[id] || []).length && Math.abs(diff) > 0.005 ? ` <button class="light mini" data-usesum="${id}">세전 금액에 반영</button>` : ''}`;
}

// 목록 안의 입력과 버튼 (이벤트 위임)
app.addEventListener('input', e => {
  const t = e.target;
  if (t.dataset.f) {
    const it = (items[t.dataset.id] || [])[Number(t.dataset.k)]; if (!it) return;
    if (t.dataset.f === 'description') it.description = t.value;
    else {
      // 수량이나 단가를 바꾸면 금액을, 금액을 바꾸면 단가를 다시 계산합니다.
      const f = t.dataset.f, box = t.closest('.ritem'), put = (k, v) => { it[k] = v; box.querySelector(`[data-f=${k}]`).value = v; };
      it[f] = f === 'qty' ? Math.round((parseFloat(t.value) || 0) * 1000) / 1000 : round2(t.value);
      if (f === 'amount') { if (it.qty) put('unitPrice', round2(it.amount / it.qty)); } else put('amount', round2((Number(it.qty) || 0) * (Number(it.unitPrice) || 0)));
      renderItemSum(t.dataset.id);
    }
  } else if (t.dataset.recalc) {
    const id = t.dataset.recalc;
    $('#t' + id).value = taxFromRate($('#a' + id).value, t.value).toFixed(2); renderSum(id);
  } else if (t.dataset.sum) { renderSum(t.dataset.sum); renderItemSum(t.dataset.sum); }
});
app.addEventListener('click', async e => {
  const t = e.target.closest('[data-usesum],[data-save],[data-cancel],[data-retry],[data-del],[data-add]'); if (!t) return;
  e.preventDefault();
  if (t.dataset.usesum) { const k = t.dataset.usesum; $('#a' + k).value = round2(items[k].reduce((s, i) => s + (Number(i.amount) || 0), 0)).toFixed(2); renderSum(k); return renderItemSum(k); }
  if (t.dataset.save || t.dataset.cancel || t.dataset.retry) markWrite();
  if (t.dataset.del) { (items[t.dataset.del] || []).splice(Number(t.dataset.k), 1); return renderItems(Number(t.dataset.del)); }
  if (t.dataset.add) { const id = Number(t.dataset.add); (items[id] = items[id] || []).push({ description: '', qty: 1, unitPrice: 0, amount: 0 }); return renderItems(id); }
  const id = Number(t.dataset.save || t.dataset.cancel || t.dataset.retry);
  const msg = h => { const m = $('#m' + id); if (m) m.innerHTML = h; };
  t.disabled = true;
  try {
    if (t.dataset.save) {
      const p = buildSaveParams(id, { name: $('#n' + id).value, date: $('#dt' + id).value, amount: $('#a' + id).value, hstRate: $('#r' + id).value, tax: $('#t' + id).value, note: $('#no' + id).value, category: $('#cat' + id).value, items: items[id] || [] });
      if (!p.p_name) throw new Error('지출명을 입력하세요.');
      if (!p.p_date) throw new Error('날짜를 입력하세요.');
      const { error } = await sb.rpc('save_receipt_draft', p);
      if (error) throw new Error(error.message);
      $('#c' + id).innerHTML = `<div class="msg ok">저장했습니다: ${esc(p.p_name)} · $${(p.p_amount + p.p_tax).toFixed(2)}</div>`;
      setTimeout(renderDrafts, 1500);
    } else if (t.dataset.cancel) {
      if (!confirm('이 영수증 가져오기를 취소하시겠습니까?\n등록한 사진과 인식 결과를 삭제합니다.')) { t.disabled = false; return; }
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
  } catch (err) { msg(`<div class="msg err">${esc(err.message || err)}</div>`); t.disabled = false; }
});

// ---------- 시작 ----------
async function start() {
  const cfg = loadCfg() || await bundledCfg();
  if (!cfg) return showSetup();
  // 같은 연결 정보로 다시 시작하면 만들어 둔 연결을 다시 씁니다. (연결을 두 번 만들지 않도록)
  if (!sb || sbKey !== cfg.url + '|' + cfg.key) {
    sb = createClient(cfg.url, cfg.key, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false } });
    sbKey = cfg.url + '|' + cfg.key;
  }
  $('#btnLogout').onclick = async () => { if (!confirm('로그아웃하시겠습니까?')) return; await stopRealtime(); await stopOrders(); await sb.auth.signOut(); user = null; showLogin(); };
  const { data } = await sb.auth.getSession();
  if (!data.session) return showLogin();
  user = data.session.user; showMain();
}
if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => { });
window.addEventListener('hashchange', () => { if (parseConfigHash(location.hash)) start(); });
start();
