/**
 * 나만의 경영박사 v6.11 — Test Suite
 *
 * Usage:
 *   npm test
 *
 * Supabase(PostgreSQL) 대신 PGlite(브라우저/Node용 PostgreSQL)로 supabase/setup.sql을 실행해서 검사합니다.
 * 오프라인 보기용 SQLite 사본도 함께 검사합니다.
 */

const path = require('path');
const fs = require('fs');
const os = require('os');
const { PGlite } = require('@electric-sql/pglite');
const { wrapPglite, openSqliteReadonly, toPgParams, openApi } = require('../electron/db');
const svc = require('../electron/po-service');
const sync = require('../electron/sync');
const rai = require('../electron/receipt-ai');

const ROOT = path.join(__dirname, '..');
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
const SETUP = read('supabase/setup.sql');
const CORE_SQL = SETUP.split('-- ===== SUPABASE ONLY BELOW =====')[0];
const APP = read('src/app.js');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'gb-test-'));
process.on('exit', () => { try { fs.rmSync(TMP, { recursive: true, force: true }); } catch (e) { } });

// ============================================================
// TEST FRAMEWORK (minimal, no dependencies)
// ============================================================
let _passed = 0, _failed = 0;
const _errors = [];
function section(name) {
  console.log(`\n${'='.repeat(50)}\n  ${name}\n${'='.repeat(50)}`);
}
async function it(name, fn) {
  try { await fn(); _passed++; console.log(`  ✅ ${name}`); }
  catch (e) { _failed++; _errors.push({ test: name, error: e.message }); console.log(`  ❌ ${name}\n     → ${e.message}`); }
}
function assert(c, msg) { if (!c) throw new Error(msg || 'Assertion failed'); }
function assertEqual(a, b, msg) { if (a !== b) throw new Error(`${msg || 'Not equal'}: expected ${JSON.stringify(b)}, got ${JSON.stringify(a)}`); }
function assertClose(a, b, tol, msg) { if (Math.abs(a - b) > tol) throw new Error(`${msg || 'Not close'}: expected ~${b}, got ${a}`); }
async function assertRejects(p, re, msg) {
  let err = null;
  try { await p; } catch (e) { err = e; }
  assert(err, (msg || 'should fail') + ' (no error)');
  if (re) assert(re.test(err.message), `${msg || 'error'}: ${err.message}`);
}

