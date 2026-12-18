// PO, 결제, 재고 수량, 고객 등록처럼 여러 단계로 저장해야 하는 작업을 한 트랜잭션으로 처리합니다.
// 중간에 오류가 나면 전체가 취소되므로, 품목이 빠진 PO나 금액이 맞지 않는 결제 상태가 남지 않습니다.
// db는 electron/db.js의 Db (query/one/run/tx). Electron에 의존하지 않으므로 tests에서 PGlite로 검사합니다.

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
async function recalcPayment(t, poId) {
  const po = await t.one('SELECT total,payment_status FROM purchase_orders WHERE id=?', [poId]);
  if (!po) return null;
  const paid = round2((await t.one('SELECT COALESCE(SUM(amount),0) AS s FROM payment_log WHERE po_id=?', [poId])).s);
  let status = po.payment_status;
  if (status !== 'Cancelled') status = paid <= 0 ? 'Unpaid' : paid >= round2(po.total) - 0.005 ? 'Paid' : 'Partial';
  await t.run('UPDATE purchase_orders SET paid_amount=?,payment_status=? WHERE id=?', [paid, status, poId]);
  return { paid, status };
}

function normalizeItems(items) {
  return (items || [])
    .map(it => ({ catId: Number(it.catId) || null, name: String(it.name || ''), qty: parseInt(it.qty, 10) || 0, price: Number(it.price) || 0 }))
    .filter(it => it.catId && it.qty > 0);
}

// PO 저장 (id가 있으면 수정, 없으면 새로 만듦). 반환: { ok, id, ...금액 }
async function savePO(db, data) {
  const items = normalizeItems(data.items);
  if (!data.customerId) throw new Error('Please select a customer');
  if (!data.orderDate) throw new Error('Order Date is required');
  if (!items.length) throw new Error('Add at least one item');
  const discount = Number(data.discount) || 0;
  const discountType = data.discountType === '%' ? '%' : '$';
  const gstR = Number(data.gstRate) || 0, pstR = Number(data.pstRate) || 0, hstR = Number(data.hstRate) || 0;
  const t0 = calcTotals(items, discount, discountType, hstR);
  if (t0.net < 0) throw new Error('Discount is larger than the subtotal');

  const id = await db.tx(async (t) => {
    let id = Number(data.id) || null;
    const vals = [Number(data.customerId), data.orderDate, data.deliveryDate || '', discount, discountType,
      0, 0, t0.hst, gstR, pstR, hstR, data.paymentMethod || 'CASH', t0.subtotal, t0.total, data.note || ''];
    if (id) {
      const cur = await t.one('SELECT payment_status FROM purchase_orders WHERE id=?', [id]);
      if (!cur) throw new Error('PO not found');
      // 결제 상태는 결제 기록으로 다시 계산합니다. Cancelled만 사용자가 직접 지정하거나 해제할 수 있습니다.
      const status = data.cancelled ? 'Cancelled' : (cur.payment_status === 'Cancelled' ? 'Unpaid' : cur.payment_status);
      await t.run(`UPDATE purchase_orders SET customer_id=?,order_date=?,delivery_date=?,discount=?,discount_type=?,
        tax_gst=?,tax_pst=?,tax_hst=?,tax_gst_rate=?,tax_pst_rate=?,tax_hst_rate=?,payment_method=?,subtotal=?,total=?,note=?,payment_status=? WHERE id=?`,
        [...vals, status, id]);
      await t.run('DELETE FROM po_items WHERE po_id=?', [id]);
    } else {
      id = Number((await t.one(`INSERT INTO purchase_orders (customer_id,order_date,delivery_date,discount,discount_type,
        tax_gst,tax_pst,tax_hst,tax_gst_rate,tax_pst_rate,tax_hst_rate,payment_method,subtotal,total,note,payment_status)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) RETURNING id`, [...vals, data.cancelled ? 'Cancelled' : 'Unpaid'])).id);
    }
    for (const it of items) {
      await t.run('INSERT INTO po_items (po_id,catalog_id,product_name,qty,price,total) VALUES (?,?,?,?,?,?)',
        [id, it.catId, it.name, it.qty, it.price, round2(it.qty * it.price)]);
    }
    await recalcPayment(t, id);
    return id;
  });
  return { ok: true, id, ...t0 };
}

