// 주문, 입금, 재고, 거래처, 지출처럼 여러 단계로 저장하는 작업입니다. 실제 저장은 DB 함수가 한 트랜잭션으로 처리합니다. (supabase/setup.sql)
// 중간에 오류가 나면 전체가 취소되므로, 품목이 빠진 PO나 금액이 맞지 않는 결제 상태가 남지 않습니다.
// db는 electron/db.js의 Db (query/one/run/tx). Electron에 의존하지 않으므로 tests에서 PGlite로 검사합니다.

// 동시 수정 확인: 창을 열 때 읽은 row_version과 지금 DB의 값이 다르면 저장하지 않습니다.
const CONFLICT_MSG = '다른 사용자 또는 기기에서 이 항목을 먼저 변경했습니다. 창을 닫고 다시 열어 변경 내용을 확인한 뒤 저장하세요.';

// 소수 계산 오차(예: 1.005가 1.00499…로 저장됨) 때문에 DB와 1센트 어긋나지 않도록 아주 작은 값을 더해 반올림합니다.
const round2 = n => { const v = Number(n) || 0; return Math.sign(v) * Math.round(Math.abs(v) * 100 + 1e-6) / 100; };

const isTaxable = it => it.taxable == null || it.taxable === '' || Number(it.taxable) !== 0;
// 품목과 할인, 세율로 금액을 계산합니다. 화면이 보낸 합계는 믿지 않고 여기서 다시 계산합니다.
// taxable이 0인 품목(예: 김치)에는 HST를 붙이지 않습니다. 할인은 품목 금액에 비례해서 나눕니다. (DB의 hst_of와 같은 규칙)
// 배달비(fee)의 HST도 과세 품목의 비율을 따릅니다. (김치만 있으면 0)
function calcTotals(items, discount, discountType, hstRate, fee = 0) {
  fee = round2(fee);
  // 줄마다 반올림한 금액을 더합니다. (인보이스에 찍히는 줄 금액의 합과 같아지도록)
  const sub = round2(items.reduce((s, it) => s + round2(it.qty * it.price), 0));
  const disc = discountType === '%' ? round2(sub * discount / 100) : round2(discount);
  const net = round2(sub - disc);
  const taxSub = round2(items.reduce((s, it) => s + (isTaxable(it) ? round2(it.qty * it.price) : 0), 0));
  const hst = sub ? round2(round2(taxSub - (disc - fee) * taxSub / sub) * hstRate / 100) : 0;
  return { subtotal: sub, discountAmount: disc, net, fee, hst, total: round2(net + fee + hst) };
}

// 결제 기록 합계로 결제 상태를 다시 계산합니다. 사용자가 Cancelled로 지정한 주문은 그대로 둡니다.
// 계산은 DB 함수 recalc_payment가 합니다. (휴대폰 앱의 배달 · 입금 탭과 같은 규칙)
const jsonOf = v => (typeof v === 'string' ? JSON.parse(v) : v);
// 수량은 소수 셋째 자리까지 (예: 0.5kg, 1.25인분)
const roundQty = q => Math.round((parseFloat(q) || 0) * 1000) / 1000;

function normalizeItems(items) {
  return (items || [])
    .map(it => ({ catId: Number(it.catId) || null, name: String(it.name || ''), unit: String(it.unit || '').trim(), qty: roundQty(it.qty), price: Math.round((Number(it.price) || 0) * 10000) / 10000, taxable: isTaxable(it) ? 1 : 0 }))
    .filter(it => (it.catId || it.name) && it.qty > 0); // 삭제된 제품은 이름만 남아 있습니다.
}