// ============================================================
// DB: PGlite 하나를 만들고, 테스트 묶음마다 스키마를 새로 만듭니다.
// ============================================================
let pg, db, allStatements = [];
const appStatements = () => { assert(allStatements.length > 60, 'statements'); return allStatements; };
async function freshDb() {
  if (!pg) { pg = new PGlite(); db = wrapPglite(pg); }
  await pg.exec('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await pg.exec(CORE_SQL);
  return db;
}
const count = async (t, where = '1=1', p = []) => Number((await db.one(`SELECT COUNT(*) AS c FROM ${t} WHERE ${where}`, p)).c);

(async () => {

  // ----------------------------------------------------------
  section('Supabase 설정 SQL (supabase/setup.sql)');
  await freshDb();
  await it('필요한 테이블이 모두 생성됨', async () => {
    const t = (await db.query("SELECT table_name FROM information_schema.tables WHERE table_schema='public'")).map(r => r.table_name);
    for (const n of sync.TABLES) assert(t.includes(n), 'missing ' + n);
  });
  await it('company_info 1행', async () => assertEqual(await count('company_info'), 1, 'rows'));
  await it('두 번 실행해도 오류 없음 (기존 데이터 유지)', async () => {
    await db.run("INSERT INTO catalog (name,price) VALUES ('x',1)");
    await pg.exec(CORE_SQL);
    assertEqual(await count('catalog'), 1, 'kept'); assertEqual(await count('company_info'), 1, 'still 1 row');
  });
  await it('외래 키 강제 (없는 고객으로 PO 거부)', async () => {
    await assertRejects(db.run("INSERT INTO purchase_orders (customer_id,order_date) VALUES (999,'2026-01-01')"), /foreign key/i);
  });
  await it('Supabase 전용 부분: 앱 전용 DB 비밀번호 없음, RLS, 영수증 버킷', () => {
    const sb = SETUP.split('-- ===== SUPABASE ONLY BELOW =====')[1];
    assert(!/CREATE ROLE|CHANGE-ME|LOGIN PASSWORD/.test(SETUP), 'no shared DB login');
    for (const t of sync.TABLES) assert(new RegExp(`${t}[^;]*ENABLE ROW LEVEL SECURITY|ENABLE ROW LEVEL SECURITY[^;]*${t}`).test(sb) || sb.includes(`'${t}'`), 'rls ' + t);
    assert(/'receipts'/.test(sb) && /public\s*[,)]?\s*.*false/i.test(sb.replace(/\n/g, ' ')), 'private bucket');
  });

  // ----------------------------------------------------------
  section('DB 어댑터 (electron/db.js)');
  await it("'?' → $1, $2 (문자열 안의 ?는 그대로)", () => {
    assertEqual(toPgParams("SELECT * FROM t WHERE a=? AND b='?' AND c=?"), "SELECT * FROM t WHERE a=$1 AND b='?' AND c=$2", 'converted');
  });
  await it('숫자 열(bigint/count)이 숫자로 돌아옴', async () => {
    const r = await db.one('SELECT COUNT(*) AS c, SUM(id) AS s FROM catalog');
    assertEqual(typeof r.c, 'number', 'count'); assertEqual(typeof r.s, 'number', 'sum bigint');
  });
  await it('트랜잭션 오류 시 전부 취소', async () => {
    const before = await count('customers');
    await assertRejects(db.tx(async t => {
      await t.run("INSERT INTO customers (cust_id,type,name) VALUES ('C-77','individual','A')");
      await t.run("INSERT INTO customers (cust_id,type,name) VALUES ('C-77','individual','B')");
    }), /duplicate|unique/i);
    assertEqual(await count('customers'), before, 'rolled back');
  });

  // ----------------------------------------------------------
  section('기본 데이터 (고객, 제품, 재고, 지출)');
  await freshDb();
  await it('고객 등록과 중복 cust_id 거부', async () => {
    await db.run("INSERT INTO customers (cust_id,type,name,phone,address) VALUES (?,?,?,?,?)", ['C-01', 'individual', '김민수', '416-555-1001', '120 Bloor St W']);
    await db.run("INSERT INTO customers (cust_id,type,name,discount_rate) VALUES ('I-01','business','KCC',10)");
    assertEqual((await db.one("SELECT discount_rate FROM customers WHERE cust_id='I-01'")).discount_rate, 10, 'discount');
    await assertRejects(db.run("INSERT INTO customers (cust_id,type,name) VALUES ('C-01','individual','dup')"), /duplicate|unique/i);
  });
  await it('빈 값 기본값, 특수 문자와 유니코드 보존', async () => {
    await db.run("INSERT INTO customers (cust_id,type,name,address) VALUES ('C-88','individual','한국어テスト',?)", ['🏠 123 "Main" St & <Suite>']);
    const c = await db.one("SELECT * FROM customers WHERE cust_id='C-88'");
    assertEqual(c.phone, '', 'empty default'); assertEqual(c.address, '🏠 123 "Main" St & <Suite>', 'preserved');
  });
  await it('GPS 좌표 (실수)', async () => {
    await db.run("UPDATE customers SET lat=43.6706, lng=-79.3929 WHERE cust_id='C-01'");
    const c = await db.one("SELECT lat,lng FROM customers WHERE cust_id='C-01'");
    assertClose(c.lat, 43.6706, 1e-4, 'lat'); assertClose(c.lng, -79.3929, 1e-4, 'lng');
  });
  await it('제품 가격 저장과 수정', async () => {
    await db.run("INSERT INTO catalog (name,price) VALUES ('불고기 정식',18.99)");
    await db.run("UPDATE catalog SET price=19.99 WHERE name='불고기 정식'");
    assertEqual((await db.one("SELECT price FROM catalog WHERE name='불고기 정식'")).price, 19.99, 'price');
  });
  await it('저재고 알림 조회', async () => {
    await db.run("INSERT INTO material_db (name) VALUES ('쌀')");
    await db.run("INSERT INTO materials (material_db_id,name,quantity,uom,alert_qty) VALUES (1,'쌀',5,'Kg',10)");
    assertEqual((await db.query('SELECT * FROM materials WHERE quantity<=alert_qty AND alert_qty>0')).length, 1, 'alert');
  });
  await it('Expense 삭제 시 품목 라인도 삭제', async () => {
    const eid = (await db.one("INSERT INTO expenses (name,amount,date) VALUES ('식자재',15,'2026-12-01') RETURNING id")).id;
    await db.run("INSERT INTO expense_items (expense_id,line_no,description,amount) VALUES (?,1,'A',10),(?,2,'B',5)", [eid, eid]);
    await db.run('DELETE FROM expenses WHERE id=?', [eid]);
    assertEqual(await count('expense_items'), 0, 'cascade');
  });
  await it('월별 집계는 SUBSTR로 (PostgreSQL에서 동작)', async () => {
    await db.run("INSERT INTO purchase_orders (customer_id,order_date,total,tax_hst) VALUES (1,'2026-01-08',113,13),(1,'2026-01-10',226,26),(1,'2026-02-01',50,0)");
    const m = await db.query("SELECT SUBSTR(order_date,6,2) AS m, SUM(total) AS t FROM purchase_orders GROUP BY SUBSTR(order_date,6,2) ORDER BY m");
    assertEqual(m.length, 2, 'months'); assertEqual(m[0].m, '01', 'jan'); assertEqual(m[0].t, 339, 'jan total');
  });

  // ----------------------------------------------------------
  section('PO 저장 트랜잭션 (electron/po-service.js)');
  await freshDb();
  await db.run("INSERT INTO customers (cust_id,type,name) VALUES ('C-01','individual','김민수')");
  await db.run("INSERT INTO catalog (name,price) VALUES ('불고기',18.99),('비빔밥',15.99)");
  const base = { customerId: 1, orderDate: '2026-12-12', discount: 10, discountType: '%', hstRate: 13, paymentMethod: 'CASH',
    items: [{ catId: 1, name: '불고기', qty: 2, price: 18.99 }, { catId: 2, name: '비빔밥', qty: 1, price: 15.99 }] };
  let poId;
  await it('금액을 main에서 다시 계산', async () => {
    poId = (await svc.savePO(db, base)).id;
    const po = await db.one('SELECT * FROM purchase_orders WHERE id=?', [poId]);
    assertClose(po.subtotal, 53.97, 0.001, 'subtotal'); assertClose(po.tax_hst, 6.31, 0.001, 'hst'); assertClose(po.total, 54.88, 0.001, 'total');
    assertEqual(await count('po_items', 'po_id=?', [poId]), 2, 'items'); assertEqual(po.payment_status, 'Unpaid', 'status');
  });
  await it('품목 저장 중 오류가 나면 PO 전체가 취소됨', async () => {
    const before = await count('purchase_orders');
    await assertRejects(svc.savePO(db, { ...base, items: [{ catId: 1, name: 'x', qty: 1e12, price: 1 }] }));
    assertEqual(await count('purchase_orders'), before, 'no partial PO');
  });
  await it('수정 실패 시 기존 품목이 그대로 남음', async () => {
    await assertRejects(svc.savePO(db, { ...base, id: poId, items: [{ catId: 1, name: 'x', qty: 1e12, price: 1 }] }));
    assertEqual(await count('po_items', 'po_id=?', [poId]), 2, 'items kept');
  });
  await it('결제 추가 → Partial → Paid', async () => {
    assertEqual((await svc.addPayment(db, poId, 20, '2026-12-12', '')).status, 'Partial', 'partial');
    assertEqual((await svc.addPayment(db, poId, 34.88, '2026-12-12', '')).status, 'Paid', 'paid');
  });
  await it('PO 금액을 올리면 결제 상태가 Partial로 다시 계산됨', async () => {
    await svc.savePO(db, { ...base, id: poId, items: [...base.items, { catId: 2, name: '비빔밥', qty: 1, price: 15.99 }] });
    const po = await db.one('SELECT payment_status,paid_amount FROM purchase_orders WHERE id=?', [poId]);
    assertEqual(po.payment_status, 'Partial', 'recalc'); assertClose(po.paid_amount, 54.88, 0.001, 'paid kept');
  });
  await it('결제 기록 삭제 시 재계산', async () => {
    const logId = (await db.one('SELECT id FROM payment_log WHERE po_id=? ORDER BY id DESC LIMIT 1', [poId])).id;
    const r = await svc.deletePayment(db, poId, logId);
    assertClose(r.paid, 20, 0.001, 'paid'); assertEqual(r.status, 'Partial', 'status');
  });
  await it('취소 지정과 해제', async () => {
    const st = async () => (await db.one('SELECT payment_status FROM purchase_orders WHERE id=?', [poId])).payment_status;
    await assertRejects(svc.savePO(db, { ...base, id: poId, cancelled: true }), /입금 기록이 있는/); await assertRejects(svc.cancelPO(db, poId, true), /입금 기록이 있는/);
    for (const l of (await db.query('SELECT id FROM payment_log WHERE po_id=?', [poId]))) await svc.deletePayment(db, poId, l.id);
    await svc.cancelPO(db, poId, true); assertEqual(await st(), 'Cancelled', 'cancelled'); await svc.cancelPO(db, poId, false); assertEqual(await st(), 'Unpaid', 'back');
    await svc.savePO(db, { ...base, id: poId, cancelled: true }); assertEqual(await st(), 'Cancelled', 'cancelled'); await svc.savePO(db, { ...base, id: poId, cancelled: true });
    await svc.addPayment(db, poId, 1, '2026-12-12', ''); assertEqual(await st(), 'Cancelled', 'stays');
    await svc.savePO(db, { ...base, id: poId, cancelled: false }); assertEqual(await st(), 'Partial', 'recalculated');
  });
  await it('소수 계산 오차 없이 DB와 같은 금액 (0.5센트 경계)', async () => {
    for (const items of [[{ catId: 1, name: 'a', qty: 212.65, price: 29.89 }], [{ catId: 1, name: 'a', qty: 1156.5, price: 17.43 }], [{ catId: 1, name: 'a', qty: 1.5, price: 0.67 }]]) {
      const d = (await db.one("SELECT round(CAST(? AS NUMERIC)*CAST(? AS NUMERIC),2) AS v", [String(items[0].qty), String(items[0].price)])).v;
      assertEqual(svc.calcTotals(items, 0, '$', 0).total, Number(d), JSON.stringify(items));
    }
  });
  await it('마이너스 할인, 단가, HST는 거부', async () => {
    for (const x of [{ discount: -5, discountType: '$' }, { hstRate: -13 }, { items: [{ catId: 1, name: 'a', qty: 1, price: -1 }] }]) await assertRejects(svc.savePO(db, { ...base, ...x }), /0 이상/);
  });
  await it('삭제된 제품이 든 주문을 고쳐도 그 품목이 남음', async () => {
    const id = (await svc.savePO(db, { ...base, discount: 0, items: [{ catId: null, name: '지운 제품', qty: 2, price: 7 }] })).id;
    assertEqual((await db.one('SELECT subtotal FROM purchase_orders WHERE id=?', [id])).subtotal, 14, 'kept'); await svc.deletePO(db, id);
  });
  await it('할인이 합계보다 크면 거부', async () => {
    await assertRejects(svc.savePO(db, { ...base, discount: 999, discountType: '$' }), /할인이 소계보다/);
  });
  await it('PO 삭제 시 품목과 결제 기록도 삭제', async () => {
    await svc.deletePO(db, poId);
    assertEqual(await count('po_items', 'po_id=?', [poId]), 0, 'items'); assertEqual(await count('payment_log', 'po_id=?', [poId]), 0, 'payments');
  });

  // ----------------------------------------------------------
  section('Expense 저장 + 품목 수정 (po-service.saveExpense)');
  await freshDb();
  let expId;
  await it('새 Expense와 품목 라인을 함께 저장 (빈 줄은 빠짐)', async () => {
    const r = await svc.saveExpense(db, { name: ' Galleria ', amount: '24.68', date: '2026-12-16', hstRate: 13, hst: '0.37', note: 'n', receiptPath: '2026/12/a.jpg',
      items: [{ description: 'TOFU', qty: 2, unit_price: 1.99, amount: 3.98 }, { description: '', amount: 0 }, { description: 'SOAP', qty: 1, unitPrice: 2.99, amount: 2.99 }] });
    expId = r.id;
    const e = await db.one('SELECT * FROM expenses WHERE id=?', [expId]);
    assertEqual(e.name, 'Galleria', 'trim'); assertClose(e.tax_hst, 0.37, 1e-9, 'hst amount kept as entered'); assertEqual(e.receipt_path, '2026/12/a.jpg', 'receipt');
    const it2 = await db.query('SELECT line_no,description,unit_price FROM expense_items WHERE expense_id=? ORDER BY line_no', [expId]);
    assertEqual(it2.length, 2, 'lines'); assertEqual(it2[1].line_no, 2, 'renumbered'); assertClose(it2[1].unit_price, 2.99, 1e-9, 'unitPrice alias');
  });
  await it('수정하면 품목을 화면의 목록으로 바꿈 (고치기, 지우기, 추가)', async () => {
    await svc.saveExpense(db, { id: expId, name: 'Galleria', amount: 30, date: '2026-12-16', hst: 0.37,
      items: [{ description: 'TOFU x3', qty: 3, unit_price: 1.99, amount: 5.97 }, { description: 'KIMCHI', qty: 1, unit_price: 9.99, amount: 9.99 }, { description: 'RICE', qty: 1, unit_price: 14.04, amount: 14.04 }] });
    const it2 = await db.query('SELECT description FROM expense_items WHERE expense_id=? ORDER BY line_no', [expId]);
    assertEqual(it2.map(i => i.description).join(','), 'TOFU x3,KIMCHI,RICE', 'replaced');
    assertEqual((await db.one('SELECT amount FROM expenses WHERE id=?', [expId])).amount, 30, 'amount');
    await svc.saveExpense(db, { id: expId, name: 'Galleria', amount: 30, date: '2026-12-16', hst: 0.37, items: [] });
    assertEqual(await count('expense_items', 'expense_id=?', [expId]), 0, 'all removed');
  });
  await it('잘못된 값이면 저장하지 않고 기존 품목도 그대로', async () => {
    await svc.saveExpense(db, { id: expId, name: 'G', amount: 1, date: '2026-12-16', hst: 0, items: [{ description: 'A', amount: 1 }] });
    await assertRejects(svc.saveExpense(db, { id: expId, name: ' ', amount: 1, date: '2026-12-16', items: [] }), /지출명/);
    await assertRejects(svc.saveExpense(db, { id: expId, name: 'G', amount: 1, date: '', items: [] }), /날짜/);
    await assertRejects(svc.saveExpense(db, { id: expId, name: 'G', amount: -1, date: '2026-12-16', items: [] }), /금액/);
    await assertRejects(svc.saveExpense(db, { id: 99999, name: 'G', amount: 1, date: '2026-12-16', items: [{ description: 'B', amount: 1 }] }), /찾지 못했습니다/);
    assertEqual(await count('expense_items', 'expense_id=?', [expId]), 1, 'kept'); assertEqual(await count('expense_items'), 1, 'nothing for missing expense');
  });
  await it('화면은 Expense를 saveExpense로 저장 (SQL 직접 실행 안 함)', () => {
    assert(/api\.saveExpense\(/.test(APP) && !/INSERT INTO expenses|UPDATE expenses SET/.test(APP), 'app.js');
    assert(/window\.editExpense=id=>openExpenseModal\(id\)/.test(APP), 'edit opens modal with items');
  });

  // ----------------------------------------------------------
section('거래처: 이름, 전화, 주소, 노트 (같은 이름은 A, B, C)');
  await freshDb();
  {
    const add = (name, x = {}) => svc.addCustomer(db, { name, ...x });
    const names = async () => (await db.query('SELECT name FROM customers ORDER BY id')).map(c => c.name).join(',');
    await it('이름, 전화, 주소, 노트만 저장', async () => {
      const r = await add(' 김민수 ', { phone: '416-555-1001', address: '120 Bloor St W', note: '땅콩 알레르기' });
      assertEqual(r.name, '김민수', 'plain name for the first');
      const c = await db.one('SELECT name,base_name,phone,address,note FROM customers WHERE id=?', [r.id]);
      assertEqual([c.name, c.base_name, c.phone, c.address, c.note].join('|'), '김민수|김민수|416-555-1001|120 Bloor St W|땅콩 알레르기', 'fields');
      await assertRejects(add('  '), /이름을 입력/);
    });
    await it('같은 이름이면 먼저 물어보고, 다른 사람이면 A, B, C로 이어짐', async () => {
      const q = await add('김민수');
      assert(q.needConfirm && q.same[0].phone === '416-555-1001', 'asks first with the existing customer');
      assertEqual((await db.one('SELECT COUNT(*) AS n FROM customers')).n, 1, 'not saved yet');
      assertEqual((await add('김민수', { confirm: true })).name, '김민수 B', 'B');
      assertEqual((await add('김민수', { confirm: true })).name, '김민수 C', 'C');
      assertEqual(await names(), '김민수 A,김민수 B,김민수 C', 'first becomes A');
      await add('이영희'); assert((await names()).endsWith(',이영희'), 'other names untouched');
    });
    await it('중간 사람을 지워도 글자가 다시 쓰이지 않고, Z 다음은 숫자', async () => {
      await db.run("DELETE FROM customers WHERE name='김민수 B'");
      assertEqual((await add('김민수', { confirm: true })).name, '김민수 D', 'no reuse');
      await db.run("UPDATE customers SET name='김민수 Z' WHERE name='김민수 D'");
      assertEqual((await add('김민수', { confirm: true })).name, '김민수 27', 'after Z');
    });
    await it('수정: 이름이 그대로면 글자 유지, 다른 이름과 겹치면 다시 붙임, 동시 수정은 거부', async () => {
      const a = await db.one("SELECT id,row_version FROM customers WHERE name='김민수 A'");
      const r = await svc.updateCustomer(db, { id: a.id, name: '김민수', phone: '1', address: 'x', note: '맵지 않게', version: a.row_version });
      assertEqual(r.name, '김민수 A', 'letter kept');
      await assertRejects(svc.updateCustomer(db, { id: a.id, name: '김민수', version: a.row_version }), /먼저 변경/);
      assertEqual((await svc.updateCustomer(db, { id: a.id, name: '이영희' })).name, '이영희 B', 'joins the other group');
      assert((await names()).split(',').includes('이영희 A'), 'other becomes A');
    });
    await it('두 컴퓨터에서 동시에 등록해도 글자와 번호가 겹치지 않음', async () => {
      const r = await Promise.all([1, 2, 3, 4].map(() => add('박', { confirm: true })));
      assertEqual(new Set(r.map(x => x.custId)).size, 4, 'ids'); assertEqual(new Set((await db.query("SELECT name FROM customers WHERE base_name='박'")).map(x => x.name)).size, 4, 'names');
    });
    await it('예전에 등록한 같은 이름은 setup.sql을 다시 실행할 때 A, B를 붙임', async () => {
      await db.run("INSERT INTO customers (cust_id,type,name) VALUES ('C-90','individual','최'),('C-91','individual','최'),('C-92','individual','한')");
      const sql = SETUP.split('-- ===== SUPABASE ONLY BELOW =====')[0];
      await pg.exec(sql); await pg.exec(sql);
      assertEqual((await db.query("SELECT name FROM customers WHERE cust_id IN ('C-90','C-91','C-92') ORDER BY id")).map(c => c.name).join(','), '최 A,최 B,한', 'once');
    });
  }

  // ----------------------------------------------------------
  section('제품 재고 (만든 것 − 미배달 주문)');
  await freshDb();
  {
    const J = async (sql, p) => { const r = (await db.one(sql, p)).r; return typeof r === 'string' ? JSON.parse(r) : r; };
    const kim = (await db.one("INSERT INTO catalog (name,price,unit) VALUES ('김치',12,'kg') RETURNING id")).id;
    const cu = await svc.addCustomer(db, { name: '김민수' });
    const have = async () => Number((await db.one('SELECT COALESCE(SUM(qty),0) AS q FROM stock_moves WHERE catalog_id=?', [kim])).q);
    // 현재고 − 미배달 주문 (현황의 '생산 계획'과 같은 계산)
    const free = async () => (await have()) - Number((await db.one('SELECT COALESCE(SUM(pi.qty),0) AS q FROM po_items pi JOIN purchase_orders po ON po.id=pi.po_id WHERE COALESCE(po.delivered,0)=0')).q);
    const po = async qty => (await svc.savePO(db, { customerId: cu.id, orderDate: '2026-12-25', deliveryDate: '2026-12-26', items: [{ catId: kim, name: '김치', qty, price: 12 }] })).id;
    let a, b;
    await it('5kg 만들어 두고 3kg 주문이 들어오면 2kg 남음', async () => {
      assertEqual(await free(), 0, 'nothing yet');
      assertEqual((await svc.addStock(db, kim, 'make', 5)).onHand, 5, 'made');
      a = await po(3); assertEqual(await have(), 5, 'not deducted before delivery'); assertEqual(await free(), 2, 'free');
      b = await po(4); assertEqual(await free(), -2, 'must make 2 more');
    });
    await it('배달하면 재고에서 빠지고, 취소하면 돌아옴. 재고보다 많이 배달해도 0 아래로 내려가지 않음', async () => {
      await db.run('UPDATE purchase_orders SET delivered=1 WHERE id=?', [a]); assertEqual(await have(), 2, 'delivered'); assertEqual(await free(), -2, 'same need');
      await db.run('UPDATE purchase_orders SET delivered=0 WHERE id=?', [a]); assertEqual(await have(), 5, 'undone');
      await J('SELECT set_delivered(?,?) AS r', [a, true]); await J('SELECT set_delivered(?,?) AS r', [b, true]);
      assertEqual(await have(), 0, 'never negative'); assertEqual(await free(), 0, 'nothing left to make');
    });
    await it('배달한 주문의 수량을 고치거나, 취소하거나, 지우면 재고도 맞춰짐', async () => {
      await svc.savePO(db, { id: a, customerId: cu.id, orderDate: '2026-12-25', items: [{ catId: kim, name: '김치', qty: 1, price: 12 }] });
      assertEqual(await have(), 2, '3 → 1');
      await db.run("UPDATE purchase_orders SET payment_status='Cancelled' WHERE id=?", [b]); assertEqual(await have(), 4, 'cancelled order returns 2');
      await assertRejects(svc.deletePO(db, a), /가장 최근 주문만/); await svc.deletePO(db, b); await svc.deletePO(db, a); assertEqual(await have(), 5, 'deleted order returns 1');
      const d = await db.one("SELECT id FROM audit_log WHERE table_name='purchase_orders' AND action='DELETE' ORDER BY id DESC LIMIT 1");
      await J('SELECT restore_deleted(?) AS r', [d.id]); assertEqual(await have(), 4, 'restored order deducts again');
    });
    await it('재고 실사 조정, 빼기, 방금 기록 취소, 잘못된 값 거부', async () => {
      assertEqual((await svc.addStock(db, kim, 'set', 10)).onHand, 10, 'set');
      const u = await svc.addStock(db, kim, 'use', 2.5, '상함'); assertEqual(u.onHand, 7.5, 'use');
      assertEqual((await svc.deleteStockMove(db, u.moveId)).onHand, 10, 'undo');
      await assertRejects(svc.addStock(db, kim, 'use', 11), /현재고를 초과/);
      await assertRejects(svc.addStock(db, kim, 'make', 0), /0보다/);
      const sale = await db.one("SELECT id FROM stock_moves WHERE kind='sale' LIMIT 1");
      await assertRejects(svc.deleteStockMove(db, sale.id), /배달 완료를 취소/);
    });
    await it('제품을 지웠다가 되돌리면 재고 기록도 돌아옴', async () => {
      await db.run('DELETE FROM catalog WHERE id=?', [kim]);
      const d = await db.one("SELECT id FROM audit_log WHERE table_name='catalog' AND action='DELETE' ORDER BY id DESC LIMIT 1");
      await J('SELECT restore_deleted(?) AS r', [d.id]); assertEqual(await have(), 10, 'moves restored');
    });
    await it('제품별 HST: 김치(안 붙음)와 과세 제품을 섞고 할인해도 DB, 컴퓨터, 휴대폰이 같음', async () => {
      const core = await import(require('url').pathToFileURL(path.join(ROOT, 'docs/core.js')).href);
      const [k, m] = [(await db.one("INSERT INTO catalog (name,price,taxable) VALUES ('무김치',12,0) RETURNING id")).id, (await db.one("INSERT INTO catalog (name,price,taxable) VALUES ('제육',15,1) RETURNING id")).id];
      const cat = [{ id: k, price: 12, taxable: 0 }, { id: m, price: 15, taxable: 1 }];
      const mk = async (lines, d, dt) => J('SELECT create_po(?,?,?,CAST(? AS JSONB),?,?,?,?,?) AS r', [cu.id, '2026-12-26', '', JSON.stringify(lines), 'CASH', '', d, dt, 13]);
      assertEqual((await mk([{ catId: k, qty: 3 }], 0, '$')).hst, 0, 'kimchi only: no HST');
      const mix = await mk([{ catId: k, qty: 2 }, { catId: m, qty: 1 }], 0, '$'); assertEqual(mix.hst, 1.95, '13% of 15 only'); assertEqual(mix.total, 40.95, 'total');
      for (let i = 0; i < 150; i++) {
        const lines = [{ catId: k, qty: (1 + i % 7) / 2 }, { catId: m, qty: (3 + i % 11) / 4 }], pct = i % 3 ? (i % 40) / 2 : 0;
        const a = await mk(lines, pct, '%'), b = svc.calcTotals(lines.map(l => ({ ...l, price: l.catId === k ? 12 : 15, taxable: l.catId === k ? 0 : 1 })), pct, '%', 13), c = core.orderPreview(lines, cat, 13, { discount: pct, type: '%' });
        assert(a.total === b.total && c.total === b.total && a.hst === b.hst, JSON.stringify([lines, pct, a.total, b.total, c.total]));
      }
      await db.run('UPDATE catalog SET taxable=1 WHERE id=?', [k]);
      assertEqual((await db.one('SELECT SUM(taxable) AS s FROM po_items WHERE po_id=? AND catalog_id=?', [mix.id, k])).s, 0, 'past orders keep their own setting');
    });
    await it('환불 · 반품: 입금액은 돌려주고, 미수금에서는 빼고, 매출과 HST에서 빠짐', async () => {
      const [k, m] = (await db.query("SELECT id FROM catalog WHERE name IN ('무김치','제육') ORDER BY id")).map(x => x.id);
      await db.run('UPDATE catalog SET taxable=0 WHERE id=?', [k]); for (const x of await db.query('SELECT id FROM purchase_orders ORDER BY id DESC')) await svc.deletePO(db, x.id);
      const sale = async () => db.one("SELECT SUM(total-tax_hst) AS s,SUM(tax_hst) AS h,SUM(CASE WHEN total-paid_amount>0.004 THEN total-paid_amount ELSE 0 END) AS due FROM purchase_orders");
      const stock = async () => Number((await db.one('SELECT COALESCE(SUM(qty),0) AS q FROM stock_moves WHERE catalog_id=?', [k])).q);
      await svc.addStock(db, k, 'set', 10);
      const id = (await svc.savePO(db, { customerId: cu.id, orderDate: '2026-12-20', hstRate: 13, discount: 10, discountType: '%', items: [{ catId: k, name: '무김치', qty: 3, price: 12, taxable: 0 }, { catId: m, name: '제육', qty: 2, price: 15, taxable: 1 }] })).id;
      const total = (await db.one('SELECT total FROM purchase_orders WHERE id=?', [id])).total; assertEqual(total, 62.91, '66 - 6.6 + 3.51');
      const first = await db.one('SELECT MIN(id) AS i FROM po_items WHERE po_id=?', [id]); await assertRejects(svc.refundPO(db, { poId: id, items: [{ itemId: first.i, qty: 1 }], date: '2026-12-26' }), /미배달 주문은/);
      await J('SELECT set_delivered(?,true) AS r', [id]); assertEqual(await stock(), 7, 'delivered');
      await svc.addPayment(db, id, 50, '2026-12-20', '현금');
      const its = await db.query('SELECT id,product_name FROM po_items WHERE po_id=? ORDER BY id', [id]);
      const dry = await svc.refundPO(db, { poId: id, items: [{ itemId: its[0].id, qty: 1 }], date: '2026-12-26', dry: true });
      assertEqual([dry.total, dry.hst, dry.offset, dry.cash].join(), '10.8,0,10.8,0', 'comes off the unpaid 12.91'); assertEqual((await db.one("SELECT COUNT(*) AS n FROM purchase_orders WHERE kind='refund'")).n, 0, 'dry run saves nothing');
      const r1 = await svc.refundPO(db, { poId: id, items: [{ itemId: its[0].id, qty: 1 }], date: '2026-12-26', method: '현금', note: '상함', restock: true });
      let s = await sale(); assertEqual([s.s, s.h, s.due].join(), '48.6,3.51,2.11', 'after return 1'); assertEqual(await stock(), 8, 'back in stock');
      await assertRejects(svc.refundPO(db, { poId: id, items: [{ itemId: its[0].id, qty: 2.5 }], date: '2026-12-26' }), /2까지/);
      await assertRejects(svc.savePO(db, { id, customerId: cu.id, orderDate: '2026-12-20', items: [{ catId: k, name: 'x', qty: 1, price: 1 }] }), /환불이 등록된/);
      await assertRejects(svc.deletePO(db, id), /환불이 등록된/);
      const log = await db.one('SELECT id FROM payment_log WHERE po_id=? AND refund_id IS NOT NULL', [id]); await assertRejects(svc.deletePayment(db, id, log.id), /환불에 연결된/);
      const r2 = await svc.refundPO(db, { poId: id, amount: 5, date: '2026-12-26', method: '이체' }); assertEqual([r2.offset, r2.cash].join(), '2.11,2.89', 'money only');
      const r3 = await svc.refundPO(db, { poId: id, items: [{ itemId: its[0].id, qty: 2 }, { itemId: its[1].id, qty: 2 }], date: '2026-12-26', method: '체크' });
      s = await sale(); assertEqual([s.s, s.h, s.due].join(), '0,0,0', 'everything refunded, not a cent left'); assertEqual((await db.one('SELECT SUM(amount) AS a FROM payment_log')).a, 0, 'money in = money out');
      await assertRejects(svc.refundPO(db, { poId: id, amount: 1, date: '2026-12-26' }), /까지입니다/);
      for (const x of [r3, r2, r1]) await svc.deletePO(db, x.id);
      const po = await db.one('SELECT paid_amount,payment_status FROM purchase_orders WHERE id=?', [id]); assertEqual([po.paid_amount, po.payment_status].join(), '50,Partial', 'deleting refunds restores the order'); assertEqual(await stock(), 7, 'stock too');
      const d = await db.one("SELECT id FROM audit_log WHERE table_name='purchase_orders' AND action='DELETE' ORDER BY id DESC LIMIT 1"); await assertRejects(db.query('SELECT restore_deleted(?) AS r', [d.id]), /다시 등록하세요/);
      const e = await svc.saveExpense(db, { name: 'Costco', date: '2026-12-26', amount: 20, hst: 2.6, refund: true }); const x = await db.one('SELECT amount,tax_hst FROM expenses WHERE id=?', [e.id]); assertEqual([x.amount, x.tax_hst].join(), '-20,-2.6', 'refund received for a purchase');
    });
    await it('환불 세금 검산: 어떤 순서로 환불해도 HST를 두 번 빼지 않고, 전부 환불하면 매출 · HST · 입금이 모두 0', async () => {
      const [k, m] = (await db.query("SELECT id FROM catalog WHERE name IN ('무김치','제육') ORDER BY id")).map(x => x.id), cents = n => Math.round(Number(n) * 100);
      const mk = async (o = {}) => { const id = (await svc.savePO(db, { customerId: cu.id, orderDate: '2026-12-20', hstRate: 13, items: [{ catId: k, name: '무김치', qty: 1, price: 12, taxable: 0 }, { catId: m, name: '제육', qty: 1, price: 15, taxable: 1 }], ...o })).id;
        await J('SELECT set_delivered(?,true) AS r', [id]); return { id, its: await db.query('SELECT id,qty,price,taxable FROM po_items WHERE po_id=? ORDER BY id', [id]) }; };
      const rf = (id, o) => svc.refundPO(db, { poId: id, date: '2026-12-26', method: '현금', ...o });
      // 손으로 계산한 값과 비교: 비과세 품목은 HST 없이, 과세 품목은 13%를 더해 환불
      let a = await mk(); let x = await rf(a.id, { items: [{ itemId: a.its[0].id, qty: 1 }], dry: true }); assertEqual([x.total, x.hst].join(), '12,0', 'zero-rated item');
      x = await rf(a.id, { items: [{ itemId: a.its[1].id, qty: 1 }], dry: true }); assertEqual([x.total, x.hst].join(), '16.95,1.95', 'taxable item');
      x = await rf(a.id, { amount: 10 }); assertEqual(x.hst, 0.67, 'amount: 10 x 1.95 / 28.95');
      x = await rf(a.id, { items: [{ itemId: a.its[1].id, qty: 1 }] }); assertEqual([x.total, x.hst].join(), '16.28,1.28', 'HST already refunded is not refunded again');
      let seed = 7; const rnd = n => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
      for (let t = 0; t < 60; t++) {
        const o = await mk({ discount: rnd(3) ? 0 : rnd(30), discountType: '%', items: [{ catId: k, name: 'k', qty: 1 + rnd(4), price: 1 + rnd(3000) / 100, taxable: 0 }, { catId: m, name: 'm', qty: (1 + rnd(8)) / 2, price: 1 + rnd(3000) / 100, taxable: 1 }] });
        const po = await db.one('SELECT total,tax_hst FROM purchase_orders WHERE id=?', [o.id]); if (rnd(2)) await svc.addPayment(db, o.id, rnd(2) ? po.total : Math.max(0.01, Math.floor(po.total * 50) / 100), '2026-12-20', '현금');
        const check = async (label, done) => { const q = await db.one('SELECT SUM(total) AS t,SUM(tax_hst) AS h FROM purchase_orders WHERE id=? OR ref_po_id=?', [o.id, o.id]);
          assert(cents(q.t) >= 0 && cents(q.h) >= 0 && cents(q.h) <= cents(q.t), label + ' ' + JSON.stringify([t, q])); if (done) assert(!cents(q.t) && !cents(q.h), 'all refunded ' + JSON.stringify([t, q])); return q; };
        for (let n = 0; n < 3; n++) {
          const left = cents((await check('step')).t); if (!left) break;
          if (rnd(2)) await rf(o.id, { amount: (1 + rnd(left)) / 100 });
          else { const i = o.its[rnd(2)], back = Number((await db.one('SELECT COALESCE(-SUM(qty),0) AS q FROM po_items WHERE ref_item_id=?', [i.id])).q); if (i.qty - back >= 0.5) await rf(o.id, { items: [{ itemId: i.id, qty: 0.5 }] }); }
          await check('after');
        }
        const left = cents((await check('last')).t); if (left) await rf(o.id, { amount: left / 100 }); await check('end', true);
        const pay = await db.one('SELECT SUM(l.amount) AS a FROM payment_log l JOIN purchase_orders p ON p.id=l.po_id WHERE p.id=? OR p.ref_po_id=?', [o.id, o.id]); assertEqual(cents(pay.a || 0), 0, 'money in = money out ' + t);
      }
    });
    await it('지출 검산: 매입 환불은 비용 항목별 합계와 HST에서 빠지고, 직접 입력한 HST를 그대로 저장', async () => {
      await db.run('DELETE FROM expenses');
      for (const e of [{ category: '8320', amount: 100, hst: 0 }, { category: '8320', amount: 53.27, hst: 2.31 }, { category: '8320', amount: 20, hst: 1.3, refund: true }, { category: '9220', amount: 80, hst: 10.4, hstRate: 13 }]) await svc.saveExpense(db, { name: 'x', date: '2026-12-26', ...e });
      const r = await db.query('SELECT category,SUM(amount) AS a,SUM(tax_hst) AS h FROM expenses GROUP BY category ORDER BY category');
      assertEqual(r.map(x => [x.category, x.a, x.h].join('/')).join(), '8320/133.27/1.01,9220/80/10.4', 'by category');
      const run = (amt, rate, hst, fn) => { const f = { '#expA': { value: amt }, '#expHST': { value: rate }, '#expHSTAmt': { value: hst } }; const w = {}; new Function('window', '$', 'r2', 'calcExpTotal', APP.match(/window\.expRateChanged=[\s\S]*?\n\};/)[0] + 'const expRateChanged=window.expRateChanged;' + APP.match(/window\.expAmtChanged=.*/)[0] + APP.match(/window\.expHstTyped=.*/)[0])(w, s => f[s], n => Math.round((n + 1e-9) * 100) / 100, () => 0); w[fn](); return f['#expHST'].value + '/' + f['#expHSTAmt'].value; };
      assertEqual(run('120', '', '2.31', 'expAmtChanged'), '/2.31', 'typed HST survives an amount change'); assertEqual(run('120', '13', '1', 'expAmtChanged'), '13/15.60', 'rate chosen: follows the amount'); assertEqual(run('120', '13', '5', 'expHstTyped'), '/5', 'typing HST clears the rate');
    });
    await it('제품의 HST 기본값은 미적용: v6.3.0에서 올라올 때 한 번만 바꾸고, 다시 실행해도 설정을 유지', async () => {
      await db.run("ALTER TABLE catalog ALTER COLUMN taxable SET DEFAULT 1"); await db.run('UPDATE catalog SET taxable=1');
      await pg.exec(CORE_SQL); assertEqual((await db.one('SELECT SUM(taxable) AS s FROM catalog')).s, 0, 'switched off once');
      await db.run("UPDATE catalog SET taxable=1 WHERE name='제육'"); await pg.exec(CORE_SQL); assertEqual((await db.one('SELECT SUM(taxable) AS s FROM catalog')).s, 1, 'user setting kept');
      assertEqual((await db.one("INSERT INTO catalog (name,price) VALUES ('새 제품',1) RETURNING taxable")).taxable, 0, 'new product');
    });
    await it('판매 단위: 단위별 단가를 넣고, 재고는 무게(kg)로 빠지고, 환불과 수정도 맞음', async () => {
      const core = await import(require('url').pathToFileURL(path.join(ROOT, 'docs/core.js')).href);
      assertEqual(APP.match(/const UNITS=(\[.*?\]);/)[1].replace(/'/g, '"'), JSON.stringify(core.UNITS), 'same list on both'); assertEqual(core.UNITS.length, 12, '12 weights');
      for (const [u, kg] of [['400g', 0.4], ['1.5kg', 1.5], ['20kg', 20], ['30lb', 13.608], ['', 1], ['박스', 1]]) assertEqual(Number((await db.one('SELECT round(unit_kg(?),3) AS k', [u])).k), kg, u);
      const products = read('supabase/products.sql'), before = Number((await db.one('SELECT COUNT(*) AS n FROM catalog')).n);
      await pg.exec(products); await pg.exec(products); assertEqual(Number((await db.one('SELECT COUNT(*) AS n FROM catalog')).n), before + 16, '16 products, no duplicates');
      const k = (await db.one("SELECT id,taxable FROM catalog WHERE name='맛김치'")); assertEqual(k.taxable, 0, 'no HST');
      await db.run('UPDATE catalog SET prices=? WHERE id=?', ['{"1kg":12,"400g":6}', k.id]); await svc.addStock(db, k.id, 'make', 20);
      const stock = async () => Number((await db.one('SELECT SUM(qty) AS q FROM stock_moves WHERE catalog_id=?', [k.id])).q);
      const mk = items => J('SELECT create_po(?,?,?,CAST(? AS JSONB)) AS r', [cu.id, '2026-12-26', '', JSON.stringify(items)]);
      const po = await mk([{ catId: k.id, unit: '1kg', qty: 3 }, { catId: k.id, unit: '400g', qty: 5 }, { catId: k.id, unit: '30lb', qty: 1, price: 150 }]); assertEqual(po.total, 216, '36 + 30 + 150');
      await assertRejects(mk([{ catId: k.id, unit: '5kg', qty: 1 }]), /단가를 입력/);
      const its = await db.query('SELECT id,product_name,unit,stock_qty FROM po_items WHERE po_id=? ORDER BY id', [po.id]); assertEqual(its.map(i => i.product_name + '=' + i.stock_qty).join(), '맛김치 1kg=3,맛김치 400g=2,맛김치 30lb=13.608', 'names and weight');
      await J('SELECT set_delivered(?,true) AS r', [po.id]); assertEqual(await stock(), 1.392, '20 - 18.608');
      const v = async () => (await db.one('SELECT row_version AS v FROM purchase_orders WHERE id=?', [po.id])).v;
      await J('SELECT update_po(?,?,?,?,?,CAST(? AS JSONB),?,?) AS r', [po.id, await v(), cu.id, '2026-12-26', '', JSON.stringify([{ catId: k.id, unit: '400g', qty: 3 }, { catId: k.id, unit: '1kg', qty: 3 }]), 'CASH', '']); assertEqual(await stock(), 15.8, 'phone edit: 20 - 4.2');
      await svc.savePO(db, { id: po.id, customerId: cu.id, orderDate: '2026-12-26', items: [{ catId: k.id, name: '맛김치 1kg', unit: '1kg', qty: 3, price: 12, taxable: 0 }, { catId: k.id, name: '맛김치 1kg', unit: '2kg', qty: 3, price: 20, taxable: 0 }] }); assertEqual(await stock(), 11, 'desktop edit: same quantity, other unit');
      const i2 = await db.one("SELECT id FROM po_items WHERE po_id=? AND unit='2kg'", [po.id]); const r = await svc.refundPO(db, { poId: po.id, items: [{ itemId: i2.id, qty: 1 }], date: '2026-12-26', method: '현금', restock: true }); assertEqual(r.total, 20, 'refund'); assertEqual(await stock(), 13, 'one 2kg pack back');
      assertEqual(core.unitPrice({ price: 0, prices: { '1kg': 12 } }, '1kg'), 12, 'price filled'); assertEqual(core.unitPrice({ price: 0, prices: {} }, '2kg'), '', 'blank when not registered');
    });
    await it('재고를 판매 단위별로: 입고, 배달, 부족 계산, 실사, 취소, 단위만 바꾼 수정', async () => {
      const core = await import(require('url').pathToFileURL(path.join(ROOT, 'docs/core.js')).href);
      const cut = t => t.slice(t.indexOf('// ===== STOCK MATH START'), t.indexOf('// ===== STOCK MATH END')); assertEqual(cut(APP), cut(read('docs/core.js')), 'same rule on both');
      const k = (await db.one("SELECT id FROM catalog WHERE name='백김치'")).id, of = async () => (await db.query("SELECT unit,SUM(unit_qty) AS q FROM stock_moves WHERE catalog_id=? GROUP BY unit HAVING SUM(unit_qty)<>0 ORDER BY unit<>'',SUM(qty)/SUM(unit_qty)", [k])).map(x => (x.unit || '-') + ':' + x.q).join();
      const a = await svc.addStockUnits(db, k, 'make', [{ unit: '400g', qty: 10 }, { unit: '1kg', qty: 5 }, { unit: '30lb', qty: 1 }]); assertEqual(await of(), '400g:10,1kg:5,30lb:1', 'by unit'); assertEqual(a.onHand, 22.608, 'total kg');
      await assertRejects(svc.addStockUnits(db, k, 'use', [{ unit: '400g', qty: 1 }, { unit: '1kg', qty: 6 }]), /1kg: 현재고를 초과/); assertEqual(await of(), '400g:10,1kg:5,30lb:1', 'all or nothing');
      const mk = async items => (await svc.savePO(db, { customerId: cu.id, orderDate: '2026-12-26', items: items.map(([unit, qty]) => ({ catId: k, name: '백김치 ' + unit, unit, qty, price: 1, taxable: 0 })) })).id;
      const id = await mk([['1kg', 7], ['400g', 3]]); await J('SELECT set_delivered(?,true) AS r', [id]); assertEqual(await of(), '400g:7,30lb:1', '400g packs do not fill 1kg orders, never below zero');
      await svc.addStock(db, k, 'make', 3); await J('SELECT set_delivered(?,false) AS r', [id]); assertEqual(await of(), '-:3,400g:10,1kg:5,30lb:1', 'undelivered'); await J('SELECT set_delivered(?,true) AS r', [id]); assertEqual(await of(), '-:1,400g:7,30lb:1', 'the other two 1kg come from stock without a unit');
      await svc.savePO(db, { id, customerId: cu.id, orderDate: '2026-12-26', items: [{ catId: k, name: '백김치 400g', unit: '400g', qty: 5, price: 1, taxable: 0 }] }); assertEqual(await of(), '-:3,400g:5,1kg:5,30lb:1', 'edited');
      await svc.savePO(db, { id, customerId: cu.id, orderDate: '2026-12-26', items: [{ catId: k, name: '백김치 2kg', unit: '2kg', qty: 1, price: 1, taxable: 0 }] }); assertEqual(await of(), '-:1,400g:10,1kg:5,30lb:1', 'same weight, other unit');
      const s = await svc.addStockUnits(db, k, 'set', [{ unit: '', qty: 0 }, { unit: '400g', qty: 8 }, { unit: '1kg', qty: 5 }]); assertEqual(s.moveIds.length, 2, 'only what changed'); assertEqual(await of(), '400g:8,1kg:5,30lb:1', 'counted'); await svc.deleteStockMoves(db, s.moveIds); assertEqual(await of(), '-:1,400g:10,1kg:5,30lb:1', 'undone together');
      const sh = (h, n) => JSON.stringify(core.stockShort(h, n)); assertEqual(sh({ '400g': 10 }, { '1kg': 2, '400g': 3 }), '{"short":{"1kg":2},"make":2}', 'short by unit'); assertEqual(sh({ '': 2.5 }, { '1kg': 4 }), '{"short":{"1kg":2},"make":2}', 'whole packs'); assertEqual(sh({ '': 5 }, { '': 8 }), '{"short":{"":3},"make":3}', 'no unit');
    });
    await it('연결 정보를 앱에 넣으면 로그인만 하면 됨 (npm run connect, secret 키는 거부)', () => {
      const cp = require('child_process'), keep = ['connection.json', 'docs/connection.json'].map(f => [f, fs.existsSync(path.join(ROOT, f)) ? read(f) : null]);
      try {
        const run = (...a) => cp.spawnSync(process.execPath, [path.join(ROOT, 'scripts/set-connection.js'), ...a], { encoding: 'utf8', env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } });
        assertEqual(run('https://abcdefghijklmnop.supabase.co', 'sb_' + 'secret_x').status, 1, 'secret refused'); assertEqual(run('https://abcdefghijklmnop.supabase.co/', 'sb_publishable_x').status, 0, 'saved');
        for (const f of ['connection.json', 'docs/connection.json']) assertEqual(JSON.stringify(JSON.parse(read(f))), '{"supabaseUrl":"https://abcdefghijklmnop.supabase.co","publishableKey":"sb_publishable_x"}', f);
        const src = read('electron/cloud.js'), get = saved => new Function('fs', 'path', '__dirname', 'readCfg', src.slice(src.indexOf('function buildConfig'), src.indexOf('function isConfigured')) + ';return getConfig();')(fs, path, path.join(ROOT, 'electron'), () => saved);
        assertEqual(get({}).ref, 'abcdefghijklmnop', 'used on a new computer'); assertEqual(get({ supabaseUrl: 'https://other.supabase.co', publishableKey: 'k', ref: 'other' }).ref, 'other', 'own setting wins');
      } finally { for (const [f, t] of keep) if (t === null) fs.rmSync(path.join(ROOT, f), { force: true }); else fs.writeFileSync(path.join(ROOT, f), t); }
      const { parse } = require('../scripts/set-connection.js'), U = 'https://abcdefghijklmnopqrst.supabase.co', K = 'sb_publishable_Ab-c_123';
      for (const [x, y] of [[U, K], [U + '/rest/v1/', ' ' + K + ' '], ['abcdefghijklmnopqrst.supabase.co', '"' + K + '"'], ['NEXT_PUBLIC_SUPABASE_URL=' + U, 'NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=' + K], ['https://supabase.com/dashboard/project/abcdefghijklmnopqrst', K], ['abcdefghijklmnopqrst', K], [K, U]]) assertEqual(JSON.stringify(parse(x, y)), JSON.stringify({ url: U, key: K }), x);
      assert(/secret/.test(parse(U, 'sb_' + 'secret_abc').error) && /Project URL/.test(parse('hello', K).error) && /Publishable/.test(parse(U, '').error), 'says what is wrong');
      assert(!/!connection\.json/.test(read('package.json')) && /bundledCfg\(\)/.test(read('docs/app.js')), 'shipped to both');
    });
    await it('배포: 같은 버전의 Release를 두 개 만들지 않고, 빠진 파일을 알려 줌', async () => {
      const { prepare, missing } = require('../scripts/release.js'), wait = async () => {};
      const gh = (rel, late = 0) => { let posts = 0; const api = async (m, url) => { if (m === 'POST') { posts++; rel.push({ id: 7, tag_name: 'v1.0.0', draft: true, hidden: late }); return { id: 7 }; } if (/\/releases\/\d+$/.test(url)) return rel[0]; return rel.filter(r => !(r.hidden && r.hidden--)); }; return { api, posts: () => posts }; };
      let g = gh([{ id: 1, tag_name: 'v0.9.0', draft: false }], 2); assertEqual(await prepare(g.api, '1.0.0', wait), 7, 'made, waits until listed'); assertEqual(g.posts(), 1, 'one release');
      g = gh([{ id: 3, tag_name: 'v1.0.0', draft: true }]); assertEqual(await prepare(g.api, '1.0.0', wait), 3, 'uses the draft'); assertEqual(g.posts(), 0, 'no second release');
      await assertRejects(prepare(gh([{ id: 3, tag_name: 'v1.0.0', draft: false }]).api, '1.0.0', wait), /이미 게시된/);
      await assertRejects(prepare(gh([{ id: 3, tag_name: 'v1.0.0', draft: true }, { id: 4, tag_name: 'v1.0.0', draft: true }]).api, '1.0.0', wait), /2개/);
      const has = (...n) => gh([{ assets: n.map(name => ({ name, state: 'uploaded' })) }]).api, N = 'gyeongyang-baksa-setup-1.0.0.exe';
      assertEqual((await missing(has(N + '.blockmap'), 7, '1.0.0')).join(), N + ',latest.yml', 'what is missing'); assertEqual((await missing(has(N, N + '.blockmap', 'latest.yml'), 7, '1.0.0')).length, 0, 'complete');
    });
    await it('데이터 초기화 SQL: 확인 문구가 없으면 지우지 않고, 있으면 기록만 지우고 제품과 회사 정보는 유지', async () => {
      const sql = read('supabase/reset-data.sql'), n = async t => Number((await db.one('SELECT COUNT(*) AS n FROM ' + t)).n);
      const p2 = new PGlite(); await p2.exec(CORE_SQL); await p2.exec("INSERT INTO catalog (name,price) VALUES ('김치',12); SELECT add_customer('가','',''); SELECT create_po(1,'2026-12-01','','[{\"catId\":1,\"qty\":2}]'::jsonb); SELECT set_delivered(1,true); SELECT add_payment(1,24,'2026-12-01','현금'); SELECT refund_po(1,'[]'::jsonb,5,'현금','2026-12-02'); INSERT INTO expenses (name,amount,date) VALUES ('x',1,'2026-12-01');");
      const cnt = async () => (await p2.query('SELECT (SELECT count(*)::int FROM purchase_orders) p,(SELECT count(*)::int FROM payment_log) l,(SELECT count(*)::int FROM expenses) e,(SELECT count(*)::int FROM audit_log) a,(SELECT count(*)::int FROM customers) c,(SELECT count(*)::int FROM catalog) k')).rows[0];
      await assertRejects(p2.exec(sql), /삭제하지 않았습니다/); assertEqual((await cnt()).p, 2, 'nothing deleted without the word');
      const ok = sql.replace("v_confirm TEXT := ''", "v_confirm TEXT := '초기화'"); await p2.exec(ok); assertEqual(Object.values(await cnt()).join(), '0,0,0,0,1,1', 'customers and products kept');
      await p2.exec(ok.replace(':= FALSE', ':= TRUE')); assertEqual(Object.values(await cnt()).join(), '0,0,0,0,0,1', 'customers too');
      assertEqual((await p2.query("SELECT add_customer('나','','') AS r")).rows[0].r.cust_id, 'C-01', 'numbers start over'); await p2.close();
    });
    await it('주문 번호: 환불, 삭제, 저장 실패가 있어도 비지 않고, 취소하면 번호가 남음', async () => {
      const p3 = new PGlite(); await p3.exec(CORE_SQL); const q = async (s, a = []) => (await p3.query(s, a)).rows, one = async (s, a) => Object.values((await q(s, a))[0])[0];
      await p3.exec("INSERT INTO catalog (name,price,taxable) VALUES ('김치',10,0); SELECT add_customer('가','','')");
      const mk = async () => (await one("SELECT create_po(1,'2026-12-01','','[{\"catId\":1,\"qty\":2}]'::jsonb)")), nos = async () => (await q('SELECT order_no AS n FROM purchase_orders WHERE order_no IS NOT NULL ORDER BY 1')).map(x => Number(x.n)).join();
      const a = await mk(), b = await mk(); assertEqual([a.no, b.no].join(), '1,2', 'start at 1');
      await one('SELECT refund_po($1,$2::jsonb,$3,$4,$5)', [a.id, '[]', 5, '현금', '2026-12-02']); await assertRejects(p3.query("INSERT INTO purchase_orders (customer_id,order_date) VALUES (999,'2026-12-01')"));
      const c = await mk(); assertEqual(c.no, 3, 'refund and failed save use no number'); assert(c.id > 4, 'ids do skip');
      await assertRejects(p3.query('DELETE FROM purchase_orders WHERE id=$1', [b.id]), /가장 최근 주문만/); await assertRejects(p3.query('SELECT cancel_po($1,true)', [a.id]), /환불이 등록된/);
      await p3.query('SELECT cancel_po($1,true)', [b.id]); assertEqual(await nos(), '1,2,3', 'cancelled keeps its number');
      await p3.query('DELETE FROM purchase_orders WHERE id=$1', [c.id]); const d = await mk(); assertEqual(d.no, 3, 'number used again');
      const del = async id => one("SELECT max(id) FROM audit_log WHERE table_name='purchase_orders' AND action='DELETE' AND row_id=$1", [id]);
      assertEqual((await one('SELECT restore_deleted($1)', [await del(c.id)])).no, 4, 'restored order gets the next free number'); assertEqual(await nos(), '1,2,3,4', 'no gap');
      await p3.query('DELETE FROM purchase_orders WHERE id=$1', [c.id]); await p3.query("UPDATE purchase_orders SET invoice_date='2026-12-03', order_no=77 WHERE id=$1", [d.id]); assertEqual(await nos(), '1,2,3', 'number cannot be changed');
      await assertRejects(p3.query('DELETE FROM purchase_orders WHERE id=$1', [d.id]), /인보이스를 발행한/);
      assertEqual((await one("SELECT delivery_orders('all','#3','2026-12-01')")).map(x => x.no).join(), '3', 'search by number'); assertEqual((await one('SELECT delivery_orders($1,$2,$3)', ['all', 'id:' + d.id, '2026-12-01']))[0].no, 3, 'read one by id');
      // 이전 버전에서 업그레이드: 지금까지의 번호(id)를 그대로 쓰고, 변경 기록을 만들지 않습니다.
      const n0 = await one('SELECT count(*) FROM audit_log'); await p3.exec('DROP TRIGGER po_order_no ON purchase_orders; ALTER TABLE purchase_orders DROP COLUMN order_no'); await p3.exec(CORE_SQL); await p3.exec(CORE_SQL);
      assertEqual(await nos(), [a.id, b.id, d.id].join(), 'old numbers kept'); assertEqual(Number(await one('SELECT count(*) FROM audit_log')), Number(n0), 'no audit rows'); assertEqual((await mk()).no, d.id + 1, 'continues');
      await p3.exec(read('supabase/reset-data.sql').replace("v_confirm TEXT := ''", "v_confirm TEXT := '초기화'")); assertEqual((await mk()).no, 1, 'reset starts at 1'); await p3.close();
    });
    await it('목록은 모두 페이지로 나눔 (컴퓨터, 휴대폰)', async () => {
      const core = await import(require('url').pathToFileURL(path.join(ROOT, 'docs/core.js')).href);
      assertEqual(core.pageOf([1, 2, 3, 4, 5], 9, 2).rows.join(), '5', 'last page when rows disappear'); assertEqual(core.pagerHtml(5, 1, 10), '', 'one page');
      for (const f of ['refreshPO', 'refreshDelivery', 'renderReceivable', 'renderCatalog', 'renderCusts', 'refreshExp', 'loadAudit', 'crPage', 'stockLogPg', 'dashMkPg', 'aiPage']) assert(APP.includes("'" + f + "'") && new RegExp('window\\.' + f + '=').test(APP), f);
      await db.run("DELETE FROM purchase_orders WHERE kind='refund'"); for (const x of await db.query('SELECT id FROM purchase_orders ORDER BY id DESC')) await svc.deletePO(db, x.id);
      const t = await db.tx(async q => { for (let i = 0; i < 25; i++) await q.run("INSERT INTO purchase_orders (customer_id,order_date,delivery_date) VALUES (?,'2026-11-01','2026-11-02')", [cu.id]); });
      const pg = async o => J('SELECT delivery_orders(?,?,?,?,?) AS r', ['todo', '', '2026-12-26', 20, o]); const p1 = await pg(0), p2 = await pg(20);
      assert(p1.length === 20 && p1[0].count === p1.length + p2.length && !p2.some(x => p1.find(y => y.id === x.id)), 'pages do not overlap');
    });
    await it('휴대폰 재고 화면: 현재고, 출고 예정, 생산 필요 (취소 주문 제외, 만들 것이 먼저)', async () => {
      const core = await import(require('url').pathToFileURL(path.join(ROOT, 'docs/core.js')).href);
      const it2 = (c, q) => ({ catalog_id: c, qty: q });
      const r = core.stockRows([{ id: 1, name: '가', unit: 'kg' }, { id: 2, name: '나' }], [it2(1, '5.000'), it2(1, -0.1), it2(1, -0.2)],
        [{ payment_status: 'Unpaid', po_items: [it2(1, 3), it2(2, 2), it2(null, 9)] }, { payment_status: 'Cancelled', po_items: [it2(1, 50)] }, { payment_status: 'Paid', order_status: 'rejected', po_items: [it2(2, 7)] }]);
      assertEqual(r.map(x => [x.name, x.have, x.need, x.make].join(':')).join(','), '나:0:2:2,가:4.7:3:0', 'rows');
      assert(/data-tab="stock"/.test(read('docs/index.html')) && /rpc\('add_stock_units'/.test(read('docs/orders.js')) && /rpc\('delete_stock_moves'/.test(read('docs/orders.js')), 'wired with undo');
    });
    await it('현황: 배달하지 않은 주문과 재고를 비교해 생산 필요 수량을 보여 주고, 주문 입력에는 재고 안내가 없음', async () => {
      // 화면 함수를 그대로 실행합니다. (김치 5kg 있음, 3일 늦은 3kg + 날짜 미정 1kg + 열흘 뒤 4kg)
      const src = APP.slice(APP.indexOf('// ===== STOCK MATH START'), APP.indexOf('async function loadStock')).replace(/^const byUnit.*$/m, '') + APP.match(/const UNITS=.*/)[0] + APP.match(/function pageOf[^\n]+/)[0] + 'const renderPager=()=>"";' + APP.slice(APP.indexOf('function dueText(d){'), APP.indexOf('window.refreshDash=async'));
      const box = {}; const T = '2026-12-26';
      const run = new Function('window', '$', 'esc', 'fQ', 'fN', 'today', 'D', src + ";_mkData=D;return k=>{dashMake(k)}".replace('dashMake', 'window.dashMake'));
      const show = run({}, () => box, String, (q, u) => q + (u || ''), String, () => T, { stock: [{ id: 1, name: '김치', unit: 'kg', on_hand: 5 }],
        rows: [{ id: 1, dd: '2026-12-23', cat: 1, pname: '김치', qty: 3 }, { id: 3, dd: '2027-01-05', cat: 1, pname: '김치', qty: 4 }, { id: 2, dd: '', cat: 1, pname: '김치', qty: 1 }, { id: 2, dd: '', cat: null, pname: '만두', qty: 2 }] });
      const makes = () => (box.innerHTML.match(/<b class="mk">([^<]+)</g) || []).map(x => x.replace(/.*>(.+)</, '$1')).join(',');
      show('all'); assertEqual(makes(), '3kg,2', 'all: 8 - 5 = 3kg, dumplings 2'); assert(box.innerHTML.includes('12월 23일 (수), 3일 지연') && box.innerHTML.includes('날짜 미정'), 'labels');
      show('7'); assertEqual(makes(), '2', '7 days: 4kg is covered by stock'); assert(/재고 충분/.test(box.innerHTML) && /이후 배달 예정 주문 1건/.test(box.innerHTML), 'excluded order is mentioned');
      const core = await import(require('url').pathToFileURL(path.join(ROOT, 'docs/core.js')).href);
      for (const [d, t] of [['2026-12-23', '12월 23일 (수), 3일 지연'], ['2026-12-26', '오늘, 12월 26일 (토)'], ['2026-12-27', '내일, 12월 27일 (일)'], ['2027-01-01', '1월 1일 (금)'], ['', '날짜 미정']]) assertEqual(core.dueLabel(d, T).text, t, 'phone label');
      assert(!/stockHint|poHint|stock-hint/.test(APP + read('docs/orders.js') + read('docs/core.js')), 'no stock hint in the order form');
    });
  }

    // ----------------------------------------------------------
  section('세금 보고서 집계 (app.js의 ACT_PO 사용)');
  await freshDb();
  const ACT_PO = eval(APP.split('\n').find(l => l.startsWith('const ACT_PO=')).replace(/^const ACT_PO=/, '').replace(/;$/, ''));
  const ACT_PO_A = eval(APP.split('\n').find(l => l.startsWith('const ACT_PO_A=')).replace(/^const ACT_PO_A=/, '').replace(/;$/, ''));
  for (const r of [['2026-03-01', 10, '%', 100, 11.7, 101.7, 'Paid', ''], ['2026-03-02', 0, '$', 50, 6.5, 56.5, 'Cancelled', ''],
    ['2026-03-03', 0, '$', 40, 5.2, 45.2, 'Unpaid', 'canceled'], ['2026-03-04', 0, '$', 20, 2.6, 22.6, 'Unpaid', '']]) {
    await db.run('INSERT INTO purchase_orders (order_date,discount,discount_type,subtotal,tax_hst,total,payment_status,order_status) VALUES (?,?,?,?,?,?,?,?)', r);
  }
  const q = await db.one(`SELECT COALESCE(SUM(total-tax_hst),0) AS sub, COALESCE(SUM(tax_hst),0) AS hst, COUNT(*) AS cnt FROM purchase_orders WHERE ${ACT_PO} AND order_date>=? AND order_date<=?`, ['2026-01-01', '2026-12-31']);
  await it('세전 매출은 할인 후 금액', () => assertClose(q.sub, 110, 0.001, 'net revenue'));
  await it('취소 주문 제외', () => { assertEqual(q.cnt, 2, 'count'); assertClose(q.hst, 14.3, 0.001, 'hst'); });
  await it('세금 보고서 쿼리가 모두 ACT_PO를 사용', () => {
    const lines = APP.slice(APP.indexOf('window.refreshTaxReport'), APP.indexOf('window.exportTaxXlsx')).split('\n').filter(l => l.includes('FROM purchase_orders'));
    assert(lines.length >= 1, 'found queries');
    for (const l of lines) { assert(l.includes('ACT_PO'), 'missing filter: ' + l.slice(0, 80)); assert(!l.includes('SUM(subtotal)'), 'pre-discount sum'); }
  });

  // ----------------------------------------------------------
  section('화면(app.js)의 SQL이 PostgreSQL과 오프라인 사본에서 모두 실행됨');
  // app.js의 api.query/api.run SQL을 모두 꺼내서, 샘플 데이터가 든 DB에 실제로 실행합니다.
  const extractSql = () => {
    const re = /\bapi(?:\.(query|run)|(Run|Query))\(\s*(["'`])/g; let m; const out = [];
    while ((m = re.exec(APP))) {
      const qch = m[3]; m[1] = m[1] || (m[2] === 'Query' ? 'query' : 'run'); let i = re.lastIndex, depth = 0, s = '';
      for (; i < APP.length; i++) {
        const c = APP[i];
        if (qch === '`' && c === '$' && APP[i + 1] === '{') { depth++; s += c; continue; }
        if (depth && c === '}') { depth--; s += c; continue; }
        if (!depth && c === '\\') { s += APP[i + 1]; i++; continue; }
        if (!depth && c === qch) {
          // "..."+ACT_PO+"..." 처럼 이어 붙인 문자열도 하나로 합칩니다.
          const rest = APP.slice(i + 1).match(/^\s*\+\s*(ACT_PO_A|ACT_PO)\s*\+\s*(["'])/);
          if (rest) { s += '${' + rest[1] + '}'; i += rest[0].length; continue; }
          break;
        }
        s += c;
      }
      out.push({ kind: m[1], line: APP.slice(0, m.index).split('\n').length, sql: s });
    }
    return out;
  };
  const sortMap = eval('(' + APP.match(/const sortMap=(\{[^\n]*\});/)[1] + ')');
  const expand = (sql) => {
    const variants = sql.includes('${orderBy}') ? Object.values(sortMap) : [null];
    return variants.map(ob => sql.replace(/\$\{w\.length[^}]*\}/g, '').replace(/\$\{ACT_PO_A\}/g, ACT_PO_A).replace(/\$\{ACT_PO\}/g, ACT_PO).replace(/\$\{w\}/g, '1=1').replace(/\$\{df\}/g, ACT_PO_A)
      .replace(/\$\{PG\}/g, '50').replace(/\$\{off\}/g, '0').replace(/\$\{poIds\.join\(','\)\}/g, '1,2').replace(/\$\{orderBy\}/g, ob || ''));
  };
  const nParams = sql => { let n = 0, inStr = false; for (const c of sql) { if (c === "'") inStr = !inStr; else if (c === '?' && !inStr) n++; } return n; };
  const stmts = extractSql();
  allStatements = stmts.map(x => ({ line: x.line, sqls: expand(x.sql) }));
  await freshDb();
  await pg.exec(read('seed-data.sql'));
  await it('샘플 데이터(seed-data.sql)가 PostgreSQL에 들어감', async () => {
    assert(await count('purchase_orders') >= 20, 'orders'); assert(await count('customers') >= 10, 'customers');
    const n = (await db.one("INSERT INTO purchase_orders (order_date) VALUES ('2026-12-15') RETURNING id")).id;
    assert(n > 30, 'sequence moved past seeded ids: ' + n);
    await db.run('DELETE FROM purchase_orders WHERE id=?', [n]);
  });
  await it(`app.js에서 SQL ${stmts.length}개를 찾음`, () => assert(stmts.length >= 70, 'found ' + stmts.length));
  const pgFail = [];
  for (const st of stmts) {
    for (const sql of expand(st.sql)) {
      const params = Array(nParams(sql)).fill('1');
      try {
        await pg.exec('BEGIN');
        await db.query(sql, params);
      } catch (e) { pgFail.push(`${st.line}: ${e.message} :: ${sql.slice(0, 70)}`); }
      finally { await pg.exec('ROLLBACK'); }
    }
  }
  await it('모든 SQL이 PostgreSQL에서 오류 없이 실행됨', () => assert(pgFail.length === 0, pgFail.slice(0, 4).join(' | ')));
  const mirror = path.join(TMP, 'mirror', 'gyeongyang-backup.sqlite');
  await sync.backupToSqlite(db, mirror);
  const ro = openSqliteReadonly(mirror);
  const liteFail = [];
  for (const st of stmts.filter(s => s.kind === 'query')) {
    for (const sql of expand(st.sql)) {
      try { await ro.query(sql, Array(nParams(sql)).fill('1')); } catch (e) { liteFail.push(`${st.line}: ${e.message}`); }
    }
  }
  await it('조회 SQL이 오프라인 사본(SQLite)에서도 실행됨', () => assert(liteFail.length === 0, liteFail.slice(0, 4).join(' | ')));
  await it('오프라인 사본에서는 저장이 거부됨', async () => {
    await assertRejects(ro.run("UPDATE catalog SET price=1"), /오프라인/);
    await assertRejects(svc.addPayment(ro, 1, 1, '2026-01-01', ''), /오프라인/);
  });
  await it('PostgreSQL과 오프라인 사본의 집계 결과가 같음', async () => {
    const sql = `SELECT SUBSTR(order_date,1,7) AS m, COUNT(*) AS c, ROUND(SUM(total-tax_hst)*100)/100 AS s FROM purchase_orders WHERE ${ACT_PO} GROUP BY SUBSTR(order_date,1,7) ORDER BY m`;
    const a = await db.query(sql), b = await ro.query(sql);
    assertEqual(JSON.stringify(b), JSON.stringify(a), 'same result');
  });
  await it('app.js에 SQLite 전용 문법이 없음', () => {
    const bad = stmts.filter(s => /strftime|IFNULL|GROUP_CONCAT|AUTOINCREMENT|INSERT OR|julianday|datetime\(/i.test(s.sql));
    assert(bad.length === 0, bad.map(s => s.line).join(','));
  });
  ro.close();

  // ----------------------------------------------------------
  section('로컬 백업과 기존 데이터 가져오기 (electron/sync.js)');
  await it('백업 파일에 모든 테이블과 행이 들어감', async () => {
    const r = openSqliteReadonly(mirror);
    for (const t of sync.TABLES) assertEqual(Number((await r.one(`SELECT COUNT(*) AS c FROM ${t}`)).c), await count(t), t);
    r.close();
  });
  await it('날짜별 사본은 하루 하나, 오래된 것은 지움', () => {
    for (let i = 0; i < 16; i++) sync.keepDailyCopy(mirror, 14, new Date(2026, 0, 1 + i));
    sync.keepDailyCopy(mirror, 14, new Date(2026, 0, 16));
    const files = fs.readdirSync(path.join(path.dirname(mirror), 'history'));
    assertEqual(files.length, 14, 'kept 14'); assert(!files.includes('backup-2026-01-01.sqlite'), 'oldest removed');
  });
  await it('백업 실패 시 기존 백업이 남음', async () => {
    const before = fs.statSync(mirror).size;
    const broken = { query: async () => { throw new Error('boom'); } };
    await assertRejects(sync.backupToSqlite(broken, mirror), /boom/);
    assertEqual(fs.statSync(mirror).size, before, 'kept'); assert(!fs.existsSync(mirror + '.tmp'), 'tmp removed');
  });
  await it('백업할 영수증 사진 목록 (여러 장, 확인 대기 포함)', async () => {
    await db.run("UPDATE expenses SET receipt_path='2026/01/a.jpg|2026/01/b.jpg' WHERE id=1");
    await db.run("INSERT INTO expense_drafts (file_rel,file_hash) VALUES ('2026/01/c.jpg','h1')");
    const p = await sync.receiptPaths(db);
    for (const x of ['2026/01/a.jpg', '2026/01/b.jpg', '2026/01/c.jpg']) assert(p.includes(x), x);
  });
  // 예전 버전(4.x)의 로컬 DB 파일 만들기: 백업 사본(SQLite)에 예전 상대 경로의 영수증을 넣어서 씁니다.
  const oldDir = path.join(TMP, 'old'); fs.mkdirSync(path.join(oldDir, '지출영수증'), { recursive: true });
  fs.writeFileSync(path.join(oldDir, '지출영수증', '20260105_식자재.jpg'), 'img');
  const oldFile = path.join(oldDir, 'inventory.sqlite');
  {
    const Database = require('better-sqlite3');
    fs.copyFileSync(mirror, oldFile);
    const d = new Database(oldFile);
    d.prepare("UPDATE expenses SET receipt_path='지출영수증/20260105_식자재.jpg|지출영수증/없는파일.jpg' WHERE id=1").run();
    d.prepare("ALTER TABLE customers ADD COLUMN old_unused TEXT").run(); // 예전에만 있던 열은 건너뜀
    d.close();
  }
  const oldCounts = {};
  for (const t of ['customers', 'catalog', 'purchase_orders', 'po_items', 'payment_log', 'expenses']) oldCounts[t] = await count(t);
  await it('Supabase에 데이터가 있으면 가져오기 거부', async () => {
    await assertRejects(sync.importFromSqlite(db, oldFile, {}), /이미 데이터/);
  });
  await freshDb();
  let imp;
  const uploaded = [];
  await it('비어 있는 DB로 가져오기 (id 유지, 영수증 사진 업로드)', async () => {
    imp = await sync.importFromSqlite(db, oldFile, { oldBaseDir: oldDir, uploadReceipt: async f => { uploaded.push(f); return '2026/01/new_' + path.basename(f); } });
    for (const t in oldCounts) assertEqual(await count(t), oldCounts[t], t);
    assertEqual(imp.receipts.uploaded, 1, 'uploaded'); assertEqual(imp.receipts.missing, 1, 'missing');
    assertEqual((await db.one('SELECT receipt_path FROM expenses WHERE id=1')).receipt_path, '2026/01/new_20260105_식자재.jpg', 'path rewritten');
  });
  await it('가져온 뒤 새 id가 겹치지 않음', async () => {
    const maxPo = Number((await db.one('SELECT MAX(id) AS m FROM purchase_orders')).m);
    const n = (await db.one("INSERT INTO purchase_orders (order_date) VALUES ('2026-12-15') RETURNING id")).id;
    assert(n > maxPo, `${n} > ${maxPo}`);
    const c = await svc.addCustomer(db, { type: 'individual', name: '새 고객' });
    assert(c.ok, 'customer after import');
  });
  await it('확인 대기 영수증은 가져오지 않음', async () => assertEqual(await count('expense_drafts'), 0, 'drafts'));
  await it('경영박사 DB가 아닌 파일은 거부', async () => {
    const Database = require('better-sqlite3');
    const f = path.join(TMP, 'other.sqlite'); const d = new Database(f); d.exec('CREATE TABLE foo (id INTEGER)'); d.close();
    await assertRejects(sync.importFromSqlite(db, f, {}), /경영박사 DB 파일이 아닙니다/);
  });

  // ----------------------------------------------------------
  section('영수증 초안 저장 (DB 함수 save_receipt_draft)');
  await freshDb();
  const draftId = (await db.one("INSERT INTO expense_drafts (file_rel,file_hash,source_name) VALUES ('2026/12/x.jpg','hash1','x.jpg') RETURNING id")).id;
  const items = JSON.stringify([{ description: 'MILK', qty: 1, unit_price: 5.49, amount: 5.49, taxable: 0, hst: 0 }, { description: 'TOWEL', qty: 1, unit_price: 12.99, amount: 12.99, taxable: 1, hst: 1.69 }]);
  const saveSql = 'SELECT save_receipt_draft(?,?,?,?,?,?,?,CAST(? AS JSONB),?) AS expense_id'; // main.js와 같은 호출
  await it('main.js와 같은 호출로 Expense와 품목 라인이 만들어짐', async () => {
    assert(read('electron/main.js').includes(saveSql), 'main.js uses the same SQL');
    const r = await db.one(saveSql, [draftId, '식자재', '2026-12-10', 18.48, 13, 1.69, '가맹점: H Mart', items, '8320']);
    const e = await db.one('SELECT * FROM expenses WHERE id=?', [r.expense_id]);
    assertEqual(e.receipt_path, '2026/12/x.jpg', 'photo linked'); assertClose(e.tax_hst, 1.69, 0.001, 'hst');
    assertEqual(await count('expense_items', 'expense_id=?', [r.expense_id]), 2, 'items');
    assertEqual((await db.one('SELECT status FROM expense_drafts WHERE id=?', [draftId])).status, 'saved', 'draft saved');
  });
  await it('같은 초안을 두 번 저장하면 거부 (두 컴퓨터에서 동시에 저장)', async () => {
    await assertRejects(db.one(saveSql, [draftId, '식자재', '2026-12-10', 18.48, 13, 1.69, '', '[]', '']), /이미 처리된 항목/);
    assertEqual(await count('expenses'), 1, 'one expense');
  });
  await it('이름이나 날짜가 없으면 거부', async () => {
    const d2 = (await db.one("INSERT INTO expense_drafts (file_rel,file_hash) VALUES ('2026/12/y.jpg','hash2') RETURNING id")).id;
    await assertRejects(db.one(saveSql, [d2, ' ', '2026-12-10', 1, 0, 0, '', '[]', '']));
    await assertRejects(db.one(saveSql, [d2, 'A', '', 1, 0, 0, '', '[]', '']));
    assertEqual((await db.one('SELECT status FROM expense_drafts WHERE id=?', [d2])).status, 'pending', 'still pending');
  });
  await it('같은 사진(해시)은 초안을 두 번 만들 수 없음', async () => {
    await assertRejects(db.run("INSERT INTO expense_drafts (file_rel,file_hash) VALUES ('z','hash1')"), /duplicate|unique/i);
  });
  await it('Azure 사용량을 DB 함수(bump_ai_usage)로 1씩 올림', async () => {
    assertEqual((await db.one("SELECT bump_ai_usage('azure_di_usage_2026-12') AS v")).v, 1, 'first');
    assertEqual((await db.one("SELECT bump_ai_usage(?) AS v", ['azure_di_usage_2026-12'])).v, 2, 'second');
    assertEqual((await db.one("SELECT value FROM settings WHERE key='azure_di_usage_2026-12'")).value, '2', 'stored');
    await assertRejects(db.one("SELECT bump_ai_usage('company_name') AS v"), /잘못된 사용량 키/);
  });
  await it('설정 SQL을 다시 실행하면 DB에 남은 Azure 키를 지움', async () => {
    await db.run("INSERT INTO settings (key,value) VALUES ('azure_di_key','secret'),('azure_di_endpoint','https://x')");
    await pg.exec(CORE_SQL);
    assertEqual(await count('settings', "key IN ('azure_di_key','azure_di_endpoint')"), 0, 'removed');
    assertEqual(await count('settings', "key='azure_di_usage_2026-12'"), 1, 'usage kept');
  });

  // ----------------------------------------------------------
  section('Supabase 사용량 함수 (app_usage)');
  await it('DB 크기와 사진 용량·장수를 계산', async () => {
    await freshDb();
    const fnSql = SETUP.match(/CREATE OR REPLACE FUNCTION app_usage\(\)[\s\S]*?\$\$;/)[0];
    await pg.exec(`CREATE SCHEMA IF NOT EXISTS storage; CREATE TABLE IF NOT EXISTS storage.objects (bucket_id TEXT, name TEXT, metadata JSONB);
      DELETE FROM storage.objects;
      INSERT INTO storage.objects VALUES ('receipts','a','{"size":150000}'),('receipts','b','{"size":250000}'),('other','c','{"size":1000}'),('receipts','d',NULL);`);
    await pg.exec(fnSql);
    const r = await db.one('SELECT app_usage() AS u');
    const u = typeof r.u === 'string' ? JSON.parse(r.u) : r.u;
    assertEqual(Number(u.receipt_bytes), 400000, 'receipt bytes'); assertEqual(Number(u.storage_bytes), 401000, 'all buckets');
    assertEqual(Number(u.storage_count), 3, 'count'); assert(Number(u.db_bytes) > 0, 'db size');
    assert(/SECURITY DEFINER/.test(fnSql) && /GRANT EXECUTE ON FUNCTION app_usage\(\) TO authenticated/.test(SETUP), 'grant');
  });

  // ----------------------------------------------------------
  section('Supabase 연결 설정 (electron/cloud.js의 주소 해석)');
  {
    // cloud.js는 electron을 불러오므로, 필요한 함수만 꺼내서 검사합니다.
    const src = read('electron/cloud.js');
    const buildConfig = new Function(src.slice(src.indexOf('function buildConfig'), src.indexOf('function getConfig')) + '; return buildConfig;')();
    await it('Project URL과 Publishable key만으로 연결 (주소는 여러 형태를 받음)', () => {
      for (const url of ['https://abcdefghijklmnop.supabase.co', 'abcdefghijklmnop.supabase.co/', ' abcdefghijklmnop ', 'https://abcdefghijklmnop.supabase.co/rest/v1/']) assertEqual(buildConfig({ url, publishableKey: 'sb_publishable_abc' }).supabaseUrl, 'https://abcdefghijklmnop.supabase.co', url);
      assertEqual(Object.keys(buildConfig({ url: 'abcdefghijklmnop', publishableKey: 'sb_publishable_abc' })).join(), 'supabaseUrl,publishableKey,ref', 'nothing secret is kept');
    });
    await it('잘못된 입력 거부 (다른 주소, 키 누락, secret 키)', () => {
      const jwt = role => 'eyJhbGciOiJIUzI1NiJ9.' + Buffer.from(JSON.stringify({ role })).toString('base64url') + '.x', url = 'https://abcdefghijklmnop.supabase.co';
      for (const b of [{ url: 'https://evil.example.com', publishableKey: 'sb_publishable_a' }, { url: 'postgresql://postgres.abc:pw@aws-1.pooler.supabase.com:5432/postgres', publishableKey: 'sb_publishable_a' }, { url: '', publishableKey: 'sb_publishable_a' },
        { url, publishableKey: '' }, { url, publishableKey: 'sb_' + 'secret_abc' }, { url, publishableKey: jwt('service' + '_role') }]) { let f = false; try { buildConfig(b); } catch (e) { f = true; } assert(f, JSON.stringify(b).slice(0, 80)); }
      assertEqual(buildConfig({ url, publishableKey: jwt('anon') }).ref, 'abcdefghijklmnop', 'legacy anon key is fine');
    });
    await it('컴퓨터에 DB 비밀번호를 남기지 않음 (예전 값은 지우고, 연결 파일에도 없음)', () => {
      assert(/dropOldSecrets\(\);/.test(src) && /delete c\.dbUri; delete c\.caCert; writeCfg\(c\)/.test(src), 'old secrets removed after connecting');
      assert(!/dbUri|assword/.test(src.slice(src.indexOf('function exportConfigObject'), src.indexOf('function importConfigObject'))), 'export file');
      const pkg = require('../package.json'); assert(!pkg.dependencies.pg, 'no direct PostgreSQL driver');
      for (const f of ['electron/cloud.js', 'electron/db.js', 'electron/main.js', 'src/app.js']) assert(!/pooler|app_desktop/.test(read(f)), f);
    });
    await it('Supabase 클라이언트가 만들어짐 (Electron 45의 Node에는 WebSocket이 기본 포함)', () => {
      const fnSrc2 = src.slice(src.indexOf('function clientOptions'), src.indexOf('function client()'));
      const clientOptions = new Function('require', fnSrc2 + '; return clientOptions;')(require);
      const { createClient } = require('@supabase/supabase-js');
      const c = createClient('https://abcdefghij.supabase.co', 'sb_publishable_x', clientOptions({ getItem: () => null, setItem() { }, removeItem() { } }, fetch));
      assert(typeof c.auth.signInWithPassword === 'function' && c.storage, 'client');
      assert(typeof WebSocket === 'function', 'this Node has WebSocket');
    });
    await it('Electron은 지원 중인 최신 버전 (45 이상)', () => {
      const pkg = require('../package.json');
      assert(Number(pkg.devDependencies.electron.replace(/[^0-9.]/g, '').split('.')[0]) >= 45, 'electron ' + pkg.devDependencies.electron);
      assert(Number(require('electron/package.json').version.split('.')[0]) >= 45, 'installed electron');
      assert(!pkg.dependencies.ws && !pkg.scripts.postinstall, 'no ws, no native rebuild step');
      assert(pkg.build.npmRebuild === false, 'electron-builder does not rebuild native modules (better-sqlite3 13 ships N-API prebuilds)');
    });
    await it('비밀 키(secret/service_role)는 앱 코드 어디에도 쓰지 않음', () => {
      for (const f of ['electron/main.js', 'electron/cloud.js', 'electron/preload.js', 'src/app.js', 'docs/app.js', 'docs/core.js', 'supabase/functions/analyze-receipt/index.ts']) assert(!/service_role|sb_secret_[A-Za-z0-9]/.test(read(f)), f);
    });
  }

  // ----------------------------------------------------------
  section('로그인만으로 접속 (app_sql, 사용자 권한)');
  {
    // Supabase와 같은 역할과 저장소를 만들고 setup.sql 전체를 실행합니다. 요청은 PostgREST처럼 로그인 토큰을 넣고 authenticated 역할로 실행합니다.
    const p = new PGlite();
    await p.exec(`CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN BYPASSRLS; CREATE ROLE authenticator LOGIN NOINHERIT; GRANT anon, authenticated, service_role TO authenticator; CREATE PUBLICATION supabase_realtime;
      CREATE SCHEMA storage; CREATE TABLE storage.buckets(id text primary key,name text,public boolean); CREATE TABLE storage.objects(bucket_id text,name text,metadata jsonb,created_at timestamptz default now()); ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;
      CREATE SCHEMA auth; CREATE TABLE auth.users(email text);`);
    await p.exec(SETUP); await p.exec(SETUP);
    const as = role => async (name, args) => {
      try {
        return await p.transaction(async t => {
          await t.query("SELECT set_config('request.jwt.claims', $1, true)", [JSON.stringify({ email: 'staff@shop.ca', role })]);
          await t.exec('SET LOCAL ROLE ' + role);
          const keys = Object.keys(args);
          const r = await t.query(`SELECT ${name}(${keys.map((k, i) => `${k} => $${i + 1}`).join(',')}) AS r`, keys.map(k => typeof args[k] === 'object' ? JSON.stringify(args[k]) : args[k]));
          return { data: JSON.parse(JSON.stringify(r.rows[0].r)), error: null };
        });
      } catch (e) { return { data: null, error: { message: e.message, code: e.code } }; }
    };
    const api = openApi(as('authenticated'));
    await it('컴퓨터 앱의 모든 저장이 로그인 권한만으로 동작하고, 결과가 계산 규칙과 같음', async () => {
      const c = await svc.addCustomer(api, { name: "O'Brien \\ 김치?", phone: '1', address: '#2', note: '땅콩' }); assertEqual((await api.one('SELECT name FROM customers WHERE id=?', [c.id])).name, "O'Brien \\ 김치?", 'quotes, backslash and ? are values');
      await api.run('INSERT INTO catalog (name,price,note,unit,taxable,prices) VALUES (?,?,?,?,?,?)', ['맛김치', 0, null, 'kg', 0, '{"1kg":12}']); const k = (await api.one("SELECT id FROM catalog WHERE name='맛김치'")).id;
      await svc.addStock(api, k, 'make', 10);
      const items = [{ catId: k, name: '맛김치 1kg', unit: '1kg', qty: 2, price: 12, taxable: 0 }, { catId: '', name: '제육', qty: 1.5, price: 9.99, taxable: 1 }], d = { customerId: c.id, orderDate: '2026-12-26', deliveryDate: '', discount: 7, discountType: '%', hstRate: 13, items };
      const o = await svc.savePO(api, d), t = svc.calcTotals(items, 7, '%', 13); for (const f of ['subtotal', 'discountAmount', 'net', 'hst', 'total']) assertEqual(o[f], t[f], f);
      const v = async () => (await api.one('SELECT row_version FROM purchase_orders WHERE id=?', [o.id])).row_version;
      await assertRejects(svc.savePO(api, { ...d, id: o.id, version: 99 }), /먼저 변경/);
      await svc.addPayment(api, o.id, 5, '2026-12-26', '현금'); await api.query('SELECT set_delivered(?,?) AS r', [o.id, true]);
      await svc.savePO(api, { ...d, id: o.id, version: await v(), items: [{ ...items[0], qty: 4 }] });
      assertEqual((await api.one('SELECT SUM(qty) AS q FROM stock_moves')).q, 6, 'stock follows the edit'); assertEqual((await api.one('SELECT payment_status AS s FROM purchase_orders WHERE id=?', [o.id])).s, 'Partial', 'payment status');
      const its = await api.query('SELECT id FROM po_items WHERE po_id=?', [o.id]); const rf = await svc.refundPO(api, { poId: o.id, items: [{ itemId: its[0].id, qty: 1 }], date: '2026-12-26', method: '현금' }); await assertRejects(svc.savePO(api, { ...d, id: o.id }), /환불이 등록된/); await svc.deletePO(api, rf.id);
      const e = await svc.saveExpense(api, { name: 'x', date: '2026-12-26', amount: 10, hst: 1.3, items: [{ description: 'A', qty: 0.385, unit_price: 5, amount: 1.93 }] }); await svc.saveExpense(api, { id: e.id, name: 'x', date: '2026-12-26', amount: 12, hst: 1.3, items: [{ description: 'A', qty: 0.385, unit_price: 5, amount: 1.93 }] });
      assertEqual((await api.query("SELECT action FROM audit_log WHERE table_name='expense_items'")).length, 1, 'unchanged items are left alone');
      assertEqual((await api.query('SELECT DISTINCT actor FROM audit_log')).map(x => x.actor).join(), 'staff@shop.ca', 'the server writes who did it');
      const del = await api.run('DELETE FROM purchase_orders WHERE id=?', [o.id]); assertEqual(del.changes, 1, 'changes'); const a = await api.one("SELECT id FROM audit_log WHERE table_name='purchase_orders' AND action='DELETE' ORDER BY id DESC LIMIT 1"); await api.one('SELECT restore_deleted(?) AS r', [a.id]);
      assertEqual((await api.one('SELECT paid_amount AS p FROM purchase_orders WHERE id=?', [o.id])).p, 5, 'restored');
    });
    await it('앱 화면의 모든 SQL이 서버의 허용 목록을 통과함', async () => {
      const bad = []; for (const x of appStatements()) for (const sql of x.sqls) { const n = (sql.replace(/'[^']*'/g, '').match(/\?/g) || []).length; try { await api._exec(api.h, sql, Array(n).fill(null)); } catch (e) { if (/허용되지 않는|syntax|does not exist|개수/.test(e.message)) bad.push(x.line + ': ' + e.message); } }
      assertEqual(bad.join(' | '), '', 'all allowed');
      for (const f of ['electron/main.js', 'electron/po-service.js', 'electron/sync.js']) assert(!/\.tx\(async/.test(read(f)), f + ' has no multi-step saves');
    });
    await it('위험한 SQL은 서버에서도 거부 (권한 바꾸기, 기록 이름 속이기, 시스템 함수, 여러 문장)', async () => {
      for (const sql of ["SELECT set_config('role','service_role',true)", "SELECT set_config('request.jwt.claims','{}',true) FROM customers", 'SELECT pg_sleep(1)', 'SELECT * FROM auth.users', 'SELECT * FROM customers, auth.users', 'SELECT * FROM storage.objects', 'SELECT 1; DROP TABLE customers', 'DROP TABLE customers', 'TRUNCATE customers',
        "SELECT 1 FROM customers -- x", 'SELECT "set_config"(1)', "SELECT pg_catalog.set_config('role','x',true)", "SELECT set_config\n('role','x',true)", "SELECT E'\\'' FROM customers", "SELECT U&'x' FROM customers", 'SELECT $$x$$', "SELECT query_to_xml('select 1',true,true,'')", 'WITH x AS (DELETE FROM customers RETURNING *) SELECT * FROM x', "SELECT version()", 'SET ROLE service_role', "DELETE FROM audit_log", "UPDATE audit_log SET actor='x'", "INSERT INTO audit_log (action,table_name) VALUES ('x','y')", "SELECT restore_row('customers','{}')", 'SELECT * FROM customers INTO x'])
        await assertRejects(api._exec(api.h, sql, []), /./, sql);
      await assertRejects(api.query('SELECT 1 FROM customers WHERE id=?', []), /개수/); assert(Number((await api.one('SELECT COUNT(*) AS n FROM customers')).n) === 1, 'nothing was dropped');
      await assertRejects(api.tx(async t => { await t.run("UPDATE customers SET note='a'"); await t.run("UPDATE customers SET note='b'"); }), /한 문장만/);
    });
    await it('로그인하지 않으면(anon) 아무 함수도 부를 수 없음', async () => {
      const anon = as('anon'); for (const [n, a] of [['app_sql', { p_sql: 'SELECT * FROM customers' }], ['save_po', { p: {} }], ['save_expense', { p: {} }], ['import_data', { p: {} }], ['app_columns', {}]]) { const r = await anon(n, a); assert(r.error && /permission denied/.test(r.error.message), n + ' ' + JSON.stringify(r)); }
    });
    await it('로컬 백업과 복원도 로그인 권한으로 동작 (나눠 읽기 포함)', async () => {
      await p.exec("INSERT INTO expenses (name,amount,date) SELECT 'e'||n, n, '2026-12-01' FROM generate_series(1,1500) n");
      const f = path.join(TMP, 'api.sqlite'), n = await sync.backupToSqlite(api, f); assertEqual(n.expenses, 1501, 'more than one page');
      await assertRejects(sync.importFromSqlite(api, f), /이미 데이터가/); const direct = await as('authenticated')('import_data', { p: { customers: [] } }); assert(/이미 데이터가/.test(direct.error.message), 'server refuses too');
      await p.exec(read('supabase/reset-data.sql').replace("v_confirm TEXT := ''", "v_confirm TEXT := '초기화'").replace(':= FALSE', ':= TRUE')); await p.exec('DELETE FROM catalog');
      const r = await sync.importFromSqlite(api, f); assertEqual([r.tables.expenses, r.tables.customers, r.tables.po_items].join(), '1501,1,1', 'restored');
      assert((await svc.addCustomer(api, { name: '새 거래처' })).id > 1, 'next id'); assertEqual((await api.one('SELECT SUM(qty) AS q FROM stock_moves')).q, 6, 'stock');
    });
    await it('업데이트하는 동안 예전 컴퓨터 앱도 동작하고, 차단 SQL을 실행하면 막힘', async () => {
      await p.exec("CREATE ROLE app_desktop LOGIN PASSWORD 'x'"); await p.exec(SETUP);
      const q = async sql => { await p.exec('SET ROLE app_desktop'); try { return await p.query(sql); } finally { await p.exec('RESET ROLE'); } };
      assert((await q('SELECT * FROM customers')).rows.length === 2, 'old app reads'); await q("INSERT INTO catalog (name,price) VALUES ('예전 앱',1)"); await q("SELECT add_customer('예전')"); await assertRejects(q("DELETE FROM audit_log"), /denied/);
      await p.exec(read('supabase/disable-old-login.sql')); await assertRejects(q('SELECT * FROM customers'), /denied/); await p.exec(SETUP); await assertRejects(q('SELECT * FROM customers'), /denied/, 'stays off after re-running setup');
      assert((await api.query('SELECT * FROM customers')).length === 3, 'new app unaffected');
    });
    await p.close();
  }

  // ----------------------------------------------------------
  section('서버 함수(Edge Function)와 휴대폰 앱');
  {
    const EDGE = read('supabase/functions/analyze-receipt/index.ts');
    const RAI = read('electron/receipt-ai.js');
    const sharedPart = t => { const a = t.indexOf('// ===== SHARED PARSE START ====='), b = t.indexOf('// ===== SHARED PARSE END ====='); assert(a >= 0 && b > a, 'markers'); return t.slice(a, b); };
    await it('영수증 해석 코드가 컴퓨터 앱(receipt-ai.js)과 서버 함수에서 똑같음', () => assert(sharedPart(EDGE) === sharedPart(RAI), '두 파일의 SHARED PARSE 부분이 다릅니다'));
    await it('서버 함수는 사용자 토큰으로 접근하고 secret 키를 쓰지 않음', () => {
      assert(/Authorization: auth/.test(EDGE) && /auth\.getUser/.test(EDGE), 'user client');
      assert(!/SECRET_KEY|SERVICE_ROLE/.test(EDGE), 'no secret key');
      assert(/AZURE_DI_ENDPOINT/.test(EDGE) && /AZURE_DI_KEY/.test(EDGE), 'azure from secrets');
      assert(/bump_ai_usage/.test(EDGE) && /'Access-Control-Allow-Origin'/.test(EDGE), 'usage + CORS');
    });
    await it('라인별 HST 나누기를 쓰지 않음 (세금은 영수증 HST 총액)', () => {
      const M = read('electron/main.js');
      assert(!/allocateTax/.test(M) && !/allocateTax|aiAllocate/.test(APP) && !/allocateTax/.test(read('docs/app.js')), 'no allocation');
      assert(/taxable: 0, hst: 0/.test(M), 'desktop saves lines without tax');
    });
    await it('Azure 키를 앱이나 DB에 저장하지 않음', () => {
      for (const f of ['electron/main.js', 'src/app.js', 'electron/preload.js', 'docs/app.js']) assert(!/azure_di_key|ai-settings-save|aiSettingsSave/.test(read(f)), f);
    });
    const core = await import(require('url').pathToFileURL(path.join(ROOT, 'docs/core.js')).href);
    const imgu = require('../electron/image-util');
    await it('사진 크기 규칙이 컴퓨터 앱과 휴대폰 앱에서 같음 (짧은 변 1200px, 긴 변 10000px)', () => {
      const cases = [[4032, 3024], [3024, 4032], [1000, 2000], [1000, 12000], [800, 600], [50, 20000]];
      for (const [w, h] of cases) assertEqual(JSON.stringify(core.fitSize(w, h)), JSON.stringify(imgu.fitSize(w, h)), `${w}x${h}`);
      assertEqual(JSON.stringify(imgu.fitSize(3024, 4032)), JSON.stringify({ width: 1200, height: 1600 }), 'phone photo');
      assertEqual(JSON.stringify(imgu.fitSize(4032, 3024)), JSON.stringify({ width: 1600, height: 1200 }), 'sideways photo keeps text size');
      assertEqual(JSON.stringify(imgu.fitSize(1000, 12000)), JSON.stringify({ width: 833, height: 10000 }), 'azure max');
      assertEqual(JSON.stringify(imgu.fitSize(800, 600)), JSON.stringify({ width: 800, height: 600 }), 'small kept');
    });
    await it('긴 영수증 이어 붙이기 배치가 컴퓨터 앱과 휴대폰 앱에서 같음', () => {
      const cases = [[{ width: 900, height: 1300 }, { width: 900, height: 1300 }], [{ width: 3024, height: 4032 }, { width: 3024, height: 4032 }, { width: 2000, height: 1000 }],
        Array(8).fill({ width: 3024, height: 4032 }), [{ width: 600, height: 400 }]];
      for (const c of cases) assertEqual(JSON.stringify(core.stitchLayout(c)), JSON.stringify(imgu.stitchLayout(c)), 'same layout');
      const a = imgu.stitchLayout([{ width: 3024, height: 4032 }, { width: 3024, height: 4032 }, { width: 2000, height: 1000 }]);
      assertEqual(a.width, 1200, 'width 1200'); assertEqual(JSON.stringify(a.rects), JSON.stringify([{ y: 0, height: 1600 }, { y: 1600, height: 1600 }, { y: 3200, height: 600 }]), 'rects');
      const b = imgu.stitchLayout(Array(8).fill({ width: 3024, height: 4032 }));
      assert(b.height <= 10000 && b.width < 1200, 'scaled under 10000px: ' + b.width + 'x' + b.height);
      assertEqual(b.rects[7].y + b.rects[7].height, b.height, 'no gaps');
      let f = false; try { imgu.stitchLayout([]); } catch (e) { f = true; } assert(f, 'empty');
    });
    await it('HST %를 바꾸면 세전 금액 × 세율', () => {
      assertClose(core.taxFromRate(48.47, 13), 6.3, 1e-9, 'rate'); assertEqual(core.taxFromRate('', 13), 0, 'empty');
      assert(/aiT'\+id\)\.value=r2\(a\*r\/100\)/.test(APP), 'desktop uses subtotal × rate');
    });
    await it('휴대폰 앱이 저장하는 값이 save_receipt_draft에서 그대로 동작', async () => {
      await freshDb();
      const id = (await db.one("INSERT INTO expense_drafts (file_rel,file_hash) VALUES ('2026/12/p.jpg','ph') RETURNING id")).id;
      const p = core.buildSaveParams(id, { name: ' 식자재 ', date: '2026-12-14', amount: '48.47', hstRate: '13', tax: '3.06', note: '가맹점: H Mart',
        items: [{ description: 'CABBAGE', qty: 2, unitPrice: 4.99, amount: 9.98, taxable: false }, { description: 'SOAP', qty: 1, unitPrice: 4.51, amount: 4.51, taxable: true }, { description: '', amount: 0 }] });
      assertEqual(p.p_name, '식자재', 'trim'); assertEqual(p.p_items.length, 2, 'empty line dropped'); assertClose(p.p_tax, 3.06, 1e-9, 'receipt hst');
      assert(p.p_items.every(i => i.hst === 0 && i.taxable === 0), 'no per-line tax');
      const keys = Object.keys(p);
      assertEqual(keys.join(','), 'p_draft_id,p_name,p_date,p_amount,p_hst_rate,p_tax,p_note,p_items,p_category', 'param names');
      const sqlNames = SETUP.match(/FUNCTION save_receipt_draft\(([\s\S]*?)\)/)[1].match(/p_\w+/g).join(',');
      assertEqual(sqlNames, keys.join(','), 'same as SQL function');
      const r = await db.one('SELECT save_receipt_draft(?,?,?,?,?,?,?,CAST(? AS JSONB)) AS e', [p.p_draft_id, p.p_name, p.p_date, p.p_amount, p.p_hst_rate, p.p_tax, p.p_note, JSON.stringify(p.p_items)]);
      const items = await db.query('SELECT description,taxable,hst FROM expense_items WHERE expense_id=? ORDER BY line_no', [r.e]);
      assertEqual(items.length, 2, 'items'); assertEqual(items[1].hst, 0, 'no line hst');
      assertClose((await db.one('SELECT tax_hst FROM expenses WHERE id=?', [r.e])).tax_hst, 3.06, 1e-9, 'expense hst');
    });
    await it('QR 코드 주소의 설정 값을 휴대폰 앱이 읽음 (secret 키는 거부)', () => {
      const enc = o => Buffer.from(JSON.stringify(o), 'utf8').toString('base64url'); // electron/main.js의 mobile-qr과 같은 방식
      assert(/toString\('base64url'\)/.test(read('electron/main.js')), 'main.js uses base64url');
      const c = core.parseConfigHash('#cfg=' + enc({ u: 'https://abcdefghij.supabase.co/', k: 'sb_publishable_abc' }));
      assertEqual(JSON.stringify(c), JSON.stringify({ url: 'https://abcdefghij.supabase.co', key: 'sb_publishable_abc' }), 'parsed');
      assertEqual(core.parseConfigHash('#cfg=' + enc({ u: 'https://abcdefghij.supabase.co', k: 'sb_secret_abc' })), null, 'secret rejected');
      assertEqual(core.parseConfigHash('#cfg=' + enc({ u: 'https://evil.example.com', k: 'sb_publishable_abc' })), null, 'other host rejected');
      assertEqual(core.parseConfigHash('#nothing'), null, 'no cfg');
    });
    await it('사진 경로 형식이 컴퓨터 앱과 같음', () => {
      const src = read('electron/cloud.js');
      const fn = new Function(src.slice(src.indexOf('function storagePathFor'), src.indexOf('async function uploadBuffer')) + '; return storagePathFor;')();
      const re = /^2026\/12\/20261214_[a-zA-Z0-9가-힣_-]+_[a-z0-9]{1,6}\.jpg$/;
      assert(re.test(fn('H Mart #1', '.JPG', '2026-12-14')), 'desktop ' + fn('H Mart #1', '.JPG', '2026-12-14'));
      assertEqual(core.storagePathFor('H Mart #1', '.JPG', '2026-12-14', 'ab12cd'), '2026/12/20261214_H_Mart_1_ab12cd.jpg', 'phone');
    });
    await it('휴대폰 앱 화면에 넣는 값은 esc()를 거침', () => {
      const A = read('docs/app.js'); const bad = [];
      for (const m of A.matchAll(/\$\{([^}`]*\b(?:d|it|p|user)\.(?:name|merchant|source_name|created_by|description|file_rel|warnings|error|note|email|p_name)\b[^}`]*)\}/g))
        // esc(...) 안에 있는 부분을 빼고도 데이터 필드가 남으면 이스케이프하지 않은 것입니다.
        if (/\b(?:d|it|p|user)\.(?:name|merchant|source_name|created_by|description|file_rel|warnings|error|note|email|p_name)\b/.test(m[1].replace(/esc\([^()]*(?:\([^()]*\)[^()]*)*\)/g, '').replace(/[\w.]+\s*\?(?!\.)/g, ''))) bad.push(m[1]);
      assert(bad.length === 0, bad.join(' | '));
      assert(core.esc('<b>"x"</b>') === '&lt;b&gt;&quot;x&quot;&lt;/b&gt;', 'esc');
    });
    await it('PWA 파일 구성 (manifest, 아이콘, 서비스 워커)', () => {
      const m = JSON.parse(read('docs/manifest.webmanifest'));
      for (const i of m.icons) assert(fs.existsSync(path.join(ROOT, 'docs', i.src)), i.src);
      const sw = read('docs/sw.js');
      for (const f of ['index.html', 'app.js', 'core.js']) assert(sw.includes(f) && fs.existsSync(path.join(ROOT, 'docs', f)), f);
      const ver = require('../package.json').dependencies['@supabase/supabase-js'].replace(/^\^/, '');
      assert(read('docs/app.js').includes(`supabase-js@${ver}/+esm`), 'pinned supabase-js version ' + ver);
    });
  }

  // ----------------------------------------------------------
  section('보안');
  {
    const guard = require('../electron/sql-guard');
    await it('화면의 SQL은 모두 SQL 검사를 통과', () => {
      const bad = [];
      for (const st of stmts) for (const sql of expand(st.sql)) { try { guard.checkSql(sql, st.kind); } catch (e) { bad.push(`${st.line}: ${e.message}`); } }
      assert(bad.length === 0, bad.slice(0, 5).join(' | '));
    });
    await it('위험한 SQL은 거부', () => {
      const attacks = [
        ['DELETE FROM customers; DROP TABLE expenses', 'run'], ['SELECT * FROM customers; DELETE FROM customers', 'query'],
        ['DROP TABLE expenses', 'run'], ['ALTER TABLE expenses ADD COLUMN x TEXT', 'run'], ['GRANT ALL ON expenses TO anon', 'run'],
        ['SELECT * FROM auth.users', 'query'], ['SELECT * FROM customers, auth.users', 'query'], ['SELECT * FROM storage.objects', 'query'],
        ['SELECT * FROM pg_roles', 'query'], ['SELECT pg_read_file(\'x\') FROM customers', 'query'], ['SELECT * FROM information_schema.tables', 'query'],
        ['UPDATE customers SET name=1 -- x', 'run'], ['UPDATE customers SET name=1 /* x */', 'run'], ['DELETE FROM customers', 'query'],
        ['WITH d AS (DELETE FROM customers RETURNING id) SELECT * FROM d', 'query'], ['SELECT * FROM customers FOR UPDATE', 'query'],
        ['INSERT INTO audit_log (action,table_name) VALUES (1,2)', 'run'], ['DELETE FROM audit_log', 'run'], ['UPDATE audit_log SET actor=1', 'run'],
        ['SELECT set_config(\'app.user\',\'x\',false) FROM customers', 'query'], ['SELECT 1', 'query'], ['COPY customers TO \'/tmp/x\'', 'run'],
        ['SELECT * FROM "Customers"', 'query'], ['SELECT $$x$$ FROM customers', 'query'], ['', 'query']
      ];
      for (const [q, k] of attacks) { let f = false; try { guard.checkSql(q, k); } catch (e) { f = true; } assert(f, 'allowed: ' + q); }
      assert(guard.checkSql("SELECT * FROM customers WHERE name='a; DROP TABLE x -- '", 'query'), 'string contents are ignored');
    });
    await it('main.js가 화면 SQL을 실행하기 전에 검사함', () => {
      const M = read('electron/main.js');
      assert(/checkSql\(sql, 'query'\); return \{ ok: true, data: await needDb\(\)\.query/.test(M), 'db-query');
      assert(/checkSql\(sql, 'run'\);\s*const r = await needDb\(\)\.run/.test(M), 'db-run');
    });
    await it('앱 창 잠금: 외부 이동·새 창 차단, 샌드박스, 인보이스 창 스크립트 끔', () => {
      const M = read('electron/main.js');
      assert(/setWindowOpenHandler\([^)]*\)\s*=>\s*\{[^}]*action: 'deny'/.test(M.replace(/\n/g, ' ')), 'window open denied');
      assert(/will-navigate/.test(M) && /sandbox: true, nodeIntegration: false/.test(M) && /contextIsolation: true/.test(M), 'nav + sandbox');
      assert(/javascript: false/.test(M), 'pdf window without js');
    });
    await it('화면 보안 정책(CSP): 외부 스크립트·외부 연결 차단', () => {
      const csp = h => (h.match(/Content-Security-Policy" content="([^"]+)"/) || [])[1] || '';
      const a = csp(read('src/index.html'));
      assert(/script-src 'self'/.test(a) && /connect-src 'none'/.test(a) && /object-src 'none'/.test(a) && !/unsafe-eval/.test(a), 'desktop: ' + a);
      const b = csp(read('docs/index.html'));
      assert(/script-src 'self' https:\/\/cdn\.jsdelivr\.net;/.test(b) && !/unsafe-inline'[^;]*;\s*style/.test(b.split('script-src')[1].split(';')[0] + ';style'), 'phone script-src: ' + b);
      assert(/connect-src 'self' https:\/\/\*\.supabase\.co wss:\/\/\*\.supabase\.co/.test(b), 'phone connect-src incl. realtime websocket');
      assert(!/<script>|\son[a-z]+="/i.test(read('docs/index.html')) && !/\son[a-z]+=\\?"/.test(read('docs/app.js')), 'phone has no inline scripts/handlers');
    });
    await it('Supabase: anon 차단, 사진 삭제 제한, 덮어쓰기 금지, 변경 기록은 읽기만', () => {
      const sb = SETUP.split('-- ===== SUPABASE ONLY BELOW =====')[1];
      assert(/REVOKE ALL ON ALL TABLES IN SCHEMA public FROM anon/.test(sb) && /REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC, anon/.test(sb), 'anon revoked');
      assert(sb.indexOf('REVOKE EXECUTE ON ALL FUNCTIONS') < sb.indexOf('GRANT EXECUTE ON FUNCTION save_receipt_draft'), 'revoke before grants');
      assert(!/CREATE POLICY receipts_staff_update/.test(sb), 'no update policy');
      assert(/receipts_staff_delete[\s\S]*NOT EXISTS[\s\S]*public\.expenses/.test(sb), 'delete only unattached photos');
      assert(/receipts_staff_insert[\s\S]*name ~ '\^\[0-9\]\{4\}\/\[0-9\]\{2\}\//.test(sb), 'path format');
      assert(/REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON audit_log FROM authenticated/.test(sb) && /audit_read ON audit_log FOR SELECT/.test(sb), 'audit read-only');
    });
    await it('사진 삭제 규칙: Expense에 연결된 사진만 보호 (여러 장 경로 포함)', async () => {
      await freshDb();
      const pol = SETUP.match(/CREATE POLICY receipts_staff_delete[\s\S]*?USING \(([\s\S]*?)\);\n/)[1];
      await pg.exec("CREATE SCHEMA IF NOT EXISTS storage; DROP TABLE IF EXISTS storage.objects; CREATE TABLE storage.objects (bucket_id TEXT, name TEXT, metadata JSONB);");
      await db.run("INSERT INTO expenses (name,amount,date,receipt_path) VALUES ('a',1,'2026-12-01','2026/12/a.jpg|2026/12/b.jpg')");
      const can = async n => (await db.one(`SELECT (${pol.replace(/objects\.name/g, '?::TEXT').replace(/\bname\b/g, '?::TEXT')}) AS ok FROM (SELECT 'receipts' AS bucket_id) objects`, Array((pol.match(/objects\.name|\bname\b/g) || []).length).fill(n))).ok;
      assertEqual(await can('2026/12/a.jpg'), false, 'first attached'); assertEqual(await can('2026/12/b.jpg'), false, 'second attached');
      assertEqual(await can('2026/12/c.jpg'), true, 'unattached'); assertEqual(await can('2026/12/a'), false === true ? 0 : true, 'prefix is not a match');
    });
  }

  // ----------------------------------------------------------
  section('변경 기록 (audit_log)');
  await freshDb();
  await it('누가 추가·수정·삭제했는지 자동으로 남음 (컴퓨터 앱 = 로그인 이메일)', async () => {
    db.setActor('owner@shop.ca');
    try {
      const r = await svc.saveExpense(db, { name: '식자재', amount: 10, date: '2026-12-18', hst: 1.3, items: [{ description: 'A', amount: 10 }] });
      await svc.saveExpense(db, { id: r.id, name: '식자재', amount: 12, date: '2026-12-18', hst: 1.3, items: [] });
      await svc.saveExpense(db, { id: r.id, name: '식자재', amount: 12, date: '2026-12-18', hst: 1.3, items: [] }); // 바뀐 것 없음
      await db.run('DELETE FROM expenses WHERE id=?', [r.id]);
      const log = await db.query("SELECT actor,action,row_id,old_data,new_data FROM audit_log WHERE table_name='expenses' ORDER BY id");
      assertEqual(log.map(l => l.action).join(','), 'INSERT,UPDATE,DELETE', 'actions (no-op update skipped)');
      assert(log.every(l => l.actor === 'owner@shop.ca' && Number(l.row_id) === Number(r.id)), 'actor/row');
      const u = log[1]; const o = typeof u.old_data === 'string' ? JSON.parse(u.old_data) : u.old_data, n = typeof u.new_data === 'string' ? JSON.parse(u.new_data) : u.new_data;
      assertEqual(o.amount, 10, 'old'); assertEqual(n.amount, 12, 'new');
      const items = await db.query("SELECT action FROM audit_log WHERE table_name='expense_items' ORDER BY id");
      assertEqual(items.map(i => i.action).join(','), 'INSERT,DELETE', 'items: added once, removed once (no-op save leaves items alone)');
      await svc.addCustomer(db, { type: 'individual', name: '김' });
      assertEqual((await db.one("SELECT actor FROM audit_log WHERE table_name='customers'")).actor, 'owner@shop.ca', 'customers too');
    } finally { db.setActor(null); }
  });
  await it('로그인 정보가 없으면 DB 계정 이름으로 남음', async () => {
    await db.run("INSERT INTO catalog (name,price) VALUES ('x',1)");
    const a = (await db.one("SELECT actor FROM audit_log WHERE table_name='catalog' ORDER BY id DESC LIMIT 1")).actor;
    assert(a && a !== 'owner@shop.ca', 'fallback actor: ' + a);
  });
  await it('휴대폰 앱(로그인 토큰의 이메일)도 기록', async () => {
    await db.tx(async t => {
      await t.query("SELECT set_config('request.jwt.claims', ?, true)", [JSON.stringify({ email: 'staff@shop.ca', role: 'authenticated' })]);
      await t.run("INSERT INTO catalog (name,price) VALUES ('phone',2)");
    });
    assertEqual((await db.one("SELECT actor FROM audit_log WHERE table_name='catalog' ORDER BY id DESC LIMIT 1")).actor, 'staff@shop.ca', 'jwt email');
  });
  await it('변경 기록은 백업에 포함되고, 가져오기에서는 빠짐', () => {
    assert(sync.TABLES.includes('audit_log'), 'backup');
    assert(/table === 'audit_log'\) continue/.test(read('electron/sync.js')), 'import skips');
  });

  // ----------------------------------------------------------
  section('일시 정지 방지 · 실시간 반영 · 동시 수정 · 인증서');
  await it('keep_alive(): 데이터 없이 ok만 돌려주고, 로그인 없이(anon) 부를 수 있음', async () => {
    await freshDb();
    const r = (await db.one('SELECT keep_alive() AS k')).k;
    assert(/^ok \d{4}-\d{2}-\d{2} /.test(r), r);
    assert(/GRANT EXECUTE ON FUNCTION keep_alive\(\) TO anon/.test(SETUP), 'anon grant');
    const sb = SETUP.split('-- ===== SUPABASE ONLY BELOW =====')[1];
    assert(sb.indexOf('REVOKE EXECUTE ON ALL FUNCTIONS') < sb.indexOf('GRANT EXECUTE ON FUNCTION keep_alive'), 'grant after revoke');
  });
  await it('GitHub Actions 예약 작업: 매일 keep_alive 호출, 비밀 값은 Secrets에서', () => {
    const y = read('.github/workflows/supabase-keepalive.yml');
    assert(/schedule:\s*\n\s*- cron: '\d+ \d+ \* \* \*'/.test(y), 'daily cron');
    assert(/rpc\/keep_alive/.test(y) && /secrets\.SUPABASE_URL/.test(y) && /secrets\.SUPABASE_PUBLISHABLE_KEY/.test(y), 'secrets');
    assert(!/sb_publishable_[A-Za-z0-9]{6,}|sb_secret_|supabase\.co\/?["' ]/.test(y.replace(/https:\/\/<프로젝트ID>\.supabase\.co/, '')), 'no real values in file');
    assert(/workflows\/supabase-keepalive\.yml\/enable/.test(y), 'keeps itself enabled');
    assert(/docs\/connection\.json/.test(y) && /actions\/checkout@/.test(y), 'reads the bundled connection');
    assert(require('../package.json').build.files.includes('!.github/**'), 'not packaged');
  });
  await it('실시간 반영: 테이블이 Realtime에 등록되고, 화면이 바뀐 표에 맞춰 새로 고침', () => {
    const sb = SETUP.split('-- ===== SUPABASE ONLY BELOW =====')[1];
    for (const t of ['expenses', 'expense_drafts', 'purchase_orders', 'customers', 'catalog']) assert(new RegExp(`ARRAY\\[[^\\]]*'${t}'[^\\]]*\\][\\s\\S]*supabase_realtime`).test(sb.slice(sb.indexOf('실시간 반영'))), 'publication ' + t);
    const M = read('electron/main.js');
    assert(/Date\.now\(\) - lastLocalWrite < 3000/.test(M) && /'data-changed'/.test(M), 'main ignores own writes');
    assert(/busyEditing\(\)/.test(APP) && /showChangedBar/.test(APP), 'no refresh while editing');
    const pages = APP.match(/const PAGE_TABLES=\{([\s\S]*?)\n\};/)[1];
    for (const fn of ['refreshDash', 'renderCusts', 'renderCatalog', 'refreshPO', 'refreshExp', 'refreshCR', 'refreshTaxReport', 'loadAudit']) {
      assert(pages.includes(fn + '(') && new RegExp(`window\\.${fn}=|function ${fn}\\(`).test(APP), 'refresh fn ' + fn);
    }
    assert(/sb\.channel\('gb-drafts'\)/.test(read('docs/app.js')), 'phone listens too');
  });
  await it('동시 수정: 실제로 바뀐 경우에만 row_version이 올라감', async () => {
    await freshDb();
    await db.run("INSERT INTO catalog (name,price) VALUES ('a',1)");
    await db.run('UPDATE catalog SET price=1 WHERE id=1');
    assertEqual((await db.one('SELECT row_version FROM catalog WHERE id=1')).row_version, 1, 'no-op');
    await db.run('UPDATE catalog SET price=2 WHERE id=1');
    assertEqual((await db.one('SELECT row_version FROM catalog WHERE id=1')).row_version, 2, 'changed');
    await db.run('UPDATE catalog SET price=2, row_version=1 WHERE id=1');
    assertEqual((await db.one('SELECT row_version FROM catalog WHERE id=1')).row_version, 2, 'cannot be forced back');
    const r = await db.run('UPDATE catalog SET price=3 WHERE id=1 AND row_version=?', [1]);
    assertEqual(r.changes, 0, 'stale version updates nothing');
  });
  await it('동시 수정: 다른 사람이 먼저 바꾼 Expense·PO는 저장 거부', async () => {
    await freshDb();
    const e = await svc.saveExpense(db, { name: 'A', amount: 10, date: '2026-12-19', hst: 0, items: [] });
    const v1 = (await db.one('SELECT row_version FROM expenses WHERE id=?', [e.id])).row_version;
    await svc.saveExpense(db, { id: e.id, name: 'A (다른 사람)', amount: 11, date: '2026-12-19', hst: 0, items: [], version: v1 });
    await assertRejects(svc.saveExpense(db, { id: e.id, name: 'A (나)', amount: 12, date: '2026-12-19', hst: 0, items: [], version: v1 }), /먼저 변경했습니다/);
    assertEqual((await db.one('SELECT name FROM expenses WHERE id=?', [e.id])).name, 'A (다른 사람)', 'not overwritten');
    await db.run("INSERT INTO customers (cust_id,type,name) VALUES ('C-01','individual','k')");
    await db.run("INSERT INTO catalog (name,price) VALUES ('p',5)");
    const po = await svc.savePO(db, { customerId: 1, orderDate: '2026-12-19', items: [{ catId: 1, name: 'p', qty: 1, price: 5 }] });
    const pv = (await db.one('SELECT row_version FROM purchase_orders WHERE id=?', [po.id])).row_version;
    await svc.addPayment(db, po.id, 5, '2026-12-19', ''); // 결제로 상태가 바뀜
    await assertRejects(svc.savePO(db, { id: po.id, customerId: 1, orderDate: '2026-12-19', note: 'x', items: [{ catId: 1, name: 'p', qty: 2, price: 5 }], version: pv }), /먼저 변경했습니다/);
    const nv = (await db.one('SELECT row_version FROM purchase_orders WHERE id=?', [po.id])).row_version;
    assert((await svc.savePO(db, { id: po.id, customerId: 1, orderDate: '2026-12-19', items: [{ catId: 1, name: 'p', qty: 2, price: 5 }], version: nv })).ok, 'fresh version saves');
  });
  await it('화면: 수정 창이 버전을 함께 보냄 (PO, Expense, 거래처, 제품)', () => {
    assert(/version:id\?\(\$\('#editVer'\)\?\.value\?\?null\):null/.test(APP), 'PO');
    assert(/items:_expItems,version:id\?/.test(APP), 'expense');
    assert(/api\.updateCustomer\(\{id,[^}]*version:\$\('#editVer'\)/.test(APP), 'customer');
    assert(/UPDATE catalog SET name=\?,price=\?,note=\?,unit=\?,taxable=\?,prices=\? WHERE id=\? AND row_version=\?/.test(APP), 'catalog');
  });

  // ----------------------------------------------------------
  section('제거된 기능 확인');
  await it('OneDrive 저장, DB 잠금, 스캔 폴더(받은편지함) 코드가 없음', () => {
    assert(!fs.existsSync(path.join(ROOT, 'electron/db-location.js')), 'db-location.js');
    assert(!fs.existsSync(path.join(ROOT, 'electron/db-schema.js')), 'db-schema.js');
    for (const f of ['electron/main.js', 'electron/preload.js', 'src/app.js']) {
      const s = read(f);
      assert(!/OneDrive|onedrive|받은편지함|ai-import-inbox|aiImportInbox|openDocsFolder|docs-folders|db-location|\.lock\b|restore-db|ai-draft-discard/.test(s), f);
    }
  });
  await it('GloriaFood, 입출고 이력, material_log, PO 영수증 코드가 없음 (인보이스는 유지)', () => {
    for (const f of ['electron/main.js', 'electron/preload.js', 'src/app.js', 'src/index.html']) assert(!/glf|gloria/i.test(read(f)), f);
    assert(!/loadStockHistory|refreshSH|입출고 이력/.test(APP + read('src/index.html')), 'stock history');
    assert(!(APP + read('seed-data.sql') + SETUP).includes('material_log'), 'material_log');
    assert(!/openReceiptDialog|buildReceiptHTML|genReceipt|receiptNo/.test(APP), 'po receipt');
    assert(/window\.genInvoice=/.test(APP) && /generate-invoice-pdf/.test(read('electron/main.js')), 'invoice kept');
  });
  await it('preload의 기능이 모두 main.js에 연결됨', () => {
    const main = read('electron/main.js');
    const ch = [...read('electron/preload.js').matchAll(/ipcRenderer\.(?:invoke|sendSync|on)\('([^']+)'/g)].map(m => m[1]);
    const sent = ['ai-progress', 'update-status', 'menu-action', 'backup-status'];
    for (const c of ch) assert(main.includes(`'${c}'`) || sent.includes(c), 'not handled: ' + c);
  });
  await it('app.js가 쓰는 api 함수가 모두 preload에 있음', () => {
    const pre = read('electron/preload.js');
    const used = new Set([...APP.matchAll(/\bapi\.([a-zA-Z]+)\(/g)].map(m => m[1]));
    for (const u of used) assert(new RegExp(`\\b${u}:`).test(pre), 'missing in preload: ' + u);
  });

  // ----------------------------------------------------------
  section('화면 코드 (app.js)');
  {
    const pick = name => APP.split('\n').find(l => l.startsWith(`const ${name}=`));
    const ymd = eval('(' + pick('ymd').replace(/^const ymd=/, '').replace(/;$/, '') + ')');
    await it('로컬 날짜: 저녁 9시(토론토)에도 당일 날짜', () => {
      assertEqual(ymd(new Date(2026, 11, 12, 21, 30)), '2026-12-12', 'evening'); assertEqual(ymd(new Date(2026, 0, 1, 0, 5)), '2026-01-01', 'midnight');
      assert(!/toISOString/.test(pick('today')) && !/toISOString/.test(pick('monthAgo')), 'no toISOString');
    });
    const esc = eval(pick('esc').replace(/^const esc=/, '').replace(/;$/, ''));
    await it('esc()가 특수 문자를 바꿈', () => {
      assertEqual(esc(`<img src=x onerror="a('b')">&`), '&lt;img src=x onerror=&quot;a(&#39;b&#39;)&quot;&gt;&amp;', 'escaped');
      assertEqual(esc(null), '', 'null'); assertEqual(esc(12.5), '12.5', 'number');
    });
    await it('사용자 데이터 필드가 모두 esc()를 거쳐 출력됨', () => {
      const fields = /\.(description|name|note|notes|cn|ccid|cph|caddr|phone|address|contact|product_name|pname|cust_id|display|delivery_address|order_date|payment_method|payment_status|date|uom|cat|receipt_path|email)\b/;
      const bad = []; let i = 0;
      while ((i = APP.indexOf('${', i)) >= 0) {
        let d = 0, j = i + 1;
        for (; j < APP.length; j++) { if (APP[j] === '{') d++; else if (APP[j] === '}') { d--; if (d === 0) break; } }
        const expr = APP.slice(i + 2, j).trim();
        if (!expr.includes('`') && fields.test(expr) && !/^(esc|fC|fN|encodeURIComponent)\(/.test(expr) && !(/^row\(/.test(expr) && expr.includes('esc(')) && !/===|\?.*:/.test(expr))
          bad.push(`${APP.slice(0, i).split('\n').length}: ${expr}`);
        i += 2;
      }
      assert(bad.length === 0, 'unescaped: ' + bad.slice(0, 5).join(' | '));
    });
    await it('매출과 지출은 모든 화면에서 HST를 뺀 금액이고, HST는 따로 표시', () => {
      const part = (a, b) => APP.slice(APP.indexOf(a), APP.indexOf(b));
      const scr = { dash: part('window.refreshDash=', '// COMPANY INFO'), list: part('window.refreshPO=', 'window.selectPO='), report: part('window.refreshCR=', '// 세무 자료:'), tax: part('window.refreshTaxReport=', 'window.exportTaxXlsx=') };
      for (const [k, t] of Object.entries(scr)) {
        assert(t.length > 500 && t.includes('HST'), k + ' found');
        const sums = (t.replace(/[^\n]*GROUP BY po\.ref_po_id[^\n]*/, '').match(/SUM\((?:po\.)?total[^)]*\)/g) || []).filter(x => !/paid_amount/.test(x));
        assert(sums.length > 0 && sums.every(x => /total-(po\.)?tax_hst\)/.test(x)), k + ': ' + sums.join(' '));
      }
      assert(!/CRA에 (낼|납부)|CRA에서 (돌려받|환급)|taxBalance|splitHST|50%만 공제/.test(APP + read('electron/main.js') + read('docs/core.js')), 'no automatic tax calculation');
    });
    await it('배달비, 배달 시간, 주문 경로, 임시 배송 주소: 저장, 수정, 합계, 환불', async () => {
      const core = await import(require('url').pathToFileURL(path.join(ROOT, 'docs/core.js')).href);
      assertEqual(APP.match(/const ORDER_SOURCES = (\[[^\]]*\])/)[1], JSON.stringify(core.ORDER_SOURCES).replace(/"/g, "'").replace(/,/g, ', '), 'same list');
      const p5 = new PGlite(); await p5.exec(CORE_SQL + "; INSERT INTO catalog (name,price,taxable) VALUES ('김치',10,0),('접시',10,1); SELECT add_customer('가','','1 King St')");
      const one = async (s, a) => Object.values((await p5.query(s, a)).rows[0])[0], po = async id => (await p5.query('SELECT delivery_time AS t,delivery_fee::float8 AS f,order_source AS s,delivery_address AS a,total::float8 AS total,tax_hst::float8 AS h,discount::float8 AS d,row_version AS v FROM purchase_orders WHERE id=$1', [id])).rows[0];
      const mk = (items, x, disc = 0) => one('SELECT create_po(1,$1,$1,$2::jsonb,$3,$4,$5,$6,13,$7::jsonb)', ['2026-12-26', JSON.stringify(items), 'CASH', '', disc, '$', JSON.stringify(x)]);
      const K = { catId: 1, qty: 2 }, D = { catId: 2, qty: 2 }, X = { deliveryTime: '14:30', deliveryFee: 7, orderSource: '인스타', deliveryAddress: '9 Queen St' };
      const a = (await mk([K], X)).id; let r = await po(a); assertEqual([r.t, r.f, r.s, r.a, r.total, r.h].join('|'), '14:30|7|인스타|9 Queen St|27|0', 'saved, no HST for kimchi');
      const cat = [{ id: 1, price: 10, taxable: 0 }, { id: 2, price: 10, taxable: 1 }], js = l => l.map(i => ({ qty: i.qty, price: 10, taxable: i.catId === 1 ? 0 : 1 }));
      for (const [l, disc] of [[[D], 0], [[K, D], 0], [[K, D], 3.33], [[K], 5]]) { const x = await po((await mk(l, { deliveryFee: 7.77 }, disc)).id); assertEqual([svc.calcTotals(js(l), disc, '$', 13, 7.77).total, core.orderPreview(l, cat, 13, { discount: disc, type: '$' }, 7.77).total].join(), [x.total, x.total].join(), 'DB = desktop = phone'); assertEqual(x.t, '10:00', 'default time'); }
      const upd = (id, v, x) => x ? one('SELECT update_po($1,$2,1,$3,$3,$4::jsonb,$5,$6,$7::jsonb)', [id, v, '2026-12-26', JSON.stringify([K]), 'CASH', '', JSON.stringify(x)]) : one('SELECT update_po($1,$2,1,$3,$3,$4::jsonb,$5,$6)', [id, v, '2026-12-26', JSON.stringify([K]), 'CASH', '']);
      await upd(a, r.v); r = await po(a); assertEqual([r.t, r.f, r.s, r.a, r.total].join('|'), '14:30|7|인스타|9 Queen St|27', 'old phone app keeps them');
      const J1 = o => one('SELECT save_po($1::jsonb)', [JSON.stringify({ id: a, customerId: 1, orderDate: '2026-12-26', items: [{ catId: 1, name: '김치', qty: 2, price: 10, taxable: 0 }], ...o })]);
      await J1({}); assertEqual((await po(a)).f, 7, 'old desktop app keeps them'); await J1({ deliveryAddress: ' 1 King St ', deliveryFee: 0, deliveryTime: '', orderSource: '' }); r = await po(a); assertEqual([r.t, r.f, r.s, r.a, r.total].join('|'), '|0|||20', 'cleared, same address is not temporary');
      await assertRejects(J1({ deliveryFee: -1 }), /배달비/); await assertRejects(J1({ deliveryTime: '25:00' }), /배달 시간/);
      const list = await one("SELECT delivery_orders('all','queen','2026-12-26')"); assertEqual(list.length, 0, 'no temp address now'); await J1({ deliveryAddress: '9 Queen St' });
      const l2 = (await one("SELECT delivery_orders('all','queen','2026-12-26')"))[0]; assertEqual([l2.address, l2.cust_address, l2.temp_address].join('|'), '9 Queen St|1 King St|9 Queen St', 'address to go, address of the customer');
      assertEqual((await one("SELECT order_form('')")).sources.join(), '', 'sources'); await J1({ orderSource: '전화' }); assertEqual((await one("SELECT order_form('')")).sources.join(), '전화', 'typed source is offered next time');
      // 환불: 일부 반품은 배달비 제외, 전부 반품하면 배달비까지
      const b = (await mk([K, D], { deliveryFee: 5 }, 4)).id, it2 = (await p5.query('SELECT id FROM po_items WHERE po_id=$1 ORDER BY id', [b])).rows, T = await po(b); await p5.query('SELECT set_delivered($1,true)', [b]); await p5.query("SELECT add_payment($1,$2,'2026-12-26','현금')", [b, T.total]);
      const rf = l => one("SELECT refund_po($1,$2::jsonb,0,'현금','2026-12-27')", [b, JSON.stringify(l)]);
      const r1 = await rf([{ itemId: it2[0].id, qty: 2 }]); assertEqual(r1.total, 18, 'item minus its discount, no delivery fee'); const r2 = await rf([{ itemId: it2[1].id, qty: 2 }]);
      assertEqual(Math.round((r1.total + r2.total) * 100) / 100, T.total, 'everything'); assertEqual(await one("SELECT sum(total)::float8 FROM purchase_orders WHERE id=$1 OR ref_po_id=$1", [b]), 0, 'zero'); assertEqual(await one("SELECT sum(tax_hst)::float8 FROM purchase_orders WHERE id=$1 OR ref_po_id=$1", [b]), 0, 'HST zero');
      const x2 = await po(r2.id); assertEqual([x2.f, x2.d].join(), '-5,-2', 'fee and discount of the refund'); assertEqual(await one("SELECT sum(delivery_fee)::float8 FROM purchase_orders WHERE id=$1 OR ref_po_id=$1", [b]), 0, 'fee zero'); await p5.close();
    });
    await it('배달 목록 엑셀: 품목마다 한 줄, 주문마다 칸 합치기, 맨 위 합계', async () => {
      const dx = require('../electron/delivery-xlsx'); assertEqual([dx.time12('10:00'), dx.time12('00:05'), dx.time12('12:30'), dx.time12('')].join(), '10:00 AM,12:05 AM,12:30 PM,', 'time');
      const o = { name: '=1+1', phone: '0416', address: 'A', temp: true, orderDate: '2026-12-25', date: '2026-12-26', time: '10:00', fee: 5, tax: 0, due: 55, source: '카카오', note: 'n', items: [{ name: '맛김치 2kg', unit: '2kg', kg: 2, qty: 1, total: 25 }, { name: '깍두기 30lb', unit: '30lb', kg: 13.6, qty: 1, total: 25 }] };
      const buf = await dx.build([o, { ...o, done: true, tax: 1.3, items: [o.items[0]] }]).xlsx.writeBuffer(), wb = new (require('exceljs').Workbook)(); await wb.xlsx.load(buf); const w = wb.worksheets[0], v = a => w.getCell(a).value;
      assertEqual([v('H3'), v('I3'), v('H4'), v('I4'), v('J4'), v('M3'), v('M5'), v('A5')].join('|'), '맛김치 2kg|2|깍두기 30lb|30lb|1|NO TAX|1.3|완료', 'cells'); assertEqual(v('B3'), '=1+1', 'text, not a formula'); assertEqual(v('C3'), '0416', 'phone keeps 0');
      assert(w.getCell('B4').isMerged && !w.getCell('H4').isMerged && !w.getCell('B5').isMerged, 'merged per order'); assertEqual(v('K1').formula + v('K1').result, 'SUM(K3:K5)75', 'total'); assertEqual(v('L1').result, 10, 'fee once per order'); assertEqual(w.pageSetup.orientation, 'landscape', 'print');
    });
    await it('단가, 제품, 거래처, 세율을 바꾸거나 지워도 이전 주문, 입금, 환불, 지출은 그대로', async () => {
      const p6 = new PGlite(); await p6.exec(CORE_SQL); const one = async (s, a) => Object.values((await p6.query(s, a)).rows[0])[0], all = async s => (await p6.query(s)).rows;
      // 단가 없이 등록한 제품을 단가를 직접 입력해서 주문
      await p6.exec("UPDATE company_info SET tax_hst=13; INSERT INTO catalog (name,price,taxable) VALUES ('맛김치',0,0),('접시',10,1),('깍두기',0,0); SELECT add_customer('가','416','1 King St')");
      const mk = items => one("SELECT create_po(1,'2026-12-01','2026-12-02',$1::jsonb,'CASH','',2,'$')", [JSON.stringify(items)]);
      const lines = [{ catId: 1, qty: 3, unit: '2kg', price: 23.5 }, { catId: 2, qty: 1, price: 10 }];
      const a = (await mk(lines)).id, b = (await mk([{ catId: 1, qty: 2, unit: '4kg', price: 39 }])).id, c = (await mk([{ catId: 3, qty: 1, unit: '2kg', price: 25 }])).id;
      for (const id of [a, c]) await p6.query('SELECT set_delivered($1,true)', [id]);
      await p6.query("SELECT add_payment($1,20,'2026-12-03','현금')", [a]); const it1 = (await p6.query('SELECT id FROM po_items WHERE po_id=$1 ORDER BY id', [a])).rows[0].id;
      await p6.query("SELECT refund_po($1,$2::jsonb,0,'현금','2026-12-04')", [a, JSON.stringify([{ itemId: it1, qty: 1 }])]);
      await one('SELECT save_expense($1::jsonb)', [JSON.stringify({ name: '배추', amount: 50, date: '2026-12-01', hst: 6.5, hstRate: 13, category: '8320' })]);
      const snap = async () => JSON.stringify([await all('SELECT id,kind,order_no,order_date,delivery_date,subtotal,discount,tax_hst,tax_hst_rate,total,paid_amount,payment_status,delivered,row_version FROM purchase_orders ORDER BY id'), await all('SELECT id,po_id,product_name,unit,qty,price,total,taxable,stock_qty FROM po_items ORDER BY id'),
        await all('SELECT id,po_id,amount,date FROM payment_log ORDER BY id'), await all('SELECT id,name,amount,tax_hst,tax_hst_rate,category FROM expenses ORDER BY id')]);
      const before = await snap();
      await p6.exec(`UPDATE catalog SET price=99, prices='{"2kg":50,"4kg":80}', taxable=1, name='맛김치(새 이름)' WHERE id=1; UPDATE catalog SET price=1, taxable=0 WHERE id=2; UPDATE company_info SET tax_hst=5, name='새 회사';
        SELECT update_customer(1,'나','647','9 Queen St','새 메모'); SELECT add_customer('나','','','',true); SELECT add_stock_units(1,'make','[{"unit":"2kg","qty":10}]'::jsonb)`);
      assertEqual(await snap(), before, 'price, tax, name, customer, rate');
      // 내용을 바꾸지 않고 다시 저장: 휴대폰(update_po), 컴퓨터(save_po)
      const o = (await one("SELECT delivery_orders('all','id:'||$1,'2026-12-26')", [b]))[0], line = o.items.map(i => ({ catId: i.catId, name: i.name, qty: i.qty, unit: i.unit, price: i.price, taxable: i.taxable })), tot = async id => (await p6.query('SELECT subtotal,tax_hst,total FROM purchase_orders WHERE id=$1', [id])).rows[0], t0 = JSON.stringify(await tot(b));
      await one('SELECT update_po($1,$2,1,$3,$4,$5::jsonb,$6,$7)', [b, o.version, o.order_date, o.delivery_date, JSON.stringify(line), 'CASH', '']); assertEqual(JSON.stringify(await tot(b)), t0, 'phone: saved again');
      await one('SELECT save_po($1::jsonb)', [JSON.stringify({ id: b, customerId: 1, orderDate: o.order_date, deliveryDate: o.delivery_date, discount: o.discount, discountType: o.discount_type, hstRate: o.hst_rate, items: line })]); assertEqual(JSON.stringify(await tot(b)), t0, 'desktop: saved again');
      // 환불은 지금 단가가 아니라 주문할 때의 단가로
      assertEqual((await one("SELECT refund_po($1,$2::jsonb,0,'현금','2026-12-05','',false,true)", [a, JSON.stringify([{ itemId: it1, qty: 1 }])])).total, 22.92, 'refund uses the order price'); // 23.5 − 할인 2 × 23.5/80.5
      const r = await one("SELECT (create_po(1,'2026-12-06','','[{\"catId\":1,\"qty\":1,\"unit\":\"2kg\"}]'::jsonb))->>'subtotal'"); assertEqual(Number(r), 50, 'new orders use the new price');
      // 제품을 지웠다가 복원: 금액은 그대로, 미배달 주문은 생산재고에 다시 연결
      const s1 = await snap(); await p6.exec('DELETE FROM catalog WHERE id IN (1,3)'); assertEqual((await snap()), s1, 'product deleted'); assertEqual(await one('SELECT count(*)::int FROM po_items WHERE catalog_id=1'), 0, 'unlinked');
      await p6.query('SELECT restore_deleted($1)', [await one("SELECT max(id) FROM audit_log WHERE table_name='catalog' AND action='DELETE' AND row_id=1")]); assertEqual(await snap(), s1, 'product restored'); assert(await one('SELECT count(*)::int FROM po_items WHERE catalog_id=1') >= 3, 'linked again'); assertEqual(await one('SELECT count(*)::int FROM po_items WHERE catalog_id=3'), 0, 'only the restored product'); await p6.close();
    });
    await it('입력 창: 바깥을 눌러도 닫히지 않고, 날짜 연도는 4자리', () => {
      for (const f of ['src/app.js', 'docs/app.js', 'docs/orders.js']) for (const m of read(f).match(/type="date"[^>]*/g) || []) assert(/max="9999-12-31"/.test(m), f + ' ' + m);
      assert(!/onclick="closeM\(\)/.test(APP), 'cancel buttons ask first');
    });
    await it('제품별 판매: 반품, 금액 환불, 취소를 반영하고, 남은 것이 없으면 표시하지 않음', async () => {
      const p7 = new PGlite(); await p7.exec(CORE_SQL + "; INSERT INTO catalog (name,price,taxable) VALUES ('가',29,0),('나',10,0),('다',20,0),('라',7,0),('마',10,1); SELECT add_customer('손님','','')"); const one = async (s, a) => Object.values((await p7.query(s, a)).rows[0])[0];
      const apiQuery = async (s, a = []) => { let n = 0; return { data: (await p7.query(s.replace(/\?/g, () => '$' + ++n), a)).rows.map(x => Object.fromEntries(Object.entries(x).map(([k, v]) => [k, v !== null && typeof v !== 'number' && !isNaN(v) && v !== '' ? Number(v) : v]))) }; };
      const src = APP.slice(APP.indexOf('async function soldItems('), APP.indexOf('async function loadDash()')), top = new Function('apiQuery', 'ACT_PO_A', src + ';return topProducts;')(apiQuery, ACT_PO_A);
      const mk = async (items, fee = 0, day = '2026-12-01') => (await one("SELECT create_po(1,$1,$1,$2::jsonb,'CASH','',NULL,NULL,13,$3::jsonb)", [day, JSON.stringify(items), JSON.stringify({ deliveryFee: fee })])).id;
      const back = (id, items, amt, day = '2026-12-02') => p7.query("SELECT refund_po($1,$2::jsonb,$3,'현금',$4)", [id, JSON.stringify(items), amt, day]), total = id => one('SELECT total::float8 FROM purchase_orders WHERE id=$1', [id]);
      const see = async (f = '2026-12-01', t = '2026-12-31') => (await top(f, t)).map(x => x.name + ':' + Math.round(x.q * 1000) / 1000 + ':' + x.a.toFixed(2)).join(' ');
      await mk([{ catId: 1, qty: 1 }]);
      const b = await mk([{ catId: 2, qty: 2 }]); await p7.query('SELECT set_delivered($1,true)', [b]); await back(b, [{ itemId: await one('SELECT id FROM po_items WHERE po_id=$1', [b]), qty: 2 }], 0);
      assertEqual(await see(), '가:1:29.00', 'returned product is gone'); // 화면에서 본 오류: 0개, $0.00
      const c = await mk([{ catId: 3, qty: 1 }], 6); await back(c, [], 5); assert(/다:1:15\.\d\d/.test(await see()), 'part of the money'); await back(c, [], await total(c) - 5); assertEqual(await see(), '가:1:29.00', 'all the money, with the delivery fee');
      const d = await mk([{ catId: 4, qty: 3 }]); await p7.query('SELECT cancel_po($1,true)', [d]); assertEqual(await see(), '가:1:29.00', 'cancelled');
      const e = await mk([{ catId: 5, qty: 2 }, { catId: 4, qty: 1 }]); await p7.query('SELECT set_delivered($1,true)', [e]); await back(e, [{ itemId: await one('SELECT min(id) FROM po_items WHERE po_id=$1', [e]), qty: 2 }], 0); await back(e, [], 3.5);
      assertEqual(await see(), '가:1:29.00 라:1:3.50', 'return, then money for the rest');
      const f = await mk([{ catId: 2, qty: 1 }], 0, '2026-12-20'); await back(f, [], 10, '2027-01-05'); assert(/나:1:10\.00/.test(await see()), 'December keeps the sale'); assertEqual(await see('2027-01-01', '2027-01-31'), '', 'January shows no negative product');
      const sum = (await top('2026-12-01', '2027-01-31')).reduce((t, x) => t + x.a, 0), rev = await one("SELECT sum(total-tax_hst)::float8 FROM purchase_orders WHERE payment_status<>'Cancelled'"); assertEqual(sum.toFixed(2), rev.toFixed(2), 'same as the sales total'); await p7.close();
    });
    await it('변경 기록은 최근 15일만 보관', async () => {
      const p8 = new PGlite(); await p8.exec(CORE_SQL); const n = async () => (await p8.query('SELECT count(*)::int AS n FROM audit_log')).rows[0].n;
      const old = () => p8.exec("INSERT INTO audit_log (at,actor,action,table_name,row_id) VALUES (now()-interval '16 days','x','UPDATE','customers',1),(now()-interval '14 days','x','UPDATE','customers',2)");
      await p8.exec('TRUNCATE audit_log'); await old(); await p8.exec("INSERT INTO catalog (name,price) VALUES ('가',1)"); assertEqual(await n(), 2, 'on the next change: 14 days + new');
      await old(); await p8.exec('SELECT keep_alive()'); assertEqual(await n(), 3, 'daily'); await old(); await p8.exec(CORE_SQL); assertEqual(await n(), 4, 'setup'); assertEqual((await p8.query('SELECT count(*)::int AS n FROM catalog')).rows[0].n, 1, 'data stays'); await p8.close();
    });
    await it('배포: 연결이 끊기면 조회만 다시 시도', async () => {
      const { request } = require('../scripts/release.js'), real = global.fetch; let n = 0;
      try {
        global.fetch = async () => { if (++n < 3) throw new TypeError('fetch failed'); return 'ok'; }; assertEqual(await request('x', { method: 'GET' }, async () => {}), 'ok', 'GET retried');
        n = -9; await assertRejects(request('x', { method: 'POST' }, async () => {}), /연결하지 못했습니다/); assertEqual(n, -8, 'POST once');
      } finally { global.fetch = real; }
    });
    await it('거래처 검색: 전화번호는 숫자만으로도 찾고, [더 보기]로 나머지까지 (컴퓨터, 휴대폰)', async () => {
      const p9 = new PGlite(); await p9.exec(CORE_SQL + "; INSERT INTO customers (cust_id,name,phone,active) SELECT 'C-'||i,'김'||lpad(i::text,2,'0'),'(416) 555-'||lpad(i::text,4,'0'),1 FROM generate_series(1,30) i"); const J2 = async (s, a) => Object.values((await p9.query(s, a)).rows[0])[0];
      const phone = async (q, n = 20) => (await J2('SELECT order_form($1,$2)', [q, n])).customers.length; assertEqual([await phone('김', 9), await phone('김', 29), await phone('김', 49)].join(), '9,29,30', 'more');
      const pq = eval(APP.match(/const phoneQ=([^\n]*);\n/)[1]), sql = APP.match(/"(SELECT c\.id,c\.name,c\.phone,c\.address,c\.note FROM customers c[^"]*)"/)[1], pc = async (v, n = 50) => { let i = 0; return (await p9.query(sql.replace(/\?/g, () => '$' + ++i), ['%' + v + '%', '%' + v + '%', pq(v), n])).rows.length; };
      for (const [q, n] of [['4165550007', 1], ['416-555-0007', 1], ['5550007', 1], ['555-0007', 1], ['김07', 1], ['905', 0], ['김', 30], ['416', 30]]) assertEqual([await pc(q), await phone(q, 50)].join(), n + ',' + n, q);
      assertEqual(await pc('김', 9), 9, 'limit'); assert(APP.includes('const PHONE_D="' + sql.match(/OR (REPLACE.*?) LIKE \?\)/)[1] + '"'), 'same rule on every list'); await p9.close();
    });
    await it('주문 목록: 환불은 원래 주문 줄에, 원래 주문이 조회 기간에 없을 때만 따로', async () => {
      const cond = APP.match(/w\+=" AND (\(COALESCE\(po\.kind,'sale'\)<>'refund' OR NOT EXISTS[^"]*)"/)[1];
      const p4 = new PGlite(); await p4.exec(CORE_SQL + "; INSERT INTO purchase_orders (order_date,total) VALUES ('2026-12-20',30); INSERT INTO purchase_orders (kind,ref_po_id,order_date,total) VALUES ('refund',1,'2027-01-05',-30)");
      const rows = async (f, t) => (await p4.query(`SELECT po.kind AS k FROM purchase_orders po WHERE po.order_date>='${f}' AND po.order_date<='${t}' AND ` + cond.replace('?', `'${f}'`).replace('?', `'${t}'`) + ' ORDER BY id')).rows.map(x => x.k).join();
      assertEqual(await rows('2026-12-01', '2026-12-31'), 'sale', 'December'); assertEqual(await rows('2027-01-01', '2027-01-31'), 'refund', 'January'); assertEqual(await rows('2026-12-01', '2027-01-31'), 'sale', 'both'); await p4.close();
    });
    await it('금액 표시: −$38.98 (CAD를 반복하지 않음)', () => {
      const fC = eval(APP.match(/const fC=(n=>\{.*\});/)[1]);
      assertEqual(fC(-38.98), '−$38.98', 'minus'); assertEqual(fC(1234.5), '$1,234.50', 'comma'); assertEqual(fC(-0.001), '$0.00', 'no minus zero');
    });
    const html = read('src/index.html');
    await it('차트 라이브러리 내장 (CDN 없음)', () => {
      assert(!/<script[^>]+src="https?:/.test(html), 'no CDN');
      const m = html.match(/<script src="(\.\.\/node_modules\/chart\.js\/[^"]+)"/);
      assert(m && fs.existsSync(path.join(ROOT, 'src', m[1])), 'file'); assert(require('../package.json').dependencies['chart.js'], 'dep');
    });
    await it('시작할 때 연결 상태를 확인한 뒤 화면을 엶 (startApp)', () => {
      assert(/\nstartApp\(\);/.test(APP) && !/\nload\('dash'\);/.test(APP), 'startApp');
    });
  }

  // ----------------------------------------------------------
  section('v5.7 데이터 보완 (금액 저장 방식, 거래처 숨기기, 소수 수량, 인보이스, 사진 정리, 한국어 화면)');
  await freshDb();
  await it('금액 칸은 모두 소수 고정형(NUMERIC). 실수형은 좌표(위도, 경도)만 남음', async () => {
    const rows = await db.query("SELECT table_name AS t, column_name AS c FROM information_schema.columns WHERE table_schema='public' AND data_type IN ('double precision','real')");
    const bad = rows.filter(r => !/^(lat|lng|store_lat|store_lng)$/.test(r.c)).map(r => r.t + '.' + r.c);
    assert(bad.length === 0, 'double columns: ' + bad.join(', '));
  });
  await it('0.1 + 0.2를 더해도 정확히 0.3 (실수 오차 없음)', async () => {
    await db.run("INSERT INTO expenses (name,amount,date) VALUES ('a',0.1,'2026-01-01'),('b',0.2,'2026-01-01')");
    const r = await db.one("SELECT SUM(amount) AS s FROM expenses");
    assertEqual(r.s, 0.3, 'sum'); assertEqual(typeof r.s, 'number', 'number type');
  });
  await it('예전 DB(실수형)에 다시 실행하면 값을 유지한 채 NUMERIC으로 바뀜', async () => {
    // v5.6까지의 DB처럼 만듭니다: 금액 칸을 실수형으로 되돌리고, 새 칸(active, hst_number)을 삭제합니다.
    await pg.exec(`ALTER TABLE catalog ALTER COLUMN price TYPE DOUBLE PRECISION;
      ALTER TABLE purchase_orders ALTER COLUMN total TYPE DOUBLE PRECISION, ALTER COLUMN tax_hst TYPE DOUBLE PRECISION;
      ALTER TABLE po_items ALTER COLUMN qty TYPE INTEGER;
      ALTER TABLE customers DROP COLUMN active; ALTER TABLE company_info DROP COLUMN hst_number;`);
    await pg.exec("INSERT INTO catalog (name,price) VALUES ('불고기',18.99); INSERT INTO customers (cust_id,type,name) VALUES ('C-01','individual','김'); INSERT INTO purchase_orders (customer_id,order_date,total,tax_hst) VALUES (1,'2026-01-01',54.876,6.31)");
    await pg.exec(CORE_SQL); await pg.exec(CORE_SQL);
    assertEqual((await db.one('SELECT price FROM catalog')).price, 18.99, 'price');
    const po = await db.one('SELECT total,tax_hst FROM purchase_orders');
    assertEqual(po.total, 54.88, 'rounded to cents'); assertEqual(po.tax_hst, 6.31, 'hst');
    assertEqual((await db.one("SELECT data_type AS d FROM information_schema.columns WHERE table_name='purchase_orders' AND column_name='total'")).d, 'numeric', 'type');
    assertEqual((await db.one('SELECT active FROM customers')).active, 1, 'active default');
    assertEqual((await db.one("SELECT data_type AS d FROM information_schema.columns WHERE table_name='po_items' AND column_name='qty'")).d, 'numeric', 'qty type');
  });
  await freshDb();
  await db.run("INSERT INTO customers (cust_id,type,name) VALUES ('C-01','individual','김민수'),('C-02','individual','이영희')");
  await db.run("INSERT INTO catalog (name,price) VALUES ('반찬 (kg)',12.5)");
  await it('수량을 소수로 저장 (0.5kg, 1.25인분)', async () => {
    const id = (await svc.savePO(db, { customerId: 1, orderDate: '2026-12-20', hstRate: 13, paymentMethod: 'CASH', items: [{ catId: 1, name: '반찬 (kg)', qty: 0.5, price: 12.5 }, { catId: 1, name: '반찬 (kg)', qty: '1.255', price: 12.5 }] })).id;
    const items = await db.query('SELECT qty,total FROM po_items WHERE po_id=? ORDER BY id', [id]);
    assertEqual(items[0].qty, 0.5, 'half'); assertEqual(items[0].total, 6.25, 'line'); assertEqual(items[1].qty, 1.255, '3 decimals');
    const po = await db.one('SELECT subtotal,total FROM purchase_orders WHERE id=?', [id]);
    assertEqual(po.subtotal, 21.94, 'subtotal = sum of rounded lines'); // 6.25 + 15.69
  });
  await it('주문이 있는 거래처는 DB에서도 삭제할 수 없음 (주문이 주인을 잃지 않음)', async () => {
    await assertRejects(db.run('DELETE FROM customers WHERE id=1'), /foreign key|violates/i);
    assertEqual(await count('customers'), 2, 'kept');
  });
  await it('화면의 삭제 SQL은 주문이 없는 거래처만 지움', async () => {
    const del = APP.match(/"(DELETE FROM customers WHERE id=\? AND NOT EXISTS[^"]+)"/);
    assert(del, 'guarded delete in app.js');
    assertEqual((await db.run(del[1], [1, 1])).changes, 0, 'has orders');
    assertEqual((await db.run(del[1], [2, 2])).changes, 1, 'no orders');
  });
  await it('숨긴 거래처는 새 주문의 거래처 검색에 나오지 않음', async () => {
    await db.run('UPDATE customers SET active=0 WHERE id=1');
    const q = APP.match(/"(SELECT c\.id,c\.name,c\.phone,c\.address,c\.note FROM customers c WHERE c\.active=1 AND [^"]+)"/);
    assert(q, 'active filter in PO search');
    assertEqual((await db.query(q[1], ['%김%', '%김%', '#', 9])).length, 0, 'hidden');
  });
  await it('인보이스를 다시 출력해도 처음 발행일이 남음 + GST/HST 번호 표시', async () => {
    assert(APP.includes("SET invoice_date=? WHERE id=? AND COALESCE(invoice_date,'')=''"), 'keep first date');
    assert(/const issued=po\.invoice_date\|\|today\(\)/.test(APP), 'print stored date');
    assert(/GST\/HST No\. \$\{esc\(ci\.hst_number\)\}/.test(APP), 'hst number on invoice');
    assert((await db.query("SELECT hst_number FROM company_info")).length === 1, 'column');
    const up = "UPDATE purchase_orders SET invoice_date=? WHERE id=? AND COALESCE(invoice_date,'')=''";
    const pid = (await db.one('SELECT MIN(id) AS id FROM purchase_orders')).id;
    assertEqual((await db.run(up, ['2026-11-01', pid])).changes, 1, 'first issue (default is empty text)');
    assertEqual((await db.run(up, ['2026-12-20', pid])).changes, 0, 're-issue keeps date');
    assertEqual((await db.one('SELECT invoice_date FROM purchase_orders WHERE id=?', [pid])).invoice_date, '2026-11-01', 'stored');
  });
  await it('미수금보다 많이 입금하면 한 번 더 확인', () => {
    const fn = APP.slice(APP.indexOf('window.applyPayment='), APP.indexOf('window.applyPayment=') + 1200);
    assert(/amt-remain>0\.004&&!confirm\(/.test(fn), 'overpay confirm before addPayment');
  });
  await it('쓰지 않는 영수증 사진 찾기: 연결된 사진, 대기 중 사진, 최근 30일 사진은 남김', async () => {
    const sb = SETUP.split('-- ===== SUPABASE ONLY BELOW =====')[1];
    const fn = sb.slice(sb.indexOf('CREATE OR REPLACE FUNCTION orphan_receipts'), sb.indexOf('REVOKE ALL ON FUNCTION orphan_receipts'));
    assert(fn.length > 100, 'function present');
    await pg.exec('DROP SCHEMA IF EXISTS storage CASCADE; CREATE SCHEMA storage; CREATE TABLE storage.objects (bucket_id text, name text, metadata jsonb, created_at timestamptz)');
    await pg.exec(fn);
    await pg.exec(`INSERT INTO storage.objects VALUES
      ('receipts','2026/01/linked.jpg','{"size":100}',now()-interval '90 days'),
      ('receipts','2026/01/orphan.jpg','{"size":200}',now()-interval '90 days'),
      ('receipts','2026/12/new.jpg','{"size":300}',now()),
      ('receipts','2026/01/draft.jpg','{}',now()-interval '90 days'),
      ('receipts','2026/01/justdeleted.jpg','{}',now()-interval '90 days'),
      ('other','2026/01/x.jpg','{}',now()-interval '90 days')`);
    await db.run("INSERT INTO expenses (name,amount,date,receipt_path) VALUES ('a',1,'2026-01-01','2026/01/linked.jpg'),('b',1,'2026-01-01','2026/01/justdeleted.jpg')");
    await db.run("DELETE FROM expenses WHERE name='b'");
    await db.run("INSERT INTO expense_drafts (file_rel,status) VALUES ('2026/01/draft.jpg','pending')");
    const rows = (await pg.query('SELECT name,bytes FROM orphan_receipts(30)')).rows;
    assertEqual(rows.map(r => r.name).join(','), '2026/01/orphan.jpg', 'only the real orphan');
    await pg.exec('DROP SCHEMA storage CASCADE');
    assert(/GRANT EXECUTE ON FUNCTION orphan_receipts\(INTEGER\) TO authenticated/.test(sb) && /REVOKE ALL ON FUNCTION orphan_receipts\(INTEGER\) FROM PUBLIC, anon/.test(sb), 'grants');
    const main = read('electron/main.js');
    assert(/backupNow\('login'\)\.then\(autoCleanupReceipts\)/.test(main), 'auto cleanup after login backup');
  });
  await it('화면 문구가 한국어 (영어 버튼과 제목이 남아 있지 않음)', () => {
    const left = ['>Save<', '>Cancel<', '>Edit<', '>Delete<', '>Del<', '>Search<', '>Close<', '>Add<', 'No customers', 'No products', 'No expenses', 'No POs', '+ Add ', 'Total Revenue', 'Net Profit<', "confirm('Delete"]
      .filter(w => APP.includes(w));
    assert(left.length === 0, 'English left: ' + left.join(' | '));
    assert(/<title>|nav\('po',this\)">📋 주문/.test(read('src/index.html')), 'menu');
  });

  // ----------------------------------------------------------
  section('v5.8 지출 항목(T2125), 결제 조건, 되돌리기와 완전 삭제');
  await freshDb();
  {
    const grab = src => src.slice(src.indexOf('// ===== EXP_CATS START =====') + 30, src.indexOf('// ===== EXP_CATS END ====='));
    await it('지출 항목 목록: 컴퓨터 앱과 휴대폰 앱이 같고, 줄 번호가 겹치지 않음', () => {
      const a = eval(grab(APP).replace(/^\s*const EXP_CATS\s*=\s*/, '').replace(/;\s*$/, ''));
      const b = eval(grab(read('docs/core.js')).replace(/^\s*export const EXP_CATS\s*=\s*/, '').replace(/;\s*$/, ''));
      assertEqual(JSON.stringify(a), JSON.stringify(b), 'same list');
      assert(a.length >= 20, 'count'); assertEqual(new Set(a.map(x => x[0])).size, a.length, 'unique codes');
      for (const c of ['8320', '8521', '8810', '8811', '9270', '9281', '9220']) assert(a.some(x => x[0] === c), 'has ' + c);
      assert(a.every(x => /^\d{4}$/.test(x[0]) && x[1] && x[2]), 'shape');
    });
    await it('지출 저장 시 항목을 저장하고, 영수증 저장은 같은 이름의 마지막 항목을 자동으로 씀', async () => {
      const e1 = (await svc.saveExpense(db, { name: 'H Mart', amount: 10, date: '2026-12-01', hst: 0, category: '8320' })).id;
      assertEqual((await db.one('SELECT category FROM expenses WHERE id=?', [e1])).category, '8320', 'saved');
      const d = (await db.one("INSERT INTO expense_drafts (file_rel,file_hash) VALUES ('2026/12/q.jpg','qh') RETURNING id")).id;
      // 휴대폰 앱처럼 항목 없이 저장 (예전 8개 인수 호출도 됨)
      const r = await db.one('SELECT save_receipt_draft(?,?,?,?,?,?,?,CAST(? AS JSONB)) AS e', [d, 'h mart', '2026-12-02', 5, 13, 0.65, '', '[]']);
      assertEqual((await db.one('SELECT category FROM expenses WHERE id=?', [r.e])).category, '8320', 'remembered by name');
      const d2 = (await db.one("INSERT INTO expense_drafts (file_rel,file_hash) VALUES ('2026/12/r.jpg','rh') RETURNING id")).id;
      const r2 = await db.one('SELECT save_receipt_draft(?,?,?,?,?,?,?,CAST(? AS JSONB),?) AS e', [d2, 'H Mart', '2026-12-03', 5, 13, 0.65, '', '[]', '8450']);
      assertEqual((await db.one('SELECT category FROM expenses WHERE id=?', [r2.e])).category, '8450', 'explicit wins');
    });
    await it('세금 보고서는 지출명이 아니라 항목으로 묶음 + 엑셀에 지출 목록 시트', () => {
      assert(/SELECT COALESCE\(category,''\) as cat,[^"]*GROUP BY COALESCE\(category,''\)/.test(APP), 'group by category');
      assert(/expList:expList\.map/.test(APP) && /'Expense List'/.test(read('electron/main.js')), 'expense list sheet');
    });
    await it('인보이스에 결제 조건 표시', async () => {
      assert((await db.query('SELECT payment_terms FROM company_info')).length === 1, 'column');
      assert(/Terms: \$\{esc\(ci\.payment_terms\)\}/.test(APP), 'on invoice');
    });
  }
  await freshDb();
  await db.run("INSERT INTO customers (cust_id,type,name) VALUES ('C-01','individual','김민수'),('C-02','individual','이영희')");
  await db.run("INSERT INTO catalog (name,price) VALUES ('불고기',18.99)");
  const delAudit = async (t, id) => (await db.one("SELECT id FROM audit_log WHERE action='DELETE' AND table_name=? AND row_id=? ORDER BY id DESC LIMIT 1", [t, id])).id;
  await it('주문을 되돌리면 품목과 입금 기록까지 돌아옴 (주문 품목도 변경 기록에 남음)', async () => {
    const po = (await svc.savePO(db, { customerId: 1, orderDate: '2026-12-20', hstRate: 13, paymentMethod: 'CASH', items: [{ catId: 1, name: '불고기', qty: 2, price: 18.99 }] })).id;
    await svc.addPayment(db, po, 10, '2026-12-20', '');
    await svc.deletePO(db, po);
    assert(await count('audit_log', "table_name='po_items' AND action='DELETE'") === 1, 'po_items audited');
    const r = (await db.one('SELECT restore_deleted(?) AS r', [await delAudit('purchase_orders', po)])).r;
    assertEqual(r.children, 2, 'children');
    const p = await db.one('SELECT total,paid_amount,payment_status FROM purchase_orders WHERE id=?', [po]);
    assertEqual(p.total, 42.92, 'total'); assertEqual(p.paid_amount, 10, 'paid'); assertEqual(p.payment_status, 'Partial', 'status');
    assertEqual(await count('po_items', 'po_id=?', [po]), 1, 'items back'); assertEqual(await count('payment_log', 'po_id=?', [po]), 1, 'payment back');
    await assertRejects(db.one('SELECT restore_deleted(?) AS r', [await delAudit('purchase_orders', po)]), /이미 복원한/);
  });
  await it('지출을 되돌리면 품목과 영수증 경로까지 돌아옴', async () => {
    const e = (await svc.saveExpense(db, { name: 'Costco', amount: 30, date: '2026-12-20', hst: 3.9, receiptPath: '2026/12/c.jpg', category: '8320', items: [{ description: '쌀', amount: 20 }, { description: '봉투', amount: 10 }] })).id;
    await db.run('DELETE FROM expenses WHERE id=?', [e]);
    await db.one('SELECT restore_deleted(?) AS r', [await delAudit('expenses', e)]);
    const x = await db.one('SELECT receipt_path,category,tax_hst FROM expenses WHERE id=?', [e]);
    assertEqual(x.receipt_path, '2026/12/c.jpg', 'photo'); assertEqual(x.category, '8320', 'category'); assertEqual(await count('expense_items', 'expense_id=?', [e]), 2, 'items');
  });
  await it('품목 줄만 따로 복원할 수 없고, 거래처가 없으면 주문을 복원할 수 없음', async () => {
    await assertRejects(db.one('SELECT restore_deleted(?) AS r', [await delAudit('po_items', (await db.one("SELECT row_id FROM audit_log WHERE table_name='po_items' AND action='DELETE'")).row_id)]), /따로 복원할 수 없습니다/);
    const po = (await svc.savePO(db, { customerId: 2, orderDate: '2026-12-20', hstRate: 0, paymentMethod: 'CASH', items: [{ catId: 1, name: '불고기', qty: 1, price: 18.99 }] })).id;
    await svc.deletePO(db, po); await db.run('DELETE FROM customers WHERE id=2');
    await assertRejects(db.one('SELECT restore_deleted(?) AS r', [await delAudit('purchase_orders', po)]), /거래처를/);
    await db.one('SELECT restore_deleted(?) AS r', [await delAudit('customers', 2)]);
    await db.one('SELECT restore_deleted(?) AS r', [await delAudit('purchase_orders', po)]);
    assertEqual(await count('purchase_orders', 'id=?', [po]), 1, 'after customer restored');
    assertEqual((await db.one('SELECT active FROM customers WHERE id=2')).active, 1, 'customer back');
  });
  await it('완전 삭제: 기록 내용과 사진 경로를 지우고, 다시는 복원할 수 없음', async () => {
    const e = (await svc.saveExpense(db, { name: '비밀', amount: 5, date: '2026-12-20', hst: 0, receiptPath: '2026/12/s1.jpg|2026/12/s2.jpg', items: [{ description: '메모', amount: 5 }] })).id;
    await db.run("UPDATE expenses SET receipt_path='2026/12/s2.jpg' WHERE id=?", [e]);
    await assertRejects(db.one('SELECT purge_deleted(?) AS r', [(await db.one("SELECT id FROM audit_log WHERE table_name='expenses' AND row_id=? AND action='INSERT'", [e])).id]), /삭제 기록에서만/);
    await db.run('DELETE FROM expenses WHERE id=?', [e]);
    const a = await delAudit('expenses', e);
    const kidIds = (await db.query("SELECT id FROM audit_log WHERE table_name='expense_items' AND (COALESCE(old_data,new_data)->>'expense_id')::BIGINT=?", [e])).map(x => x.id);
    assert(kidIds.length >= 2, 'item history exists');
    const r = (await db.one('SELECT purge_deleted(?) AS r', [a])).r;
    assertEqual(r.photos.split('|').sort().join('|'), '2026/12/s1.jpg|2026/12/s2.jpg', 'photo paths (also earlier ones)');
    assertEqual(await count('audit_log', "table_name='expenses' AND row_id=? AND (old_data IS NOT NULL OR new_data IS NOT NULL)", [e]), 0, 'expense history cleared');
    assertEqual(await count('audit_log', `id IN (${kidIds.join(',')}) AND (old_data IS NOT NULL OR new_data IS NOT NULL)`), 0, 'item history cleared');
    assertEqual(await count('audit_log', "action='PURGE' AND table_name='expenses' AND row_id=?", [e]), 1, 'purge noted');
    await assertRejects(db.one('SELECT restore_deleted(?) AS r', [a]), /완전히 삭제한/);
  });
  await it('복원한 항목은 완전 삭제할 수 없음 (먼저 지워야 함)', async () => {
    await assertRejects(db.one('SELECT purge_deleted(?) AS r', [await delAudit('customers', 2)]), /지금 있는 항목/);
  });
  await it('권한과 화면: 되돌리기·완전 삭제 버튼, restore_row는 직접 부를 수 없음', () => {
    const sb = SETUP.split('-- ===== SUPABASE ONLY BELOW =====')[1];
    assert(/GRANT EXECUTE ON FUNCTION restore_deleted\(BIGINT\), purge_deleted\(BIGINT\) TO authenticated/.test(sb), 'grant');
    assert(/REVOKE ALL ON FUNCTION restore_row\(TEXT, JSONB\) FROM PUBLIC, anon, authenticated/.test(sb), 'restore_row private');
    assert(APP.includes('onclick="auditRestore(${x.id})"') && APP.includes('onclick="auditPurge(${x.id})"'), 'buttons');
    const pre = read('electron/preload.js'); assert(/auditRestore:/.test(pre) && /auditPurge:/.test(pre), 'preload');
    assert(/a\.table_name = 'payment_log' THEN PERFORM recalc_payment/.test(SETUP), 'payment restore recalculates');
  });

  // ----------------------------------------------------------
  section('비슷한 가게 이름 알아보기 (지출명 · 항목 자동 채우기)');
  await freshDb();
  {
    const core = await import(require('url').pathToFileURL(path.join(ROOT, 'docs/core.js')).href);
    const blk = src => src.slice(src.indexOf('// ===== NAME MATCH START ====='), src.indexOf('// ===== NAME MATCH END ====='));
    await it('컴퓨터 앱과 휴대폰 앱의 가게 이름 비교 코드가 같음', () => {
      assert(blk(APP).length > 500, 'block'); assertEqual(blk(APP), blk(read('docs/core.js')), 'identical');
    });
    const samples = ['H MART #123', 'H Mart', 'h-mart', 'HMART 1234 Yonge St', 'Galleria Supermarket Inc.', 'GALLERIA', 'The Home Depot #7051', 'COSTCO WHOLESALE #535',
      'Costco Gas', '한아름마트', '한아름 마트 (토론토점)', 'T&T Supermarket', 'Dollarama L.P.', '', null, '123', 'Co-op Store', 'the마트'];
    await it('이름 바꾸기 규칙: 앱(JS)과 DB(SQL)가 같은 결과', async () => {
      for (const x of samples) {
        const sql = (await db.one('SELECT norm_name(?) AS n', [x])).n;
        assertEqual(sql, core.normName(x), JSON.stringify(x));
      }
      assertEqual(core.normName('H MART #123'), 'hmart', 'branch number'); assertEqual(core.normName('Galleria Supermarket Inc.'), 'galleriasupermarket', 'suffix');
    });
    await it('같은 가게 판단: 앱(JS)과 DB(SQL)가 같은 결과', async () => {
      const pairs = [['hmart', 'hmart'], ['galleria', 'galleriasupermarket'], ['hm', 'hmart'], ['cost', 'costco'], ['costco', 'costcowholesale'], ['tt', 'ttsupermarket'], ['', ''], ['abc', 'abd']];
      for (const [a, b] of pairs) assertEqual((await db.one('SELECT same_shop(?,?) AS r', [a, b])).r, core.sameShop(a, b), a + '/' + b);
      assert(!core.sameShop('hm', 'hmart'), 'too short'); assert(core.sameShop('galleria', 'galleriasupermarket'), 'prefix');
    });
    await it('기존 지출로 이름과 항목 추천: 가게가 비슷하면 지점 번호가 달라도 같은 가게', () => {
      const sug = core.makeSuggester([
        { name: '포장재', note: '가맹점: Dollarama', category: '8450' },
        { name: '식자재', note: '가맹점: H Mart', category: '8320' },
        { name: '식자재', note: '가맹점: Galleria Supermarket', category: '' },
        { name: 'Costco', note: '', category: '8320' }]);
      assertEqual(JSON.stringify(sug({ merchant: 'H MART #123' })), JSON.stringify({ name: '식자재', category: '8320' }), 'branch');
      assertEqual(sug({ merchant: 'GALLERIA' }).name, '식자재', 'shop name even without category');
      assertEqual(sug({ merchant: 'GALLERIA', name: '식자재' }).category, '8320', 'falls back to similar name');
      assertEqual(sug({ merchant: 'COSTCO WHOLESALE #535', name: 'COSTCO WHOLESALE #535' }).category, '8320', 'by name');
      assertEqual(JSON.stringify(sug({ merchant: 'Walmart', name: 'Walmart' })), JSON.stringify({ name: '', category: '' }), 'unknown shop');
    });
    await it('영수증 저장 때 항목을 비워 두면 DB가 비슷한 가게의 항목을 넣음', async () => {
      await db.run("INSERT INTO expenses (name,amount,date,note,category) VALUES ('식자재',10,'2026-12-01','가맹점: H Mart','8320'),('포장재',5,'2026-12-02','가맹점: Dollarama','8450')");
      const d = (await db.one("INSERT INTO expense_drafts (file_rel,file_hash,merchant) VALUES ('2026/12/z.jpg','zh','H MART #123') RETURNING id")).id;
      const r = await db.one('SELECT save_receipt_draft(?,?,?,?,?,?,?,CAST(? AS JSONB),?) AS e', [d, 'H MART #123', '2026-12-05', 5, 13, 0.65, '', '[]', '']);
      assertEqual((await db.one('SELECT category FROM expenses WHERE id=?', [r.e])).category, '8320', 'similar shop');
      assertEqual((await db.one("SELECT suggest_category('DOLLARAMA #12', '') AS c")).c, '', 'name only, no shop match without note');
      assertEqual((await db.one("SELECT suggest_category('', 'DOLLARAMA L.P. #12') AS c")).c, '8450', 'by merchant');
    });
    await it('권한: 추천 함수는 로그인한 사용자와 앱 계정만', () => {
      const sb = SETUP.split('-- ===== SUPABASE ONLY BELOW =====')[1];
      assert(/GRANT EXECUTE ON FUNCTION norm_name\(TEXT\), same_shop\(TEXT, TEXT\), suggest_category\(TEXT, TEXT\) TO authenticated/.test(sb), 'grant');
    });
  }

  // ----------------------------------------------------------
  section('배달 · 입금 (휴대폰 앱 탭, 한 번에 입금, 미수금)');
  await freshDb();
  {
    const core = await import(require('url').pathToFileURL(path.join(ROOT, 'docs/core.js')).href);
    const J = async (sql, p) => { const r = (await db.one(sql, p)).r; return typeof r === 'string' ? JSON.parse(r) : r; };
    await db.run("UPDATE company_info SET tax_hst=13 WHERE id=1");
    await db.run("INSERT INTO catalog (name,price,taxable) VALUES ('불고기',18.99,1),('김치 (kg)',12.5,1),('만두',7.333,1)");
    const biz = await J("SELECT add_customer('식당 A','(416) 555-1234','1 Main St') AS r");
    const ind = await J("SELECT add_customer('김민수','647-000-1111','22 King St','땅콩 알레르기') AS r");
    await it('새 주문 금액: DB(create_po), 컴퓨터 앱(calcTotals), 휴대폰 미리보기(orderPreview)가 같음', async () => {
      const catalog = (await db.query('SELECT id,price FROM catalog ORDER BY id')).map(c => ({ id: c.id, price: c.price }));
      const cases = [
        [biz, [{ catId: 1, qty: 2 }, { catId: 2, qty: 0.5 }]],
        [biz, [{ catId: 3, qty: 3 }, { catId: 1, qty: 1.255 }]],
        [ind, [{ catId: 3, qty: 7 }]],
        [ind, [{ catId: 2, qty: 0.333 }, { catId: 1, qty: 0 }]]];
      for (const [c, lines] of cases) {
        const r = await J('SELECT create_po(?,?,?,CAST(? AS JSONB)) AS r', [c.id, '2026-12-25', '2026-12-26', JSON.stringify(lines)]);
        const items = lines.filter(l => l.qty > 0).map(l => ({ qty: l.qty, price: catalog.find(x => x.id === l.catId).price }));
        const js = svc.calcTotals(items, 0, '$', 13);
        const pv = core.orderPreview(lines, catalog, 13);
        assertEqual(r.total, js.total, 'db vs desktop ' + JSON.stringify(lines)); assertEqual(pv.total, js.total, 'preview vs desktop');
        assertEqual(r.subtotal, js.subtotal, 'subtotal'); assertEqual(r.hst, js.hst, 'hst');
        const po = await db.one('SELECT total,discount,discount_type,tax_hst_rate,payment_status FROM purchase_orders WHERE id=?', [r.id]);
        assertEqual(po.total, r.total, 'stored'); assertEqual(po.payment_status, 'Unpaid', 'status');
      }
      await assertRejects(db.one('SELECT create_po(?,?,?,CAST(? AS JSONB)) AS r', [ind.id, '2026-12-25', '', '[]']), /품목을 1개 이상/);
      await assertRejects(db.one('SELECT create_po(?,?,?,CAST(? AS JSONB)) AS r', [999, '2026-12-25', '', '[{"catId":1,"qty":1}]']), /거래처를 선택/);
    });
    await freshDb();
    await db.run("INSERT INTO catalog (name,price,taxable) VALUES ('불고기',10,1)");
    const c1 = await J("SELECT add_customer('김민수','647-000-1111','22 King St','김민수 노트') AS r");
    const c2 = await J("SELECT add_customer('이영희','416-222-3333','5 Queen St','이영희 노트') AS r");
    const mk = async (cid, od, dd, qty) => (await J('SELECT create_po(?,?,?,CAST(? AS JSONB),?,?,?,?,?) AS r', [cid, od, dd, JSON.stringify([{ catId: 1, qty }]), 'CASH', '', 0, '$', 0])).id;
    const a1 = await mk(c1.id, '2026-12-01', '2026-12-02', 1);   // $10
    const a2 = await mk(c1.id, '2026-12-10', '2026-12-25', 2);   // $20
    const a3 = await mk(c1.id, '2026-12-20', '', 3);             // $30
    const b1 = await mk(c2.id, '2026-12-25', '2026-12-25', 1);   // $10
    await it('입금 한 건: 상태 계산, 취소용 log_id, 잘못된 값 거부', async () => {
      const r = await J('SELECT add_payment(?,?,?,?) AS r', [a2, 5, '2026-12-25', '현금']);
      assertEqual(r.status, 'Partial', 'partial'); assertEqual(r.remaining, 15, 'remaining'); assert(r.log_id > 0, 'log id');
      const d = await J('SELECT delete_payment(?,?) AS r', [a2, r.log_id]);
      assertEqual(d.status, 'Unpaid', 'undo'); assertEqual(d.deleted, 1, 'deleted');
      await assertRejects(db.one('SELECT add_payment(?,?,?,?) AS r', [a2, 0, '2026-12-25', '']), /입금액/);
      await assertRejects(db.one('SELECT add_payment(?,?,?,?) AS r', [a2, 1, '', '']), /날짜/);
      await assertRejects(db.one('SELECT add_payment(?,?,?,?) AS r', [9999, 1, '2026-12-25', '']), /주문을 찾지/);
    });
    await it('컴퓨터 앱의 입금도 같은 DB 함수를 씀 (svc.addPayment → add_payment)', async () => {
      const r = await svc.addPayment(db, b1, 10, '2026-12-25', '이체');
      assertEqual(r.status, 'Paid', 'paid'); assert(r.logId > 0, 'logId for undo');
      const d = await svc.deletePayment(db, b1, r.logId); assertEqual(d.status, 'Unpaid', 'undo');
    });
    await it('여러 주문 한 번에 입금: 오래된 주문부터 채우고, 남는 돈은 가장 최근 주문에', async () => {
      const r = await svc.payOrders(db, [a3, a1, a2], 25, '2026-12-25', '이체');
      assertEqual(r.payments.map(p => p.po_id + ':' + p.amount).join(','), `${a1}:10,${a2}:15`, 'oldest first');
      assertEqual((await db.one('SELECT payment_status FROM purchase_orders WHERE id=?', [a2])).payment_status, 'Partial', 'a2 partial');
      const r2 = await svc.payOrders(db, [a2, a3], 40, '2026-12-25', '현금');
      assertEqual(r2.extra, 5, 'extra'); assertEqual(r2.payments.map(p => p.po_id + ':' + p.amount).join(','), `${a2}:5,${a3}:30,${a3}:5`, 'extra on newest');
      assertEqual((await db.one('SELECT paid_amount FROM purchase_orders WHERE id=?', [a3])).paid_amount, 35, 'overpaid newest');
      await db.run("UPDATE purchase_orders SET payment_status='Cancelled' WHERE id=?", [a1]);
      await assertRejects(svc.payOrders(db, [a1], 5, '2026-12-25', ''), /찾지 못했습니다/);
      await db.run("UPDATE purchase_orders SET payment_status='Paid' WHERE id=?", [a1]);
    });
    await it('배달 목록: 미배달 주문 전부를 예정일 순서로, 오늘 마친 배달, 미수금, 검색(이름, 전화 숫자, 주문 번호)', async () => {
      const ids = async (f, s) => (await J('SELECT delivery_orders(?,?,?,?) AS r', [f, s, '2026-12-25', 50])).map(o => o.id).sort((x, y) => x - y).join(',');
      const now = (await db.one("SELECT to_char(now() AT TIME ZONE 'America/Toronto','YYYY-MM-DD') AS d")).d;
      const todo = async day => (await J('SELECT delivery_orders(?,?,?,?) AS r', ['todo', '', day, 50])).map(o => o.id).join(',');
      assertEqual(await todo(now), [a1, a2, b1, a3].join(','), 'by delivery date, no date last');
      await J('SELECT set_delivered(?,?) AS r', [a2, true]);
      assert((await todo(now)).split(',').includes(String(a2)), 'delivered today is still listed today');
      assert(!(await todo('2020-01-01')).split(',').includes(String(a2)), 'gone on other days');
      await J('SELECT set_delivered(?,?) AS r', [a2, false]); assertEqual((await db.one('SELECT delivered_at FROM purchase_orders WHERE id=?', [a2])).delivered_at, null, 'undo clears the time');
      await J('SELECT set_delivered(?,?) AS r', [a2, true]);
      assertEqual(await ids('unpaid', ''), String(b1), 'unpaid');
      assertEqual(await ids('all', '이영희'), String(b1), 'name');
      assertEqual(await ids('all', '4162223333'), String(b1), 'phone digits');
      assertEqual(await ids('all', '(416) 222'), String(b1), 'phone formatted');
      assertEqual(await ids('all', '#' + a3), String(a3), 'order number');
      await db.run('UPDATE customers SET address=?,lat=43,lng=-79 WHERE id=?', ['#' + a3 + '-5 King St', c2.id]);
      assertEqual(await ids('all', '#' + a3), String(a3), 'unit number in an address is not an order number');
      await svc.updateCustomer(db, { id: c2.id, name: '이영희', phone: '416-222-3333', address: '5 Queen St', note: '이영희 노트' });
      assertEqual((await db.one('SELECT lat FROM customers WHERE id=?', [c2.id])).lat, 0, 'old map position cleared when the address changes');
      assert((await ids('all', String(a3))).split(',').includes(String(a3)), 'short number also finds the order number');
      const o = (await J('SELECT delivery_orders(?,?,?,?) AS r', ['all', '#' + a3, '2026-12-25', 5]))[0];
      assertEqual(o.items[0].name, '불고기', 'items'); assertEqual(o.payments.length, 2, 'payments'); assertEqual(o.address, '22 King St', 'address'); assertEqual(o.phone, '647-000-1111', 'phone'); assertEqual(o.cust_note, '김민수 노트', 'customer note on the delivery card');
      const sum = await J("SELECT delivery_summary('2026-12-25') AS r");
      assertEqual([sum.left, sum.late, sum.due, sum.received].map(Number).join(','), '3,1,10,65', 'numbers');
      await db.run("UPDATE purchase_orders SET payment_status='Cancelled' WHERE id=?", [b1]);
      assertEqual(await ids('all', '이영희'), '', 'cancelled hidden');
      await db.run("UPDATE purchase_orders SET payment_status='Unpaid' WHERE id=?", [b1]);
    });
    await it('미수금: 거래처별 합계와 주문 (오래된 주문부터)', async () => {
      const g = await J("SELECT unpaid_by_customer('') AS r");
      assertEqual(g.length, 1, 'only customers who owe'); assertEqual(g[0].name, '이영희', 'who'); assertEqual(g[0].owed, 10, 'owed');
      await db.run("INSERT INTO payment_log (po_id,amount,date) VALUES (?,3,'2026-12-25')", [b1]); await db.one('SELECT recalc_payment(?) AS r', [b1]);
      assertEqual((await J("SELECT unpaid_by_customer('416') AS r"))[0].owed, 7, 'partial + search by phone');
      assertEqual((await J("SELECT unpaid_by_customer('없는이름') AS r")).length, 0, 'search');
    });
    await it('휴대폰에서 주문 수정(update_po): 금액, 입금 상태, 재고, 할인 유지, 동시 수정 거부', async () => {
      const cat = (await db.one("INSERT INTO catalog (name,price,taxable) VALUES ('만두',7.333,1) RETURNING id")).id;
      const id = (await J('SELECT create_po(?,?,?,CAST(? AS JSONB),?,?,?,?,?) AS r', [c1.id, '2026-12-26', '2026-12-27', JSON.stringify([{ catId: 1, qty: 2 }, { catId: cat, qty: 1 }]), 'CASH', '', 10, '%', 13])).id;
      const ver = async () => (await db.one('SELECT row_version AS v FROM purchase_orders WHERE id=?', [id])).v;
      const upd = async (items, v) => J('SELECT update_po(?,?,?,?,?,CAST(? AS JSONB),?,?) AS r', [id, v, c2.id, '2026-12-26', '2026-12-30', JSON.stringify(items), 'Cheque', '문 앞']);
      await J('SELECT add_payment(?,?,?,?) AS r', [id, 5, '2026-12-26', '현금']);
      const items = [{ catId: 1, name: '불고기', qty: 1.5, price: 9.5 }, { catId: cat, qty: 3 }];
      const r = await upd(items, await ver());
      const js = svc.calcTotals([{ qty: 1.5, price: 9.5 }, { qty: 3, price: 7.333 }], 10, '%', 13), core = await import(require('url').pathToFileURL(path.join(ROOT, 'docs/core.js')).href);
      assertEqual(r.total, js.total, 'same as desktop'); assertEqual(core.orderPreview(items, [{ id: cat, price: 7.333 }, { id: 1, price: 10 }], 13, { discount: 10, type: '%' }).total, js.total, 'phone preview');
      const po = await db.one('SELECT customer_id,delivery_date,payment_method,note,total,discount,payment_status,paid_amount FROM purchase_orders WHERE id=?', [id]);
      assertEqual([po.customer_id, po.delivery_date, po.payment_method, po.note, po.total, po.discount, po.payment_status, po.paid_amount].join('|'), [c2.id, '2026-12-30', 'Cheque', '문 앞', js.total, 10, 'Partial', 5].join('|'), 'saved');
      const old = await ver() - 1; assert((await upd(items, old)).conflict, 'stale version'); assertEqual((await db.one('SELECT COUNT(*) AS n FROM po_items WHERE po_id=?', [id])).n, 2, 'nothing changed');
      await svc.addStock(db, cat, 'make', 10); await J('SELECT set_delivered(?,?) AS r', [id, true]);
      const have = async () => Number((await db.one('SELECT SUM(qty) AS q FROM stock_moves WHERE catalog_id=?', [cat])).q);
      assertEqual(await have(), 7, 'delivered 3'); await upd([{ catId: cat, qty: 4 }], await ver()); assertEqual(await have(), 6, 'edited to 4');
      await db.run('DELETE FROM catalog WHERE id=?', [cat]);
      await upd([{ catId: null, name: '만두', qty: 2, price: 7 }], await ver()); assertEqual((await db.one('SELECT product_name FROM po_items WHERE po_id=?', [id])).product_name, '만두', 'item of a deleted product is kept');
      await assertRejects(upd([], await ver()), /품목을 1개 이상/);
      await svc.deletePO(db, id);
    });
    await it('새 주문 화면 자료: 제품, HST, 숨긴 거래처는 빼고 검색', async () => {
      await db.run('UPDATE customers SET active=0 WHERE id=?', [c2.id]);
      const f = await J("SELECT order_form('') AS r");
      assertEqual(f.catalog.length, 1, 'catalog'); assertEqual(f.customers[0].note, '김민수 노트', 'note for the alert'); assertEqual(f.customers.map(c => c.name).join(','), '김민수', 'hidden excluded');
      assertEqual((await J("SELECT order_form('647') AS r")).customers.length, 1, 'phone search');
    });
    await it('권한: 함수는 로그인한 사용자 권한으로 실행 (SECURITY DEFINER 아님), anon 차단', () => {
      const fns = ['recalc_payment', 'add_payment', 'delete_payment', 'pay_orders', 'set_delivered', 'create_po', 'update_po', 'refund_po', 'check_po_editable', 'hst_of', 'unit_kg', 'stock_of', 'add_stock_units', 'delete_stock_moves', 'add_customer', 'update_customer', 'unique_customer_name', 'stock_sync_po', 'add_stock', 'delete_stock_move', 'delivery_summary', 'delivery_orders', 'unpaid_by_customer', 'order_form'];
      const sb = SETUP.split('-- ===== SUPABASE ONLY BELOW =====')[1];
      for (const f of fns) {
        const body = SETUP.slice(SETUP.indexOf('CREATE OR REPLACE FUNCTION ' + f + '('), SETUP.indexOf('$$;', SETUP.indexOf('CREATE OR REPLACE FUNCTION ' + f + '(')));
        assert(body.length > 50 && !/SECURITY DEFINER/.test(body.split('AS $$')[0]), f + ' invoker');
        assert(new RegExp('GRANT EXECUTE ON FUNCTION [^;]*\\b' + f + '\\(').test(sb) && new RegExp('REVOKE ALL ON FUNCTION [^;]*\\b' + f + '\\([^;]*FROM PUBLIC, anon').test(sb), f + ' grants');
      }
    });
    await it('휴대폰 배달 탭: 인라인 이벤트 없음, 화면 값은 esc(), 서비스 워커에 포함', () => {
      const O = read('docs/orders.js');
      assert(!/\son[a-z]+=\\?"/.test(O), 'no inline handlers');
      const bad = [];
      for (const m of O.matchAll(/\$\{([^}`]*\b(?:o|i|p|c|g|l)\.(?:name|cust_id|address|phone|note|cust_note|date|order_date|delivery_date|discount_rate)\b[^}`]*)\}/g))
        if (/\b(?:o|i|p|c|g|l)\.(?:name|cust_id|address|phone|note|cust_note|date|order_date|delivery_date|discount_rate)\b/.test(m[1].replace(/esc\([^()]*(?:\([^()]*(?:\([^()]*\)[^()]*)*\)[^()]*)*\)/g, '').replace(/[\w.]+\s*\?(?!\.)/g, ''))) bad.push(m[1]);
      assert(bad.length === 0, bad.join(' | '));
      assert(read('docs/sw.js').includes("'./orders.js'"), 'cached');
      assert(/import \{ showOrders, stopOrders \} from '\.\/orders\.js'/.test(read('docs/app.js')), 'tab wired');
      assert(/data-tab="orders"/.test(read('docs/index.html')), 'tab button');
    });
    await it('저장 버튼을 두 번 눌러도 한 번만 기록하고, 이미 입금액은 다시 기록하지 않음', () => {
      const names = APP.match(/for\(const n of \[([^\]]+)\]\)\{\n  const f=window\[n\]/)[1];
      for (const n of ['quickPay', 'applyPayment', 'rcvPay', 'saveCust', 'saveCatalog', 'saveExpense', 'saveStock', 'savePO', 'aiSave']) assert(names.includes("'" + n + "'") && new RegExp('window\\.' + n + '=').test(APP), n);
      assert(/now\.rem-amt/.test(APP) && /now\.remaining\) - amt/.test(read('docs/orders.js')), 'checks the current balance first');
    });
    await it('거래처 특이사항: 새 주문에서 거래처를 선택하면 알림이 뜨고, 확인해야 닫힘 (컴퓨터, 휴대폰)', () => {
      assert(/if\(!quiet\)showCustNote\(c\.name,c\.note\)/.test(APP) && /role="alertdialog"/.test(APP), 'desktop');
      assert(/showNote\(c\.name, c\.note\)/.test(read('docs/orders.js')), 'phone');
      const inv = APP.slice(APP.indexOf('window.genInvoice='), APP.indexOf('api.generateInvoice('));
      assert(inv.length > 500 && !/cnote|c\.note/.test(inv) && /COALESCE\(c\.base_name,c\.name\)/.test(inv), 'note and letter are not printed on the invoice');
    });
    await it('컴퓨터 앱: 한 번에 끝나는 입금 버튼, [취소] 띠, 미수금 화면', () => {
      assert(/const PAY_METHODS=\['현금','이체','체크'\];/.test(APP) && /onclick="quickPay\(\$\{id\},'\$\{m\}',\$\{rem\}\)"/.test(APP), 'quick buttons');
      assert(/const METHODS = \['현금', '이체', '체크'\];/.test(read('docs/orders.js')) && /value="Cheque"/.test(read('docs/orders.js')) && /'E-transfer', 'Cheque'/.test(SETUP), 'cheque everywhere');
      assert(/showUndo\(`주문 \$\{now\.order_no\}: \$\{method\}/.test(APP) && /api\.deletePayment\(id,r\.logId\)/.test(APP), 'undo');
      assert(/case'receivable':return loadReceivable\(\);/.test(APP) && /nav\('receivable'\)/.test(read('src/index.html')), 'receivable page');
      assert(/api\.payOrders\(ids,amt,/.test(APP) && /payOrders:/.test(read('electron/preload.js')), 'multi pay');
    });
  }

  // ----------------------------------------------------------
  section('버전 올리기 (scripts/bump-version.js)');
  {
    const { bump } = require('../scripts/bump-version');
    await it('patch / minor / major', () => {
      assertEqual(bump('4.7.0', 'patch'), '4.7.1', 'patch'); assertEqual(bump('4.7.3', 'minor'), '4.8.0', 'minor'); assertEqual(bump('4.7.3', 'major'), '5.0.0', 'major');
    });
    await it('버전 표기가 모든 파일에서 일치', () => {
      const v = require('../package.json').version; const short = v.split('.').slice(0, 2).join('.');
      assert(read('src/index.html').includes(`>v${v}<`), 'index.html');
      assert(APP.startsWith(`// 나만의 경영박사 v${short}`), 'app.js');
      assert(read('build.bat').includes(`v${short}`) && read('setup.bat').includes(`v${short}`), 'bat');
      assertEqual(JSON.parse(read('package-lock.json')).version, v, 'lock');
    });
  }

  // ----------------------------------------------------------
  section('영수증 인식 결과 해석 (electron/receipt-ai.js)');
  {
    const mk = fields => ({ status: 'succeeded', analyzeResult: { documents: [{ docType: 'receipt.retailMeal', confidence: 0.98, fields }] } });
    const cur = n => ({ type: 'currency', valueCurrency: { amount: n, currencyCode: 'CAD' } });
    await it('상호, 날짜, 세전, HST, 합계', () => {
      const p = rai.parseReceiptResult(mk({ MerchantName: { valueString: 'H Mart' }, TransactionDate: { valueDate: '2026-12-10' }, Subtotal: cur(100), TotalTax: cur(13), Total: cur(113) }), '2026-12-12');
      assertEqual(p.merchant, 'H Mart', 'merchant'); assertEqual(p.date, '2026-12-10', 'date'); assertEqual(p.subtotal, 100, 'sub'); assertEqual(p.tax, 13, 'tax'); assertEqual(p.hstRate, 13, 'rate'); assertEqual(p.warnings.length, 0, 'warn');
    });
    await it('Subtotal이 없으면 Total - Tax', () => {
      const p = rai.parseReceiptResult(mk({ Total: cur(56.5), TotalTax: cur(6.5), TransactionDate: { valueDate: '2026-12-01' }, MerchantName: { valueString: 'Costco' } }));
      assertClose(p.subtotal, 50, 0.001, 'sub'); assertEqual(p.hstRate, 13, 'rate');
    });
    await it('세금이 TaxDetails에만 있는 경우 합산', () => {
      const p = rai.parseReceiptResult(mk({ Total: cur(105), Subtotal: cur(100), MerchantName: { valueString: 'X' }, TransactionDate: { valueDate: '2026-12-01' }, TaxDetails: { valueArray: [{ valueObject: { Amount: cur(5) } }] } }));
      assertEqual(p.tax, 5, 'tax'); assertEqual(p.hstRate, 5, 'GST 5%');
    });
    await it('세금 정보가 없거나 금액이 맞지 않으면 경고', () => {
      const p = rai.parseReceiptResult(mk({ Total: cur(20), MerchantName: { valueString: 'Y' } }), '2026-12-12');
      assertEqual(p.subtotal, 20, 'total as sub'); assertEqual(p.date, '2026-12-12', 'fallback date'); assert(p.warnings.length >= 2, 'warnings');
      const q2 = rai.parseReceiptResult(mk({ Subtotal: cur(100), TotalTax: cur(13), Total: cur(120), MerchantName: { valueString: 'Z' }, TransactionDate: { valueDate: '2026-12-01' } }));
      assert(q2.warnings.some(w => w.includes('맞지 않습니다')), 'mismatch');
    });
    await it('영수증이 아니면 오류, 엔드포인트 검사', () => {
      let f = false; try { rai.parseReceiptResult({ analyzeResult: { documents: [] } }); } catch (e) { f = true; } assert(f, 'throws');
      assertEqual(rai.normalizeEndpoint('https://abc.cognitiveservices.azure.com/'), 'https://abc.cognitiveservices.azure.com', 'trim');
      f = false; try { rai.normalizeEndpoint('abc.com'); } catch (e) { f = true; } assert(f, 'reject');
    });
    const c2 = n => ({ valueCurrency: { amount: n } });
    const line = (content, desc, total, qty, price) => ({ content, valueObject: { Description: { valueString: desc }, TotalPrice: total != null ? c2(total) : undefined, Quantity: qty != null ? { valueNumber: qty } : undefined, Price: price != null ? c2(price) : undefined } });
    await it('과세 표시(H)가 있으면 표시된 줄만 과세, 없으면 모두 과세', () => {
      const a = rai.parseItems({ valueArray: [line('MILK 5.49', 'MILK', 5.49), line('TOWEL 12.99 H', 'TOWEL', 12.99)] }, true);
      assertEqual(a[0].taxable, false, 'milk'); assertEqual(a[1].taxable, true, 'towel');
      assert(rai.parseItems({ valueArray: [line('A 10.00', 'A', 10), line('B 5.00', 'B', 5)] }, true).every(i => i.taxable), 'all');
      assert(rai.parseItems({ valueArray: [line('A', 'A', 10)] }, false).every(i => !i.taxable), 'no-tax receipt');
    });
    await it('TotalPrice가 없으면 단가 × 수량', () => {
      const a = rai.parseItems({ valueArray: [line('SOAP', 'SOAP', null, 2, 1.5)] }, true);
      assertEqual(a[0].amount, 3, 'amount'); assertEqual(a[0].unitPrice, 1.5, 'unit');
    });
    await it('HST를 과세 줄 금액 비율로 나누고 합계를 맞춤', () => {
      const al = rai.allocateTax([{ amount: 5.49, taxable: false }, { amount: 12.99, taxable: true }, { amount: 3, taxable: true }], 2.79);
      assertEqual(al[0].hst, 0, 'exempt'); assertClose(al[1].hst + al[2].hst, 2.79, 1e-4, 'sum'); assertClose(al[1].hst, 2.27, 0.001, 'prop');
      assertClose(rai.allocateTax([{ amount: 1, taxable: true }, { amount: 1, taxable: true }, { amount: 1, taxable: true }], 1).reduce((s, i) => s + i.hst, 0), 1, 1e-4, 'rounding');
    });
    await it('면세 줄이 섞이면 세율을 과세 라인 기준으로 계산', () => {
      const r = { analyzeResult: { documents: [{ fields: { MerchantName: { valueString: 'X' }, TransactionDate: { valueDate: '2026-12-01' }, Subtotal: c2(30), TotalTax: c2(1.3), Total: c2(31.3), Items: { valueArray: [line('MILK 20.00', 'MILK', 20), line('SOAP 10.00 H', 'SOAP', 10)] } } }] } };
      assertEqual(rai.parseReceiptResult(r).hstRate, 13, '13%');
    });
  }

  // ============================================================
  console.log(`\n${'='.repeat(50)}\n  RESULTS: ${_passed} passed, ${_failed} failed\n${'='.repeat(50)}`);
  if (_errors.length) { console.log('\nFailed tests:'); for (const e of _errors) console.log(`  ❌ ${e.test}: ${e.error}`); }
  if (pg) await pg.close();
  process.exit(_failed > 0 ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
