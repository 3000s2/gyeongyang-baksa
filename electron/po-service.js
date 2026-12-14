// PO, 결제, 원자재 수량처럼 여러 단계로 저장해야 하는 작업을 한 트랜잭션으로 처리합니다.
// 중간에 오류가 나면 전체가 취소되므로, 품목이 빠진 PO나 금액이 맞지 않는 결제 상태가 남지 않습니다.
// Electron에 의존하지 않으므로 tests에서 그대로 불러 검사합니다.

const round2 = n => Math.round((Number(n) || 0) * 100) / 100;

// 품목과 할인, 세율로 금액을 계산합니다. 화면이 보낸 합계는 믿지 않고 여기서 다시 계산합니다.
function calcTotals(items, discount, discountType, hstRate) {
  const sub = round2(items.reduce((s, it) => s + it.qty * it.price, 0));
  const disc = discountType === '%' ? round2(sub * discount / 100) : round2(discount);
  const net = round2(sub - disc);
  const hst = round2(net * hstRate / 100);
  return { subtotal: sub, discountAmount: disc, net, hst, total: round2(net + hst) };
}

// 결제 기록 합계로 결제 상태를 다시 계산합니다. 사용자가 Cancelled로 지정한 주문은 그대로 둡니다.
function recalcPayment(db, poId) {
  const po = db.prepare('SELECT total,payment_status FROM purchase_orders WHERE id=?').get(poId);
  if (!po) return null;
  const paid = round2(db.prepare('SELECT COALESCE(SUM(amount),0) AS s FROM payment_log WHERE po_id=?').get(poId).s);
  let status = po.payment_status;
  if (status !== 'Cancelled') status = paid <= 0 ? 'Unpaid' : paid >= round2(po.total) - 0.005 ? 'Paid' : 'Partial';
  db.prepare('UPDATE purchase_orders SET paid_amount=?,payment_status=? WHERE id=?').run(paid, status, poId);
  return { paid, status };
}

function normalizeItems(items) {
  return (items || [])
    .map(it => ({ catId: Number(it.catId) || null, name: String(it.name || ''), qty: parseInt(it.qty, 10) || 0, price: Number(it.price) || 0 }))
    .filter(it => it.catId && it.qty > 0);
}