async function deletePO(db, id) {
  // po_items와 payment_log는 ON DELETE CASCADE로 함께 지워집니다.
  await db.tx(async (t) => { await t.run('DELETE FROM purchase_orders WHERE id=?', [id]); });
  return { ok: true };
}

async function addPayment(db, poId, amount, date, note) {
  amount = round2(amount);
  if (!(amount > 0)) throw new Error('Enter a payment amount');
  if (!date) throw new Error('Enter a date');
  const r = await db.tx(async (t) => {
    if (!(await t.one('SELECT id FROM purchase_orders WHERE id=?', [poId]))) throw new Error('PO not found');
    await t.run('INSERT INTO payment_log (po_id,amount,date,note) VALUES (?,?,?,?)', [poId, amount, date, note || '']);
    return recalcPayment(t, poId);
  });
  return { ok: true, ...r };
}

async function deletePayment(db, poId, logId) {
  const r = await db.tx(async (t) => {
    await t.run('DELETE FROM payment_log WHERE id=? AND po_id=?', [logId, poId]);
    return recalcPayment(t, poId);
  });
  return { ok: true, ...r };
}

// 재고 수량 조정. 재고보다 많이 사용하려 하면 아무것도 바꾸지 않고 오류를 냅니다.
// (UPDATE 한 문장으로 확인과 변경을 함께 하므로, 두 사람이 동시에 조정해도 재고가 음수가 되지 않습니다)
async function adjustMaterial(db, id, type, qty) {
  qty = Number(qty) || 0;
  if (!(qty > 0)) throw new Error('Quantity must be greater than 0');
  const delta = type === 'use' ? -qty : qty;
  const rows = await db.query('UPDATE materials SET quantity=quantity+? WHERE id=? AND quantity+?>=-0.000001 RETURNING quantity', [delta, id, delta]);
  if (!rows.length) {
    if (!(await db.one('SELECT id FROM materials WHERE id=?', [id]))) throw new Error('Item not found');
    throw new Error('Not enough stock');
  }
  return { ok: true, quantity: rows[0].quantity };
}

// ---------- 고객 ID (C-01 개인 / I-01 거래처) ----------
// 지금까지 쓴 가장 큰 번호(id_counters)와 현재 남아 있는 가장 큰 번호 중 큰 값에 1을 더합니다.
function custPrefix(type) { return type === 'business' ? 'I' : 'C'; }
async function nextCustNumber(t, prefix) {
  const used = await t.one('SELECT last FROM id_counters WHERE prefix=?', [prefix]);
  const existing = await t.one("SELECT MAX(CAST(SUBSTR(cust_id, 3) AS INTEGER)) AS n FROM customers WHERE cust_id LIKE ?", [prefix + '-%']);
  return Math.max(used ? Number(used.last) : 0, (existing && Number(existing.n)) || 0) + 1;
}
function formatCustId(prefix, n) { return `${prefix}-${String(n).padStart(2, '0')}`; }

// 등록 화면에 미리 보여줄 다음 ID (번호를 사용하지는 않습니다)
async function peekCustId(db, type) {
  const prefix = custPrefix(type);
  return formatCustId(prefix, await nextCustNumber(db, prefix));
}