// PO 저장 (id가 있으면 수정, 없으면 새로 만듦). 반환: { ok, id, ...금액 }
async function savePO(db, data) {
  const items = normalizeItems(data.items);
  if (!data.customerId) throw new Error('거래처를 선택하세요.');
  if (!data.orderDate) throw new Error('주문일을 입력하세요.');
  if (!items.length) throw new Error('품목을 1개 이상 입력하세요.');
  const discount = Number(data.discount) || 0;
  const discountType = data.discountType === '%' ? '%' : '$';
  const hstR = Number(data.hstRate) || 0;
  if (discount < 0) throw new Error('할인은 0 이상이어야 합니다.');
  if (hstR < 0) throw new Error('HST는 0 이상이어야 합니다.');
  if (items.some(it => it.price < 0)) throw new Error('단가는 0 이상이어야 합니다.');
  const deliveryFee = round2(data.deliveryFee);
  if (deliveryFee < 0) throw new Error('배달비는 0 이상이어야 합니다.');
  const t0 = calcTotals(items, discount, discountType, hstR);
  if (t0.net < 0) throw new Error('할인이 소계보다 큽니다.');

  const res = jsonOf((await db.tx(t => t.one('SELECT save_po(CAST(? AS JSONB)) AS r', [JSON.stringify({ id: Number(data.id) || null, version: data.version ?? null, customerId: Number(data.customerId),
    orderDate: data.orderDate, deliveryDate: data.deliveryDate || '', discount, discountType, hstRate: hstR, paymentMethod: data.paymentMethod || 'CASH', note: data.note || '', cancelled: !!data.cancelled, items,
    // 보내지 않은 항목은 DB가 기존 값을 그대로 둡니다. (JSON.stringify는 undefined를 빼고 보냅니다)
    deliveryTime: data.deliveryTime, deliveryFee: data.deliveryFee === undefined ? undefined : deliveryFee, orderSource: data.orderSource, deliveryAddress: data.deliveryAddress })]))).r);
  if (res.conflict) throw new Error(CONFLICT_MSG);
  return { ok: true, ...Object.fromEntries(Object.entries(res).map(([k, v]) => [k, Number(v)])) };
}

async function deletePO(db, id) {
  // po_items와 payment_log는 ON DELETE CASCADE로 함께 삭제됩니다.
  await db.run('DELETE FROM purchase_orders WHERE id=?', [id]);
  return { ok: true };
}

// 주문 취소(on)와 취소 해제. 번호와 내용은 남고 매출, 미수금, 재고에서 제외됩니다.
async function cancelPO(db, id, on) {
  await db.tx(t => t.one('SELECT cancel_po(?,?) AS r', [Number(id), !!on]));
  return { ok: true };
}

// 입금 기록, 입금 삭제, 여러 주문 한 번에 입금은 DB 함수(add_payment, delete_payment, pay_orders)가 처리합니다.
// 휴대폰 앱도 같은 함수를 부르므로 어느 기기에서 기록해도 결과가 같습니다.
async function addPayment(db, poId, amount, date, note) {
  if (!(round2(amount) > 0)) throw new Error('입금액을 입력하세요.');
  if (!date) throw new Error('날짜를 입력하세요.');
  const r = jsonOf((await db.tx(t => t.one('SELECT add_payment(?,?,?,?) AS r', [Number(poId), round2(amount), date, note || '']))).r);
  return { ok: true, paid: Number(r.paid), status: r.status, remaining: Number(r.remaining), logId: Number(r.log_id) };
}

async function deletePayment(db, poId, logId) {
  const r = jsonOf((await db.tx(t => t.one('SELECT delete_payment(?,?) AS r', [Number(poId), Number(logId)]))).r);
  return { ok: true, paid: Number(r.paid), status: r.status, deleted: Number(r.deleted) || 0 };
}

// 여러 주문을 한 번에 입금 (오래된 주문부터 채움). 반환: { payments:[{po_id,log_id,amount}], extra }
async function payOrders(db, poIds, amount, date, note) {
  const ids = (poIds || []).map(Number).filter(n => n > 0);
  if (!ids.length) throw new Error('입금할 주문을 선택하세요.');
  if (!(round2(amount) > 0)) throw new Error('입금액을 입력하세요.');
  if (!date) throw new Error('날짜를 입력하세요.');
  const r = jsonOf((await db.tx(t => t.one('SELECT pay_orders(CAST(? AS BIGINT[]),?,?,?) AS r', ['{' + ids.join(',') + '}', round2(amount), date, note || '']))).r);
  return { ok: true, payments: r.payments, extra: Number(r.extra) || 0 };
}

// 환불 · 반품. items: [{itemId, qty}] 또는 amount(금액만). dry면 저장하지 않고 금액만 계산합니다. (DB 함수 refund_po)
async function refundPO(db, d) {
  const r = jsonOf((await db.tx(t => t.one('SELECT refund_po(?,CAST(? AS JSONB),?,?,?,?,?,?) AS r',
    [Number(d.poId), JSON.stringify(d.items || []), round2(d.amount), d.method || '현금', d.date || '', d.note || '', !!d.restock, !!d.dry]))).r);
  return { ok: true, id: r.id == null ? null : Number(r.id), total: Number(r.total), hst: Number(r.hst), offset: Number(r.offset), cash: Number(r.cash) };
}