// PO 저장 (id가 있으면 수정, 없으면 새로 만듦). 반환: { ok, id, ...금액 }
function savePO(db, data) {
  const items = normalizeItems(data.items);
  if (!data.customerId) throw new Error('Please select a customer');
  if (!data.orderDate) throw new Error('Order Date is required');
  if (!items.length) throw new Error('Add at least one item');
  const discount = Number(data.discount) || 0;
  const discountType = data.discountType === '%' ? '%' : '$';
  const gstR = Number(data.gstRate) || 0, pstR = Number(data.pstRate) || 0, hstR = Number(data.hstRate) || 0;
  const t = calcTotals(items, discount, discountType, hstR);
  if (t.net < 0) throw new Error('Discount is larger than the subtotal');

  const run = db.transaction(() => {
    let id = Number(data.id) || null;
    const vals = [data.customerId, data.orderDate, data.deliveryDate || '', discount, discountType,
      0, 0, t.hst, gstR, pstR, hstR, data.paymentMethod || 'CASH', t.subtotal, t.total, data.note || ''];
    if (id) {
      const cur = db.prepare('SELECT payment_status FROM purchase_orders WHERE id=?').get(id);
      if (!cur) throw new Error('PO not found');
      // 결제 상태는 결제 기록으로 다시 계산합니다. Cancelled만 사용자가 직접 지정하거나 해제할 수 있습니다.
      const status = data.cancelled ? 'Cancelled' : (cur.payment_status === 'Cancelled' ? 'Unpaid' : cur.payment_status);
      db.prepare(`UPDATE purchase_orders SET customer_id=?,order_date=?,delivery_date=?,discount=?,discount_type=?,
        tax_gst=?,tax_pst=?,tax_hst=?,tax_gst_rate=?,tax_pst_rate=?,tax_hst_rate=?,payment_method=?,subtotal=?,total=?,note=?,payment_status=? WHERE id=?`)
        .run(...vals, status, id);
      db.prepare('DELETE FROM po_items WHERE po_id=?').run(id);
    } else {
      id = Number(db.prepare(`INSERT INTO purchase_orders (customer_id,order_date,delivery_date,discount,discount_type,
        tax_gst,tax_pst,tax_hst,tax_gst_rate,tax_pst_rate,tax_hst_rate,payment_method,subtotal,total,note,payment_status)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(...vals, data.cancelled ? 'Cancelled' : 'Unpaid').lastInsertRowid);
    }
    const ins = db.prepare('INSERT INTO po_items (po_id,catalog_id,product_name,qty,price,total) VALUES (?,?,?,?,?,?)');
    for (const it of items) ins.run(id, it.catId, it.name, it.qty, it.price, round2(it.qty * it.price));
    recalcPayment(db, id);
    return id;
  });
  const id = run();
  return { ok: true, id, ...t };
}

function deletePO(db, id) {
  // po_items와 payment_log는 ON DELETE CASCADE로 함께 지워집니다.
  db.transaction(() => {
    db.prepare('DELETE FROM payment_log WHERE po_id=?').run(id);
    db.prepare('DELETE FROM po_items WHERE po_id=?').run(id);
    db.prepare('DELETE FROM purchase_orders WHERE id=?').run(id);
  })();
  return { ok: true };
}

function addPayment(db, poId, amount, date, note) {
  amount = round2(amount);
  if (!(amount > 0)) throw new Error('Enter a payment amount');
  if (!date) throw new Error('Enter a date');
  const r = db.transaction(() => {
    if (!db.prepare('SELECT id FROM purchase_orders WHERE id=?').get(poId)) throw new Error('PO not found');
    db.prepare('INSERT INTO payment_log (po_id,amount,date,note) VALUES (?,?,?,?)').run(poId, amount, date, note || '');
    return recalcPayment(db, poId);
  })();
  return { ok: true, ...r };
}

function deletePayment(db, poId, logId) {
  const r = db.transaction(() => {
    db.prepare('DELETE FROM payment_log WHERE id=? AND po_id=?').run(logId, poId);
    return recalcPayment(db, poId);
  })();
  return { ok: true, ...r };
}

// 원자재 수량 조정. 재고보다 많이 사용하려 하면 아무것도 바꾸지 않고 오류를 냅니다.
function adjustMaterial(db, id, type, qty) {
  qty = Number(qty) || 0;
  if (!(qty > 0)) throw new Error('Quantity must be greater than 0');
  const delta = type === 'use' ? -qty : qty;
  const r = db.prepare('UPDATE materials SET quantity=quantity+? WHERE id=? AND quantity+?>=-0.000001').run(delta, id, delta);
  if (r.changes === 0) {
    if (!db.prepare('SELECT id FROM materials WHERE id=?').get(id)) throw new Error('Material not found');
    throw new Error('Not enough stock');
  }
  return { ok: true, quantity: db.prepare('SELECT quantity FROM materials WHERE id=?').get(id).quantity };
}

// ---------- 고객 ID (C-01 개인 / I-01 거래처) ----------
// 지금까지 쓴 가장 큰 번호(id_counters)와 현재 남아 있는 가장 큰 번호 중 큰 값에 1을 더합니다.
// 그래서 마지막 고객을 지워도 같은 ID가 다시 생기지 않습니다.
function custPrefix(type) { return type === 'business' ? 'I' : 'C'; }
function nextCustNumber(db, prefix) {
  const used = db.prepare('SELECT last FROM id_counters WHERE prefix=?').get(prefix);
  const existing = db.prepare("SELECT MAX(CAST(SUBSTR(cust_id, 3) AS INTEGER)) AS n FROM customers WHERE cust_id LIKE ?").get(prefix + '-%');
  return Math.max(used ? used.last : 0, (existing && existing.n) || 0) + 1;
}
function formatCustId(prefix, n) { return `${prefix}-${String(n).padStart(2, '0')}`; }

// 등록 화면에 미리 보여줄 다음 ID (번호를 사용하지는 않습니다)
function peekCustId(db, type) {
  const prefix = custPrefix(type);
  return formatCustId(prefix, nextCustNumber(db, prefix));
}

function addCustomer(db, data) {
  const type = data.type === 'business' ? 'business' : 'individual';
  const name = String(data.name || '').trim();
  if (!name) throw new Error('Name is required');
  return db.transaction(() => {
    const prefix = custPrefix(type);
    const n = nextCustNumber(db, prefix);
    const custId = formatCustId(prefix, n);
    const r = db.prepare('INSERT INTO customers (cust_id,type,name,phone,address,discount_rate) VALUES (?,?,?,?,?,?)')
      .run(custId, type, name, data.phone || '', data.address || '', type === 'business' ? (Number(data.discountRate) || 0) : 0);
    db.prepare('INSERT INTO id_counters (prefix,last) VALUES (?,?) ON CONFLICT(prefix) DO UPDATE SET last=excluded.last').run(prefix, n);
    return { ok: true, id: Number(r.lastInsertRowid), custId };
  })();
}

module.exports = { peekCustId, addCustomer, round2, calcTotals, recalcPayment, savePO, deletePO, addPayment, deletePayment, adjustMaterial };
