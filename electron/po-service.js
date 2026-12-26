// PO, 결제, 재고 수량, 고객 등록처럼 여러 단계로 저장해야 하는 작업을 한 트랜잭션으로 처리합니다.
// 중간에 오류가 나면 전체가 취소되므로, 품목이 빠진 PO나 금액이 맞지 않는 결제 상태가 남지 않습니다.
// db는 electron/db.js의 Db (query/one/run/tx). Electron에 의존하지 않으므로 tests에서 PGlite로 검사합니다.

// 동시 수정 확인: 창을 열 때 읽은 row_version과 지금 DB의 값이 다르면 저장하지 않습니다.
const CONFLICT_MSG = '다른 사용자 또는 기기에서 이 항목을 먼저 변경했습니다. 창을 닫고 다시 열어 변경 내용을 확인한 뒤 저장하세요.';
function checkVersion(cur, version) {
  if (version == null || version === '') return; // 버전을 보내지 않으면(예전 화면) 확인하지 않습니다.
  if (cur.row_version != null && Number(cur.row_version) !== Number(version)) {
    const e = new Error(CONFLICT_MSG); e.code = 'CONFLICT'; throw e;
  }
}
const lockSql = db => db.kind === 'sqlite' ? '' : ' FOR UPDATE';

// 소수 계산 오차(예: 1.005가 1.00499…로 저장됨) 때문에 DB와 1센트 어긋나지 않도록 아주 작은 값을 더해 반올림합니다.
const round2 = n => { const v = Number(n) || 0; return Math.sign(v) * Math.round(Math.abs(v) * 100 + 1e-6) / 100; };

const isTaxable = it => it.taxable == null || it.taxable === '' || Number(it.taxable) !== 0;
// 품목과 할인, 세율로 금액을 계산합니다. 화면이 보낸 합계는 믿지 않고 여기서 다시 계산합니다.
// taxable이 0인 품목(예: 김치)에는 HST를 붙이지 않습니다. 할인은 품목 금액에 비례해서 나눕니다. (DB의 hst_of와 같은 규칙)
function calcTotals(items, discount, discountType, hstRate) {
  // 줄마다 반올림한 금액을 더합니다. (인보이스에 찍히는 줄 금액의 합과 같아지도록)
  const sub = round2(items.reduce((s, it) => s + round2(it.qty * it.price), 0));
  const disc = discountType === '%' ? round2(sub * discount / 100) : round2(discount);
  const net = round2(sub - disc);
  const taxSub = round2(items.reduce((s, it) => s + (isTaxable(it) ? round2(it.qty * it.price) : 0), 0));
  const hst = sub ? round2(round2(taxSub - disc * taxSub / sub) * hstRate / 100) : 0;
  return { subtotal: sub, discountAmount: disc, net, hst, total: round2(net + hst) };
}

// 결제 기록 합계로 결제 상태를 다시 계산합니다. 사용자가 Cancelled로 지정한 주문은 그대로 둡니다.
// 계산은 DB 함수 recalc_payment가 합니다. (휴대폰 앱의 배달 · 입금 탭과 같은 규칙)
const jsonOf = v => (typeof v === 'string' ? JSON.parse(v) : v);
async function recalcPayment(t, poId) {
  const r = jsonOf((await t.one('SELECT recalc_payment(?) AS r', [poId])).r);
  return r ? { paid: Number(r.paid), status: r.status } : null;
}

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
  const gstR = Number(data.gstRate) || 0, pstR = Number(data.pstRate) || 0, hstR = Number(data.hstRate) || 0;
  if (discount < 0) throw new Error('할인은 0 이상이어야 합니다.');
  if (hstR < 0) throw new Error('HST는 0 이상이어야 합니다.');
  if (items.some(it => it.price < 0)) throw new Error('단가는 0 이상이어야 합니다.');
  const t0 = calcTotals(items, discount, discountType, hstR);
  if (t0.net < 0) throw new Error('할인이 소계보다 큽니다.');

  // 제품별 수량 (배달한 주문의 수량이 바뀌었는지 비교)
  const qtyKey = list => { const m = {}; for (const [c, q] of list) if (c) m[c] = roundQty((m[c] || 0) + Number(q)); return Object.keys(m).sort().map(k => k + ':' + m[k]).join(','); };
  const id = await db.tx(async (t) => {
    let id = Number(data.id) || null, stockChanged = false;
    const vals = [Number(data.customerId), data.orderDate, data.deliveryDate || '', discount, discountType,
      0, 0, t0.hst, gstR, pstR, hstR, data.paymentMethod || 'CASH', t0.subtotal, t0.total, data.note || ''];
    if (id) {
      const cur = await t.one('SELECT payment_status,row_version,delivered FROM purchase_orders WHERE id=?' + lockSql(db), [id]);
      if (!cur) throw new Error('주문을 찾지 못했습니다. (다른 기기에서 삭제되었을 수 있습니다)');
      checkVersion(cur, data.version);
      await t.query('SELECT check_po_editable(?) AS r', [id]); // 환불이 있는 주문은 수정할 수 없습니다.
      // 결제 상태는 결제 기록으로 다시 계산합니다. Cancelled만 사용자가 직접 지정하거나 해제할 수 있습니다.
      const status = data.cancelled ? 'Cancelled' : (cur.payment_status === 'Cancelled' ? 'Unpaid' : cur.payment_status);
      await t.run(`UPDATE purchase_orders SET customer_id=?,order_date=?,delivery_date=?,discount=?,discount_type=?,
        tax_gst=?,tax_pst=?,tax_hst=?,tax_gst_rate=?,tax_pst_rate=?,tax_hst_rate=?,payment_method=?,subtotal=?,total=?,note=?,payment_status=? WHERE id=?`,
        [...vals, status, id]);
      const before = await t.query('SELECT catalog_id,qty,unit FROM po_items WHERE po_id=?', [id]);
      stockChanged = Number(cur.delivered) === 1 && qtyKey(before.map(b => [b.catalog_id && b.catalog_id + '/' + (b.unit || ''), b.qty])) !== qtyKey(items.map(i => [i.catId && i.catId + '/' + i.unit, i.qty]));
      await t.run('DELETE FROM po_items WHERE po_id=?', [id]);
    } else {
      id = Number((await t.one(`INSERT INTO purchase_orders (customer_id,order_date,delivery_date,discount,discount_type,
        tax_gst,tax_pst,tax_hst,tax_gst_rate,tax_pst_rate,tax_hst_rate,payment_method,subtotal,total,note,payment_status)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) RETURNING id`, [...vals, data.cancelled ? 'Cancelled' : 'Unpaid'])).id);
    }
    for (const it of items) {
      await t.run('INSERT INTO po_items (po_id,catalog_id,product_name,qty,price,total,taxable,unit) VALUES (?,?,?,?,?,?,?,?)',
        [id, it.catId, it.name, it.qty, it.price, round2(it.qty * it.price), it.taxable, it.unit]);
    }
    if (stockChanged) await t.query('SELECT stock_sync_po(?) AS r', [id]); // 이미 배달한 주문의 수량을 수정하면 재고도 맞춥니다.
    await recalcPayment(t, id);
    return id;
  });
  return { ok: true, id, ...t0 };
}