// ---------- 제품 재고 ----------
// kind: make(만들었음), use(주문이 아닌 이유로 뺌), set(재고 실사 조정). 계산은 DB 함수 add_stock이 합니다.
async function addStock(db, catalogId, kind, qty, note) {
  const r = jsonOf((await db.tx(t => t.one('SELECT add_stock(?,?,?,?) AS r', [Number(catalogId), kind, roundQty(qty), note || '']))).r);
  return { ok: true, onHand: Number(r.on_hand), moveId: r.move_id == null ? null : Number(r.move_id) };
}
// 판매 단위별로 한 번에 등록합니다. rows: [{unit, qty}]
async function addStockUnits(db, catalogId, kind, rows, note) {
  const list = (rows || []).map(x => ({ unit: String(x.unit || ''), qty: roundQty(x.qty) }));
  const r = jsonOf((await db.tx(t => t.one('SELECT add_stock_units(?,?,CAST(? AS JSONB),?) AS r', [Number(catalogId), kind, JSON.stringify(list), note || '']))).r);
  return { ok: true, onHand: Number(r.on_hand), moveIds: (r.move_ids || []).map(Number) };
}
async function deleteStockMove(db, moveId) {
  const r = jsonOf((await db.tx(t => t.one('SELECT delete_stock_move(?) AS r', [Number(moveId)]))).r);
  return { ok: true, onHand: Number(r.on_hand) };
}
async function deleteStockMoves(db, ids) {
  await db.tx(t => t.one('SELECT delete_stock_moves(CAST(? AS BIGINT[])) AS r', ['{' + (ids || []).map(Number).filter(n => n > 0).join(',') + '}']));
  return { ok: true };
}

// ---------- 거래처 (이름, 전화, 주소, 노트) ----------
// 같은 이름이 있으면 { needConfirm, same }을 돌려주고, confirm이 true일 때 'A', 'B', 'C'를 붙여 저장합니다.
async function addCustomer(db, d) {
  const r = jsonOf((await db.tx(t => t.one('SELECT add_customer(?,?,?,?,?) AS r', [String(d.name || ''), d.phone || '', d.address || '', d.note || '', !!d.confirm]))).r);
  if (r.need_confirm) return { ok: true, needConfirm: true, same: r.same };
  return { ok: true, id: Number(r.id), custId: r.cust_id, name: r.name };
}
async function updateCustomer(db, d) {
  const v = d.version == null || d.version === '' ? null : Number(d.version);
  const r = jsonOf((await db.tx(t => t.one('SELECT update_customer(?,?,?,?,?,?) AS r', [Number(d.id), String(d.name || ''), d.phone || '', d.address || '', d.note || '', v]))).r);
  if (r.conflict) throw new Error(CONFLICT_MSG);
  return { ok: true, id: Number(r.id), name: r.name };
}

// Expense 저장 (새로 만들기 또는 수정) + 영수증 품목 라인을 한 번에 바꿉니다. (중간에 실패하면 모두 취소)
// 품목은 '무엇을 샀는지' 기록용이고, 세금은 hst(영수증의 HST 총액)만 씁니다.
async function saveExpense(db, d) {
  const name = String(d.name || '').trim();
  if (!name) throw new Error('지출명을 입력하세요.');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(d.date || ''))) throw new Error('날짜를 입력하세요.');
  // 환불받은 지출(반품)은 금액과 HST를 마이너스로 저장합니다. 그래서 지출 합계와 매입 HST에서 저절로 빠집니다.
  const amount = round2(d.amount);
  if (!(amount >= 0)) throw new Error('금액을 확인하세요.');
  const hst = round2(d.hst);
  if (!(hst >= 0)) throw new Error('HST 금액을 확인하세요.');
  const items = (Array.isArray(d.items) ? d.items : [])
    .map(i => ({ description: String(i.description || '').trim().slice(0, 200), qty: Number(i.qty) || 1, unit_price: round2(i.unit_price ?? i.unitPrice), amount: round2(i.amount), taxable: i.taxable ? 1 : 0, hst: round2(i.hst) }))
    .filter(i => i.description || i.amount);
  const category = String(d.category || '').trim().slice(0, 10);
  const r = jsonOf((await db.tx(t => t.one('SELECT save_expense(CAST(? AS JSONB)) AS r', [JSON.stringify({ id: Number(d.id) || null, version: d.version ?? null, name, date: d.date, amount, hst,
    hstRate: Number(d.hstRate) || 0, refund: !!d.refund, note: d.note || '', receiptPath: d.receiptPath || '', category, items })]))).r);
  if (r.conflict) throw new Error(CONFLICT_MSG);
  return { ok: true, id: Number(r.id), items: Number(r.items) };
}

module.exports = { refundPO, addCustomer, updateCustomer, addStock, addStockUnits, deleteStockMove, deleteStockMoves, round2, calcTotals, savePO, deletePO, cancelPO, addPayment, deletePayment, payOrders, saveExpense, CONFLICT_MSG };