async function addCustomer(db, data) {
  const type = data.type === 'business' ? 'business' : 'individual';
  const name = String(data.name || '').trim();
  if (!name) throw new Error('Name is required');
  return db.tx(async (t) => {
    const prefix = custPrefix(type);
    // 두 컴퓨터에서 동시에 등록해도 번호가 겹치지 않도록 번호 행을 잠급니다.
    await t.run('INSERT INTO id_counters (prefix,last) VALUES (?,0) ON CONFLICT(prefix) DO NOTHING', [prefix]);
    if (t.kind !== 'sqlite') await t.query('SELECT last FROM id_counters WHERE prefix=? FOR UPDATE', [prefix]);
    const n = await nextCustNumber(t, prefix);
    const custId = formatCustId(prefix, n);
    const row = await t.one('INSERT INTO customers (cust_id,type,name,phone,address,discount_rate) VALUES (?,?,?,?,?,?) RETURNING id',
      [custId, type, name, data.phone || '', data.address || '', type === 'business' ? (Number(data.discountRate) || 0) : 0]);
    await t.run('UPDATE id_counters SET last=? WHERE prefix=?', [n, prefix]);
    return { ok: true, id: Number(row.id), custId };
  });
}

// Expense 저장 (새로 만들기 또는 수정) + 영수증 품목 라인을 한 번에 바꿉니다. (중간에 실패하면 모두 취소)
// 품목은 '무엇을 샀는지' 기록용이고, 세금은 hst(영수증의 HST 총액)만 씁니다.
async function saveExpense(db, d) {
  const name = String(d.name || '').trim();
  if (!name) throw new Error('Expense 이름을 입력하세요.');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(d.date || ''))) throw new Error('날짜를 입력하세요.');
  const amount = round2(d.amount);
  if (!(amount >= 0)) throw new Error('금액을 확인하세요.');
  const hst = round2(d.hst);
  if (!(hst >= 0)) throw new Error('HST 금액을 확인하세요.');
  const items = (Array.isArray(d.items) ? d.items : [])
    .map(i => ({ description: String(i.description || '').trim().slice(0, 200), qty: Number(i.qty) || 1, unit_price: round2(i.unit_price ?? i.unitPrice), amount: round2(i.amount), taxable: i.taxable ? 1 : 0, hst: round2(i.hst) }))
    .filter(i => i.description || i.amount);
  const vals = [name, amount, d.date, d.note || '', d.receiptPath || '', 0, 0, hst, Number(d.gstRate) || 0, Number(d.pstRate) || 0, Number(d.hstRate) || 0];
  const id = await db.tx(async (t) => {
    let eid = Number(d.id) || 0;
    if (eid) {
      const r = await t.run('UPDATE expenses SET name=?,amount=?,date=?,note=?,receipt_path=?,tax_gst=?,tax_pst=?,tax_hst=?,tax_gst_rate=?,tax_pst_rate=?,tax_hst_rate=? WHERE id=?', [...vals, eid]);
      if (!r.changes) throw new Error('Expense를 찾지 못했습니다. (다른 컴퓨터에서 지웠을 수 있습니다)');
      await t.run('DELETE FROM expense_items WHERE expense_id=?', [eid]);
    } else {
      eid = Number((await t.one('INSERT INTO expenses (name,amount,date,note,receipt_path,tax_gst,tax_pst,tax_hst,tax_gst_rate,tax_pst_rate,tax_hst_rate) VALUES (?,?,?,?,?,?,?,?,?,?,?) RETURNING id', vals)).id);
    }
    for (let k = 0; k < items.length; k++) {
      const i = items[k];
      await t.run('INSERT INTO expense_items (expense_id,line_no,description,qty,unit_price,amount,taxable,hst) VALUES (?,?,?,?,?,?,?,?)', [eid, k + 1, i.description, i.qty, i.unit_price, i.amount, i.taxable, i.hst]);
    }
    return eid;
  });
  return { ok: true, id, items: items.length };
}

module.exports = { peekCustId, addCustomer, round2, calcTotals, recalcPayment, savePO, deletePO, addPayment, deletePayment, adjustMaterial, saveExpense };