async function deletePO(db, id) {
  // po_items와 payment_log는 ON DELETE CASCADE로 함께 삭제됩니다.
  await db.tx(async (t) => { await t.run('DELETE FROM purchase_orders WHERE id=?', [id]); });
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
async function deleteStockMove(db, moveId) {
  const r = jsonOf((await db.tx(t => t.one('SELECT delete_stock_move(?) AS r', [Number(moveId)]))).r);
  return { ok: true, onHand: Number(r.on_hand) };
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
  const sign = d.refund ? -1 : 1;
  const amount = round2(d.amount);
  if (!(amount >= 0)) throw new Error('금액을 확인하세요.');
  const hst = round2(d.hst);
  if (!(hst >= 0)) throw new Error('HST 금액을 확인하세요.');
  const items = (Array.isArray(d.items) ? d.items : [])
    .map(i => ({ description: String(i.description || '').trim().slice(0, 200), qty: Number(i.qty) || 1, unit_price: round2(i.unit_price ?? i.unitPrice), amount: round2(i.amount), taxable: i.taxable ? 1 : 0, hst: round2(i.hst) }))
    .filter(i => i.description || i.amount);
  const category = String(d.category || '').trim().slice(0, 10);
  const vals = [name, sign * amount || 0, d.date, d.note || '', d.receiptPath || '', 0, 0, sign * hst || 0, Number(d.gstRate) || 0, Number(d.pstRate) || 0, Number(d.hstRate) || 0, category];
  const id = await db.tx(async (t) => {
    let eid = Number(d.id) || 0;
    if (eid) {
      const cur = await t.one('SELECT row_version FROM expenses WHERE id=?' + lockSql(db), [eid]);
      if (!cur) throw new Error('지출 내역을 찾지 못했습니다. (다른 기기에서 삭제되었을 수 있습니다)');
      checkVersion(cur, d.version);
      const r = await t.run('UPDATE expenses SET name=?,amount=?,date=?,note=?,receipt_path=?,tax_gst=?,tax_pst=?,tax_hst=?,tax_gst_rate=?,tax_pst_rate=?,tax_hst_rate=?,category=? WHERE id=?', [...vals, eid]);
      if (!r.changes) throw new Error('지출 내역을 찾지 못했습니다. (다른 기기에서 삭제되었을 수 있습니다)');
      // 품목이 그대로면 손대지 않습니다. (변경 기록에 쓸데없는 줄이 쌓이지 않게)
      const curItems = await t.query('SELECT description,qty,unit_price,amount,taxable,hst FROM expense_items WHERE expense_id=? ORDER BY line_no,id', [eid]);
      const key = a => JSON.stringify(a.map(i => [i.description, Number(i.qty), round2(i.unit_price), round2(i.amount), Number(i.taxable) ? 1 : 0, round2(i.hst)]));
      if (key(curItems) === key(items)) return eid;
      await t.run('DELETE FROM expense_items WHERE expense_id=?', [eid]);
    } else {
      eid = Number((await t.one('INSERT INTO expenses (name,amount,date,note,receipt_path,tax_gst,tax_pst,tax_hst,tax_gst_rate,tax_pst_rate,tax_hst_rate,category) VALUES (?,?,?,?,?,?,?,?,?,?,?,?) RETURNING id', vals)).id);
    }
    for (let k = 0; k < items.length; k++) {
      const i = items[k];
      await t.run('INSERT INTO expense_items (expense_id,line_no,description,qty,unit_price,amount,taxable,hst) VALUES (?,?,?,?,?,?,?,?)', [eid, k + 1, i.description, i.qty, i.unit_price, i.amount, i.taxable, i.hst]);
    }
    return eid;
  });
  return { ok: true, id, items: items.length };
}

module.exports = { refundPO, addCustomer, updateCustomer, addStock, deleteStockMove, round2, calcTotals, recalcPayment, savePO, deletePO, addPayment, deletePayment, payOrders, saveExpense, CONFLICT_MSG };
