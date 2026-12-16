/**
 * 나만의 경영박사 v4.12 — Test Suite
 * 
 * Usage:
 *   cd project-folder
 *   npm test
 * 
 * Tests core backend logic: DB operations, tax calculations,
 * payment status, DB location (OneDrive), local dates, data integrity.
 */

const Database = require('better-sqlite3');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { initSchema } = require('../electron/db-schema');
const loc = require('../electron/db-location');

// ============================================================
// TEST FRAMEWORK (minimal, no dependencies)
// ============================================================
let _passed = 0, _failed = 0, _errors = [];

function describe(name, fn) {
  console.log(`\n${'='.repeat(50)}`);
  console.log(`  ${name}`);
  console.log('='.repeat(50));
  fn();
}

function it(name, fn) {
  try {
    fn();
    _passed++;
    console.log(`  ✅ ${name}`);
  } catch (e) {
    _failed++;
    _errors.push({ test: name, error: e.message });
    console.log(`  ❌ ${name}`);
    console.log(`     → ${e.message}`);
  }
}

function assert(condition, msg) {
  if (!condition) throw new Error(msg || 'Assertion failed');
}

function assertEqual(actual, expected, msg) {
  if (actual !== expected) {
    throw new Error(`${msg || 'Not equal'}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
  }
}

function assertClose(actual, expected, tolerance, msg) {
  if (Math.abs(actual - expected) > tolerance) {
    throw new Error(`${msg || 'Not close'}: expected ~${expected}, got ${actual} (tolerance: ${tolerance})`);
  }
}

// ============================================================
// DB SETUP (in-memory for testing)
// ============================================================
let db;

function setupTestDB() {
  if (db) { try { db.close(); } catch (e) { } }
  db = new Database(':memory:');
  initSchema(db); // main.js와 같은 스키마 코드를 사용합니다.
}

// ============================================================
// TESTS
// ============================================================

describe('DB Schema & Initialization', () => {
  setupTestDB();

  it('All tables created', () => {
    const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name").all().map(t => t.name);
    const required = ['company_info', 'customers', 'catalog', 'purchase_orders', 'po_items', 'expenses', 'payment_log', 'materials', 'material_db'];
    for (const t of required) {
      assert(tables.includes(t), `Missing table: ${t}`);
    }
  });

  it('company_info has exactly 1 row', () => {
    const count = db.prepare("SELECT COUNT(*) as c FROM company_info").get().c;
    assertEqual(count, 1, 'company_info row count');
  });

  it('company_info has all required columns', () => {
    const cols = db.prepare("PRAGMA table_info(company_info)").all().map(c => c.name);
    const required = ['name', 'address', 'tax_gst', 'tax_pst', 'tax_hst', 'gmap_api_key', 'store_lat', 'store_lng'];
    for (const col of required) {
      assert(cols.includes(col), `Missing column: company_info.${col}`);
    }
  });

  it('purchase_orders has delivery columns', () => {
    const cols = db.prepare("PRAGMA table_info(purchase_orders)").all().map(c => c.name);
    assert(cols.includes('delivered'), 'Missing: delivered');
    assert(cols.includes('delivery_address'), 'Missing: delivery_address');
    assert(cols.includes('order_status'), 'Missing: order_status');
  });

  it('Foreign keys are enforced', () => {
    const fk = db.prepare("PRAGMA foreign_keys").get();
    assertEqual(fk.foreign_keys, 1, 'Foreign keys');
  });
});

describe('Customer CRUD', () => {
  setupTestDB();

  it('Create individual customer', () => {
    const r = db.prepare("INSERT INTO customers (cust_id,type,name,phone,address) VALUES (?,?,?,?,?)").run('C-01', 'individual', '김민수', '416-555-1001', '120 Bloor St W');
    assertEqual(r.changes, 1, 'Insert changes');
    const c = db.prepare("SELECT * FROM customers WHERE cust_id='C-01'").get();
    assertEqual(c.name, '김민수', 'Name');
    assertEqual(c.type, 'individual', 'Type');
  });

  it('Create business customer with discount', () => {
    db.prepare("INSERT INTO customers (cust_id,type,name,phone,address,discount_rate) VALUES (?,?,?,?,?,?)").run('I-01', 'business', 'Korean Culture Centre', '416-555-2001', '1133 Leslie St', 10);
    const c = db.prepare("SELECT * FROM customers WHERE cust_id='I-01'").get();
    assertEqual(c.type, 'business', 'Type');
    assertEqual(c.discount_rate, 10, 'Discount rate');
  });

  it('Duplicate cust_id rejected', () => {
    let threw = false;
    try {
      db.prepare("INSERT INTO customers (cust_id,type,name,phone) VALUES (?,?,?,?)").run('C-01', 'individual', 'Duplicate', '000');
    } catch (e) { threw = true; }
    assert(threw, 'Should reject duplicate cust_id');
  });

  it('Update customer', () => {
    db.prepare("UPDATE customers SET phone='416-999-9999' WHERE cust_id='C-01'").run();
    const c = db.prepare("SELECT phone FROM customers WHERE cust_id='C-01'").get();
    assertEqual(c.phone, '416-999-9999', 'Updated phone');
  });

  it('Customer with special characters in address', () => {
    db.prepare("INSERT INTO customers (cust_id,type,name,phone,address) VALUES (?,?,?,?,?)").run('C-02', 'individual', 'Test "User"', '000', '123 "Main" St & <Suite> 4');
    const c = db.prepare("SELECT address FROM customers WHERE cust_id='C-02'").get();
    assertEqual(c.address, '123 "Main" St & <Suite> 4', 'Special chars preserved');
  });

  it('Store GPS coordinates', () => {
    db.prepare("UPDATE customers SET lat=43.6706, lng=-79.3929 WHERE cust_id='C-01'").run();
    const c = db.prepare("SELECT lat,lng FROM customers WHERE cust_id='C-01'").get();
    assertClose(c.lat, 43.6706, 0.0001, 'Latitude');
    assertClose(c.lng, -79.3929, 0.0001, 'Longitude');
  });
});

describe('Catalog', () => {
  setupTestDB();

  it('Create product', () => {
    db.prepare("INSERT INTO catalog (name,price,note) VALUES (?,?,?)").run('불고기 정식', 18.99, 'Best seller');
    const p = db.prepare("SELECT * FROM catalog WHERE name='불고기 정식'").get();
    assertEqual(p.price, 18.99, 'Price');
  });

  it('Update price', () => {
    db.prepare("UPDATE catalog SET price=19.99 WHERE name='불고기 정식'").run();
    const p = db.prepare("SELECT price FROM catalog WHERE name='불고기 정식'").get();
    assertEqual(p.price, 19.99, 'Updated price');
  });
});

describe('Purchase Order — Tax Calculations', () => {
  setupTestDB();
  
  // Setup data
  db.prepare("INSERT INTO customers (cust_id,type,name) VALUES ('C-01','individual','김민수')").run();
  db.prepare("INSERT INTO catalog (name,price) VALUES ('불고기',18.99)").run();
  db.prepare("INSERT INTO catalog (name,price) VALUES ('비빔밥',15.99)").run();

  it('HST 13% on simple order', () => {
    const sub = 18.99 + 15.99; // 34.98
    const hst = sub * 0.13;     // 4.5474
    const total = sub + hst;    // 39.5274
    
    db.prepare(`INSERT INTO purchase_orders (customer_id,order_date,subtotal,total,tax_hst,tax_hst_rate) VALUES (1,'2026-01-08',?,?,?,13)`)
      .run(sub, total, hst);
    
    const po = db.prepare("SELECT * FROM purchase_orders WHERE id=1").get();
    assertClose(po.subtotal, 34.98, 0.01, 'Subtotal');
    assertClose(po.tax_hst, 4.55, 0.01, 'HST amount');
    assertClose(po.total, 39.53, 0.01, 'Total');
  });

  it('Discount $ (flat amount)', () => {
    const sub = 50.00;
    const discount = 5.00;
    const net = sub - discount;   // 45.00
    const hst = net * 0.13;      // 5.85
    const total = net + hst;     // 50.85

    db.prepare(`INSERT INTO purchase_orders (customer_id,order_date,subtotal,total,discount,discount_type,tax_hst,tax_hst_rate) VALUES (1,'2026-01-10',?,?,?,?,?,13)`)
      .run(sub, total, discount, '$', hst);
    
    const po = db.prepare("SELECT * FROM purchase_orders ORDER BY id DESC LIMIT 1").get();
    assertClose(po.total, 50.85, 0.01, 'Total after $ discount');
  });

  it('Discount % (percentage)', () => {
    const sub = 100.00;
    const discRate = 10; // 10%
    const discAmt = sub * discRate / 100; // 10.00
    const net = sub - discAmt;  // 90.00
    const hst = net * 0.13;    // 11.70
    const total = net + hst;   // 101.70

    db.prepare(`INSERT INTO purchase_orders (customer_id,order_date,subtotal,total,discount,discount_type,tax_hst,tax_hst_rate) VALUES (1,'2026-01-12',?,?,?,?,?,13)`)
      .run(sub, total, discRate, '%', hst);
    
    const po = db.prepare("SELECT * FROM purchase_orders ORDER BY id DESC LIMIT 1").get();
    assertClose(po.total, 101.70, 0.01, 'Total after % discount');
  });

  it('Zero tax order', () => {
    const sub = 25.00;
    db.prepare(`INSERT INTO purchase_orders (customer_id,order_date,subtotal,total,tax_hst,tax_hst_rate) VALUES (1,'2026-01-15',?,?,0,0)`)
      .run(sub, sub);
    
    const po = db.prepare("SELECT * FROM purchase_orders ORDER BY id DESC LIMIT 1").get();
    assertEqual(po.total, 25.00, 'Total = subtotal when no tax');
  });
});

describe('PO Items & Cascading Delete', () => {
  setupTestDB();
  
  db.prepare("INSERT INTO customers (cust_id,type,name) VALUES ('C-01','individual','Test')").run();
  db.prepare("INSERT INTO catalog (name,price) VALUES ('Item A',10.00)").run();
  db.prepare("INSERT INTO catalog (name,price) VALUES ('Item B',20.00)").run();

  it('Insert PO with multiple items', () => {
    const r = db.prepare("INSERT INTO purchase_orders (customer_id,order_date,subtotal,total) VALUES (1,'2026-01-01',50,56.50)").run();
    const poId = r.lastInsertRowid;
    db.prepare("INSERT INTO po_items (po_id,catalog_id,product_name,qty,price,total) VALUES (?,1,'Item A',2,10,20)").run(poId);
    db.prepare("INSERT INTO po_items (po_id,catalog_id,product_name,qty,price,total) VALUES (?,2,'Item B',1,20,20)").run(poId);
    db.prepare("INSERT INTO payment_log (po_id,amount,date,note) VALUES (?,56.50,'2026-01-01','Cash')").run(poId);
    
    const items = db.prepare("SELECT COUNT(*) as c FROM po_items WHERE po_id=?").get(poId);
    assertEqual(items.c, 2, 'Item count');
  });

  it('Cascade delete PO removes items and payments', () => {
    const poId = db.prepare("SELECT id FROM purchase_orders LIMIT 1").get().id;
    db.prepare("DELETE FROM purchase_orders WHERE id=?").run(poId);
    
    const items = db.prepare("SELECT COUNT(*) as c FROM po_items WHERE po_id=?").get(poId);
    const pays = db.prepare("SELECT COUNT(*) as c FROM payment_log WHERE po_id=?").get(poId);
    assertEqual(items.c, 0, 'Items deleted');
    assertEqual(pays.c, 0, 'Payments deleted');
  });
});

describe('Payment Status Logic', () => {
  setupTestDB();
  
  db.prepare("INSERT INTO customers (cust_id,type,name) VALUES ('C-01','individual','Test')").run();

  it('Unpaid → Partial → Paid', () => {
    const r = db.prepare("INSERT INTO purchase_orders (customer_id,order_date,subtotal,total,payment_status,paid_amount) VALUES (1,'2026-01-01',100,113,'Unpaid',0)").run();
    const poId = r.lastInsertRowid;

    // First payment: partial
    db.prepare("INSERT INTO payment_log (po_id,amount,date) VALUES (?,50,'2026-01-01')").run(poId);
    let sum = db.prepare("SELECT COALESCE(SUM(amount),0) as s FROM payment_log WHERE po_id=?").get(poId).s;
    let status = sum <= 0 ? 'Unpaid' : sum >= 113 ? 'Paid' : 'Partial';
    db.prepare("UPDATE purchase_orders SET paid_amount=?,payment_status=? WHERE id=?").run(sum, status, poId);
    
    let po = db.prepare("SELECT payment_status,paid_amount FROM purchase_orders WHERE id=?").get(poId);
    assertEqual(po.payment_status, 'Partial', 'After first payment');
    assertEqual(po.paid_amount, 50, 'Paid amount');

    // Second payment: full
    db.prepare("INSERT INTO payment_log (po_id,amount,date) VALUES (?,63,'2026-01-05')").run(poId);
    sum = db.prepare("SELECT COALESCE(SUM(amount),0) as s FROM payment_log WHERE po_id=?").get(poId).s;
    status = sum <= 0 ? 'Unpaid' : sum >= 113 ? 'Paid' : 'Partial';
    db.prepare("UPDATE purchase_orders SET paid_amount=?,payment_status=? WHERE id=?").run(sum, status, poId);
    
    po = db.prepare("SELECT payment_status,paid_amount FROM purchase_orders WHERE id=?").get(poId);
    assertEqual(po.payment_status, 'Paid', 'After full payment');
    assertEqual(po.paid_amount, 113, 'Total paid');
  });

  it('Delete payment reverts status', () => {
    const poId = db.prepare("SELECT id FROM purchase_orders LIMIT 1").get().id;
    
    // Delete second payment
    const lastPay = db.prepare("SELECT id FROM payment_log WHERE po_id=? ORDER BY id DESC LIMIT 1").get(poId);
    db.prepare("DELETE FROM payment_log WHERE id=?").run(lastPay.id);
    
    const sum = db.prepare("SELECT COALESCE(SUM(amount),0) as s FROM payment_log WHERE po_id=?").get(poId).s;
    const po = db.prepare("SELECT total FROM purchase_orders WHERE id=?").get(poId);
    const status = sum <= 0 ? 'Unpaid' : sum >= po.total ? 'Paid' : 'Partial';
    db.prepare("UPDATE purchase_orders SET paid_amount=?,payment_status=? WHERE id=?").run(sum, status, poId);
    
    const updated = db.prepare("SELECT payment_status FROM purchase_orders WHERE id=?").get(poId);
    assertEqual(updated.payment_status, 'Partial', 'Reverted to Partial');
  });
});

describe('Material Inventory Tracking', () => {
  setupTestDB();

  db.prepare("INSERT INTO material_db (name) VALUES ('쌀 (Rice)')").run();
  db.prepare("INSERT INTO materials (material_db_id,name,quantity,uom,alert_qty) VALUES (1,'쌀 (Rice)',0,'Kg',10)").run();

  it('Add stock', () => {
    const prev = db.prepare("SELECT quantity FROM materials WHERE id=1").get().quantity;
    const addQty = 50;
    db.prepare("UPDATE materials SET quantity=quantity+? WHERE id=1").run(addQty);
    
    const mat = db.prepare("SELECT quantity FROM materials WHERE id=1").get();
    assertEqual(mat.quantity, 50, 'Stock after add');
  });

  it('Use stock', () => {
    const prev = db.prepare("SELECT quantity FROM materials WHERE id=1").get().quantity;
    const useQty = 8;
    db.prepare("UPDATE materials SET quantity=quantity-? WHERE id=1").run(useQty);
    
    const mat = db.prepare("SELECT quantity FROM materials WHERE id=1").get();
    assertEqual(mat.quantity, 42, 'Stock after use');
  });

  it('Low stock alert detection', () => {
    db.prepare("UPDATE materials SET quantity=5 WHERE id=1").run();
    const alerts = db.prepare("SELECT * FROM materials WHERE quantity <= alert_qty").all();
    assertEqual(alerts.length, 1, 'Should have 1 alert');
    assertEqual(alerts[0].name, '쌀 (Rice)', 'Alert item');
  });

  it('material_log 테이블이 없음 (v4.7.1에서 제거)', () => {
    const t = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='material_log'").get();
    assert(!t, 'material_log should not exist');
  });
});

describe('Expense & Tax Report', () => {
  setupTestDB();

  it('Create expense with HST', () => {
    const amount = 850;
    const hstRate = 13;
    const hstAmt = amount * hstRate / 100; // 110.50
    
    db.prepare("INSERT INTO expenses (name,amount,date,note,tax_hst,tax_hst_rate) VALUES (?,?,?,?,?,?)")
      .run('H-Mart 식자재', amount, '2026-01-05', '쌀, 고추장', hstAmt, hstRate);
    
    const exp = db.prepare("SELECT * FROM expenses WHERE name='H-Mart 식자재'").get();
    assertEqual(exp.amount, 850, 'Amount (before tax)');
    assertClose(exp.tax_hst, 110.50, 0.01, 'HST amount');
  });

  it('Create tax-exempt expense', () => {
    db.prepare("INSERT INTO expenses (name,amount,date,tax_hst,tax_hst_rate) VALUES ('Rent',3500,'2026-01-01',0,0)").run();
    const exp = db.prepare("SELECT * FROM expenses WHERE name='Rent'").get();
    assertEqual(exp.tax_hst, 0, 'No HST on rent');
  });

  it('Tax report aggregation', () => {
    // Add a PO for revenue
    db.prepare("INSERT INTO customers (cust_id,type,name) VALUES ('C-01','individual','Test')").run();
    db.prepare("INSERT INTO purchase_orders (customer_id,order_date,subtotal,total,tax_hst,tax_hst_rate,payment_method) VALUES (1,'2026-01-08',100,113,13,13,'CASH')").run();
    db.prepare("INSERT INTO purchase_orders (customer_id,order_date,subtotal,total,tax_hst,tax_hst_rate,payment_method) VALUES (1,'2026-01-10',200,226,26,13,'E-transfer')").run();

    const rev = db.prepare("SELECT COALESCE(SUM(subtotal),0) as sub, COALESCE(SUM(tax_hst),0) as hst, COALESCE(SUM(total),0) as tot FROM purchase_orders WHERE order_date >= '2026-01-01' AND order_date <= '2026-12-31'").get();
    const exp = db.prepare("SELECT COALESCE(SUM(amount),0) as sub, COALESCE(SUM(tax_hst),0) as hst FROM expenses WHERE date >= '2026-01-01' AND date <= '2026-12-31'").get();

    assertEqual(rev.sub, 300, 'Revenue subtotal');
    assertEqual(rev.hst, 39, 'Revenue HST');
    assertEqual(rev.tot, 339, 'Revenue total');
    assertEqual(exp.sub, 4350, 'Expense subtotal');
    assertClose(exp.hst, 110.50, 0.01, 'Expense HST');

    // Tax balance = collected HST - paid HST
    const taxBalance = rev.hst - exp.hst;
    assertClose(taxBalance, -71.50, 0.01, 'Tax balance (refund expected)');
  });

  it('Monthly breakdown query', () => {
    const monthly = db.prepare("SELECT strftime('%m',order_date) as m, SUM(total) as t FROM purchase_orders WHERE order_date >= '2026-01-01' GROUP BY m").all();
    assertEqual(monthly.length, 1, 'One month of data');
    assertEqual(monthly[0].m, '01', 'January');
    assertEqual(monthly[0].t, 339, 'January total');
  });
});

describe('Delivery Route Data', () => {
  setupTestDB();

  db.prepare("INSERT INTO customers (cust_id,type,name,address,lat,lng) VALUES ('C-01','individual','김민수','120 Bloor St W',43.6706,-79.3929)").run();
  db.prepare("INSERT INTO customers (cust_id,type,name,address,lat,lng) VALUES ('C-02','individual','박지영','88 Queens Quay W',43.6389,-79.3815)").run();
  
  db.prepare("INSERT INTO purchase_orders (customer_id,order_date,delivery_date,delivery_address,delivered,total,order_status) VALUES (1,'2026-02-27','2026-02-27','120 Bloor St W',0,50,'')").run();
  db.prepare("INSERT INTO purchase_orders (customer_id,order_date,delivery_date,delivery_address,delivered,total,order_status) VALUES (2,'2026-02-27','2026-02-27','88 Queens Quay W',0,30,'')").run();
  db.prepare("INSERT INTO purchase_orders (customer_id,order_date,delivery_date,delivery_address,delivered,total,order_status) VALUES (1,'2026-02-26','2026-02-26','120 Bloor St W',1,40,'')").run();

  it('Filter undelivered orders', () => {
    const orders = db.prepare(`SELECT po.*, c.lat, c.lng FROM purchase_orders po 
      LEFT JOIN customers c ON po.customer_id=c.id 
      WHERE po.delivered=0 AND (po.order_status NOT IN ('canceled','cancelled') OR po.order_status='')`).all();
    assertEqual(orders.length, 2, 'Two undelivered');
  });

  it('Delivered orders excluded', () => {
    const delivered = db.prepare("SELECT COUNT(*) as c FROM purchase_orders WHERE delivered=1").get();
    assertEqual(delivered.c, 1, 'One delivered');
  });

  it('Customer coordinates available', () => {
    const orders = db.prepare(`SELECT c.lat, c.lng FROM purchase_orders po 
      JOIN customers c ON po.customer_id=c.id WHERE po.delivered=0`).all();
    for (const o of orders) {
      assert(o.lat !== 0, 'Latitude should not be 0');
      assert(o.lng !== 0, 'Longitude should not be 0');
    }
  });

  it('Toggle delivered status', () => {
    db.prepare("UPDATE purchase_orders SET delivered=1 WHERE id=1").run();
    const po = db.prepare("SELECT delivered FROM purchase_orders WHERE id=1").get();
    assertEqual(po.delivered, 1, 'Marked delivered');
    
    // Undeliver
    db.prepare("UPDATE purchase_orders SET delivered=0 WHERE id=1").run();
    const po2 = db.prepare("SELECT delivered FROM purchase_orders WHERE id=1").get();
    assertEqual(po2.delivered, 0, 'Unmarked');
  });
});

describe('Edge Cases & Data Integrity', () => {
  setupTestDB();

  it('Empty string defaults work', () => {
    db.prepare("INSERT INTO customers (cust_id,type,name) VALUES ('C-99','individual','Empty Test')").run();
    const c = db.prepare("SELECT phone,address FROM customers WHERE cust_id='C-99'").get();
    assertEqual(c.phone, '', 'Empty phone');
    assertEqual(c.address, '', 'Empty address');
  });

  it('Large quantity numbers', () => {
    db.prepare("INSERT INTO material_db (name) VALUES ('Bulk Item')").run();
    db.prepare("INSERT INTO materials (material_db_id,name,quantity,uom) VALUES (1,'Bulk Item',999999.99,'Kg')").run();
    const m = db.prepare("SELECT quantity FROM materials WHERE name='Bulk Item'").get();
    assertClose(m.quantity, 999999.99, 0.01, 'Large quantity');
  });

  it('Unicode in all fields', () => {
    db.prepare("INSERT INTO customers (cust_id,type,name,phone,address) VALUES ('C-88','individual','한국어テスト','☎️ 123','🏠 서울시 강남구')").run();
    const c = db.prepare("SELECT * FROM customers WHERE cust_id='C-88'").get();
    assertEqual(c.name, '한국어テスト', 'Korean + Japanese');
    assert(c.address.includes('🏠'), 'Emoji preserved');
  });

  it('Concurrent-safe: transaction rollback on error', () => {
    const custBefore = db.prepare("SELECT COUNT(*) as c FROM customers").get().c;
    try {
      const txn = db.transaction(() => {
        db.prepare("INSERT INTO customers (cust_id,type,name) VALUES ('C-77','individual','Will Fail')").run();
        db.prepare("INSERT INTO customers (cust_id,type,name) VALUES ('C-77','individual','Duplicate')").run(); // should fail
      });
      txn();
    } catch (e) { /* expected */ }
    const custAfter = db.prepare("SELECT COUNT(*) as c FROM customers").get().c;
    assertEqual(custAfter, custBefore, 'Transaction rolled back');
  });

  it('PO with zero items', () => {
    db.prepare("INSERT INTO customers (cust_id,type,name) VALUES ('C-66','individual','Zero')").run();
    const cid = db.prepare("SELECT id FROM customers WHERE cust_id='C-66'").get().id;
    db.prepare("INSERT INTO purchase_orders (customer_id,order_date,subtotal,total) VALUES (?,'2026-01-01',0,0)").run(cid);
    const po = db.prepare("SELECT * FROM purchase_orders ORDER BY id DESC LIMIT 1").get();
    const items = db.prepare("SELECT COUNT(*) as c FROM po_items WHERE po_id=?").get(po.id);
    assertEqual(items.c, 0, 'Zero items allowed');
  });
});


describe('GloriaFood 제거 확인', () => {
  setupTestDB();
  it('glf_orders 테이블을 만들지 않음', () => {
    const t = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='glf_orders'").get();
    assert(!t, 'glf_orders should not exist');
  });
  it('소스 코드에 GloriaFood 코드가 남아 있지 않음', () => {
    for (const f of ['electron/main.js', 'electron/preload.js', 'src/app.js', 'src/index.html']) {
      const src = fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
      assert(!/glf|gloria/i.test(src), `GloriaFood reference in ${f}`);
    }
  });
});

describe('로컬 날짜 (app.js today/monthAgo)', () => {
  // app.js의 실제 코드를 읽어서 실행합니다.
  const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'app.js'), 'utf8');
  const pick = name => src.split('\n').find(l => l.startsWith(`const ${name}=`));
  const ymd = eval('(' + pick('ymd').replace(/^const ymd=/, '').replace(/;$/, '') + ')');
  it('저녁 9시(토론토)에도 오늘 날짜를 반환', () => {
    // 2026-12-12 21:30 로컬 시각 → UTC로는 이미 12-13
    const d = new Date(2026, 11, 12, 21, 30);
    assertEqual(ymd(d), '2026-12-12', 'local date');
  });
  it('자정 직후', () => {
    assertEqual(ymd(new Date(2026, 0, 1, 0, 5)), '2026-01-01', 'local date');
  });
  it('today()가 toISOString을 쓰지 않음', () => {
    assert(!/toISOString/.test(pick('today')), 'today uses toISOString');
    assert(!/toISOString/.test(pick('monthAgo')), 'monthAgo uses toISOString');
  });
});

describe('DB 위치 설정 (OneDrive)', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'gb-test-'));
  const userData = path.join(tmp, 'userData');
  fs.mkdirSync(userData);

  it('설정이 없으면 userData 사용', () => {
    assertEqual(loc.resolveDbPath(userData), path.join(userData, 'inventory.sqlite'), 'default path');
  });
  it('config.json의 dbDir 사용', () => {
    const od = path.join(tmp, 'OneDrive', '경영박사');
    loc.writeConfig(userData, { dbDir: od });
    assertEqual(loc.resolveDbPath(userData), path.join(od, 'inventory.sqlite'), 'onedrive path');
  });
  it('OneDrive 환경 변수 감지', () => {
    const od = path.join(tmp, 'OneDrive');
    fs.mkdirSync(od, { recursive: true });
    assertEqual(loc.detectOneDrive({ OneDrive: od }, path.join(tmp, 'nohome')), od, 'detect env');
  });
  it('홈 폴더 아래 OneDrive - 회사명 폴더 감지', () => {
    const home = path.join(tmp, 'home');
    fs.mkdirSync(path.join(home, 'OneDrive - Acme'), { recursive: true });
    assertEqual(loc.detectOneDrive({}, home), path.join(home, 'OneDrive - Acme'), 'detect home');
  });
  it('OneDrive 경로 판별', () => {
    assert(loc.isInsideOneDrive('C:\\Users\\kim\\OneDrive\\경영박사', {}, path.join(tmp, 'nohome')), 'windows path');
    assert(!loc.isInsideOneDrive(path.join(tmp, 'local'), {}, path.join(tmp, 'nohome')), 'not onedrive');
  });
  it('충돌 사본 감지', () => {
    const d = path.join(tmp, 'conf'); fs.mkdirSync(d);
    fs.writeFileSync(path.join(d, 'inventory.sqlite'), '');
    fs.writeFileSync(path.join(d, 'inventory-DESKTOP-1234.sqlite'), '');
    fs.writeFileSync(path.join(d, 'inventory.sqlite.lock'), '');
    const c = loc.findConflictCopies(d);
    assertEqual(c.length, 1, 'one conflict'); assertEqual(c[0], 'inventory-DESKTOP-1234.sqlite', 'name');
  });
  const dbp = path.join(tmp, 'inventory.sqlite');
  it('같은 컴퓨터의 lock은 경고하지 않음', () => {
    loc.writeLock(dbp);
    assertEqual(loc.otherActiveLock(dbp), null, 'own lock');
  });
  it('다른 컴퓨터의 최근 lock은 경고', () => {
    fs.writeFileSync(loc.lockPath(dbp), JSON.stringify({ host: 'OTHER-PC', heartbeat: new Date().toISOString() }));
    const lk = loc.otherActiveLock(dbp);
    assert(lk && lk.host === 'OTHER-PC', 'other lock detected');
  });
  it('오래된 lock(10분 초과)은 무시', () => {
    const old = new Date(Date.now() - loc.LOCK_STALE_MS - 1000).toISOString();
    fs.writeFileSync(loc.lockPath(dbp), JSON.stringify({ host: 'OTHER-PC', heartbeat: old }));
    assertEqual(loc.otherActiveLock(dbp), null, 'stale');
  });
  it('다른 컴퓨터의 lock은 해제하지 않음', () => {
    fs.writeFileSync(loc.lockPath(dbp), JSON.stringify({ host: 'OTHER-PC', heartbeat: new Date().toISOString() }));
    loc.releaseLock(dbp);
    assert(fs.existsSync(loc.lockPath(dbp)), 'kept');
  });
  it('DELETE 저널 모드에서 -wal 파일이 생기지 않음', () => {
    const p = path.join(tmp, 'jm.sqlite');
    const d = new Database(p); d.pragma('journal_mode = DELETE'); initSchema(d);
    d.prepare("INSERT INTO catalog (name,price) VALUES ('x',1)").run();
    assert(!fs.existsSync(p + '-wal'), 'no wal'); d.close();
  });
  process.on('exit', () => { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) { } });
});


describe('입출고 이력 화면 제거 확인', () => {
  it('메뉴와 화면 코드가 없음', () => {
    const html = fs.readFileSync(path.join(__dirname, '..', 'src', 'index.html'), 'utf8');
    const app = fs.readFileSync(path.join(__dirname, '..', 'src', 'app.js'), 'utf8');
    assert(!html.includes('stockHistory') && !html.includes('입출고 이력'), 'nav removed');
    assert(!/loadStockHistory|refreshSH/.test(app), 'page code removed');
  });
});

describe('PO 영수증 기능 제거 확인', () => {
  it('영수증 생성 코드가 없음 (인보이스는 유지)', () => {
    const app = fs.readFileSync(path.join(__dirname, '..', 'src', 'app.js'), 'utf8');
    const main = fs.readFileSync(path.join(__dirname, '..', 'electron', 'main.js'), 'utf8');
    assert(!/openReceiptDialog|buildReceiptHTML|genReceipt|receiptNo/.test(app), 'app.js');
    assert(!/generate-receipt-pdf/.test(main), 'main.js');
    assert(/window\.genInvoice=/.test(app) && /generate-invoice-pdf/.test(main), 'invoice kept');
  });
});

describe('버전 올리기 (scripts/bump-version.js)', () => {
  const { bump } = require('../scripts/bump-version');
  it('patch / minor / major', () => {
    assertEqual(bump('4.7.0', 'patch'), '4.7.1', 'patch');
    assertEqual(bump('4.7.3', 'minor'), '4.8.0', 'minor');
    assertEqual(bump('4.7.3', 'major'), '5.0.0', 'major');
  });
  it('버전 표기가 모든 파일에서 일치', () => {
    const v = require('../package.json').version;
    const short = v.split('.').slice(0, 2).join('.');
    const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
    assert(read('src/index.html').includes(`v${v} |`), 'index.html');
    assert(read('src/app.js').startsWith(`// 나만의 경영박사 v${short}`), 'app.js');
    assert(read('build.bat').includes(`v${short}`) && read('setup.bat').includes(`v${short}`), 'bat');
    assertEqual(JSON.parse(read('package-lock.json')).version, v, 'lock');
  });
});


describe('material_log 제거 확인', () => {
  it('앱 코드에서 material_log를 쓰지 않음', () => {
    for (const f of ['src/app.js', 'seed-load.js', 'seed-data.sql']) {
      assert(!fs.readFileSync(path.join(__dirname, '..', f), 'utf8').includes('material_log'), f);
    }
  });
});


describe('PO 저장 트랜잭션 (electron/po-service.js)', () => {
  const svc = require('../electron/po-service');
  setupTestDB();
  db.pragma('foreign_keys = ON');
  db.prepare("INSERT INTO customers (cust_id,type,name) VALUES ('C-01','individual','김민수')").run();
  db.prepare("INSERT INTO catalog (name,price) VALUES ('불고기',18.99),('비빔밥',15.99)").run();
  const base = { customerId: 1, orderDate: '2026-12-12', discount: 10, discountType: '%', hstRate: 13, paymentMethod: 'CASH',
    items: [{ catId: 1, name: '불고기', qty: 2, price: 18.99 }, { catId: 2, name: '비빔밥', qty: 1, price: 15.99 }] };
  let poId;

  it('금액을 main에서 다시 계산', () => {
    const r = svc.savePO(db, base);
    poId = r.id;
    const po = db.prepare('SELECT * FROM purchase_orders WHERE id=?').get(poId);
    assertClose(po.subtotal, 53.97, 0.001, 'subtotal');
    assertClose(po.tax_hst, 6.31, 0.001, 'hst on discounted amount (48.57*13%)');
    assertClose(po.total, 54.88, 0.001, 'total');
    assertEqual(db.prepare('SELECT COUNT(*) c FROM po_items WHERE po_id=?').get(poId).c, 2, 'items');
    assertEqual(po.payment_status, 'Unpaid', 'status');
  });
  it('품목 저장 중 오류가 나면 PO 전체가 취소됨', () => {
    const before = db.prepare('SELECT COUNT(*) c FROM purchase_orders').get().c;
    let failed = false;
    try { svc.savePO(db, { ...base, items: [{ catId: 999, name: 'x', qty: 1, price: 1 }] }); } catch (e) { failed = true; }
    assert(failed, 'should fail on FK');
    assertEqual(db.prepare('SELECT COUNT(*) c FROM purchase_orders').get().c, before, 'no partial PO');
  });
  it('수정 실패 시 기존 품목이 그대로 남음', () => {
    try { svc.savePO(db, { ...base, id: poId, items: [{ catId: 999, name: 'x', qty: 1, price: 1 }] }); } catch (e) { }
    assertEqual(db.prepare('SELECT COUNT(*) c FROM po_items WHERE po_id=?').get(poId).c, 2, 'items kept');
  });
  it('결제 추가 → Partial → Paid', () => {
    assertEqual(svc.addPayment(db, poId, 20, '2026-12-12', '').status, 'Partial', 'partial');
    assertEqual(svc.addPayment(db, poId, 34.88, '2026-12-12', '').status, 'Paid', 'paid');
  });
  it('PO 금액을 올리면 결제 상태가 Partial로 다시 계산됨', () => {
    svc.savePO(db, { ...base, id: poId, items: [...base.items, { catId: 2, name: '비빔밥', qty: 1, price: 15.99 }] });
    const po = db.prepare('SELECT payment_status,paid_amount FROM purchase_orders WHERE id=?').get(poId);
    assertEqual(po.payment_status, 'Partial', 'recalc after edit');
    assertClose(po.paid_amount, 54.88, 0.001, 'paid kept');
  });
  it('결제 기록 삭제 시 재계산', () => {
    const logId = db.prepare('SELECT id FROM payment_log WHERE po_id=? ORDER BY id DESC LIMIT 1').get(poId).id;
    const r = svc.deletePayment(db, poId, logId);
    assertClose(r.paid, 20, 0.001, 'paid'); assertEqual(r.status, 'Partial', 'status');
  });
  it('취소 지정과 해제', () => {
    svc.savePO(db, { ...base, id: poId, cancelled: true });
    assertEqual(db.prepare('SELECT payment_status FROM purchase_orders WHERE id=?').get(poId).payment_status, 'Cancelled', 'cancelled');
    svc.addPayment(db, poId, 1, '2026-12-12', '');
    assertEqual(db.prepare('SELECT payment_status FROM purchase_orders WHERE id=?').get(poId).payment_status, 'Cancelled', 'stays cancelled');
    svc.savePO(db, { ...base, id: poId, cancelled: false });
    assertEqual(db.prepare('SELECT payment_status FROM purchase_orders WHERE id=?').get(poId).payment_status, 'Partial', 'uncancelled → recalculated');
  });
  it('할인이 합계보다 크면 거부', () => {
    let failed = false;
    try { svc.savePO(db, { ...base, discount: 999, discountType: '$' }); } catch (e) { failed = /Discount/.test(e.message); }
    assert(failed, 'rejected');
  });
  it('PO 삭제 시 품목과 결제 기록도 삭제', () => {
    svc.deletePO(db, poId);
    assertEqual(db.prepare('SELECT COUNT(*) c FROM po_items WHERE po_id=?').get(poId).c, 0, 'items');
    assertEqual(db.prepare('SELECT COUNT(*) c FROM payment_log WHERE po_id=?').get(poId).c, 0, 'payments');
  });
  it('원자재: 재고보다 많이 사용하면 변경 없음', () => {
    db.prepare("INSERT INTO materials (name,quantity) VALUES ('쌀',10)").run();
    const mid = db.prepare("SELECT id FROM materials WHERE name='쌀'").get().id;
    assertClose(svc.adjustMaterial(db, mid, 'add', 5).quantity, 15, 0.001, 'add');
    let failed = false;
    try { svc.adjustMaterial(db, mid, 'use', 20); } catch (e) { failed = e.message === 'Not enough stock'; }
    assert(failed, 'not enough');
    assertClose(db.prepare('SELECT quantity FROM materials WHERE id=?').get(mid).quantity, 15, 0.001, 'unchanged');
    assertClose(svc.adjustMaterial(db, mid, 'use', 15).quantity, 0, 0.001, 'use all');
  });
});

describe('세금 보고서 집계 (app.js의 ACT_PO 사용)', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'app.js'), 'utf8');
  const ACT_PO = eval(src.split('\n').find(l => l.startsWith('const ACT_PO=')).replace(/^const ACT_PO=/, '').replace(/;$/, ''));
  setupTestDB();
  const ins = db.prepare("INSERT INTO purchase_orders (order_date,discount,discount_type,subtotal,tax_hst,total,payment_status,order_status) VALUES (?,?,?,?,?,?,?,?)");
  ins.run('2026-03-01', 10, '%', 100, 11.7, 101.7, 'Paid', '');       // 할인 10% → 세전 90
  ins.run('2026-03-02', 0, '$', 50, 6.5, 56.5, 'Cancelled', '');      // 직접 취소
  ins.run('2026-03-03', 0, '$', 40, 5.2, 45.2, 'Unpaid', 'canceled'); // 주문 상태 취소
  ins.run('2026-03-04', 0, '$', 20, 2.6, 22.6, 'Unpaid', '');
  const q = db.prepare(`SELECT COALESCE(SUM(total-tax_hst),0) sub, COALESCE(SUM(tax_hst),0) hst, COUNT(*) cnt FROM purchase_orders WHERE ${ACT_PO} AND order_date>=? AND order_date<=?`).get('2026-01-01', '2026-12-31');
  it('세전 매출은 할인 후 금액', () => assertClose(q.sub, 110, 0.001, 'net revenue'));
  it('취소 주문 제외', () => { assertEqual(q.cnt, 2, 'count'); assertClose(q.hst, 14.3, 0.001, 'hst'); });
  it('세금 보고서 쿼리가 모두 ACT_PO를 사용', () => {
    const start = src.indexOf('window.refreshTaxReport'); const end = src.indexOf('window.exportTaxXlsx');
    const lines = src.slice(start, end).split('\n').filter(l => l.includes('FROM purchase_orders'));
    assert(lines.length >= 5, 'found queries');
    for (const l of lines) { assert(l.includes('ACT_PO'), 'missing filter: ' + l.slice(0, 80)); assert(!l.includes('SUM(subtotal)'), 'pre-discount sum'); }
  });
});

describe('화면 출력 이스케이프 (app.js)', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'app.js'), 'utf8');
  const esc = eval(src.split('\n').find(l => l.startsWith('const esc=')).replace(/^const esc=/, '').replace(/;$/, ''));
  it('esc()가 특수 문자를 바꿈', () => {
    assertEqual(esc(`<img src=x onerror="a('b')">&`), '&lt;img src=x onerror=&quot;a(&#39;b&#39;)&quot;&gt;&amp;', 'escaped');
    assertEqual(esc(null), '', 'null'); assertEqual(esc(12.5), '12.5', 'number');
  });
  it('사용자 데이터 필드가 모두 esc()를 거쳐 출력됨', () => {
    const fields = /\.(description|name|note|notes|cn|ccid|cph|caddr|phone|address|contact|product_name|pname|cust_id|display|delivery_address|order_date|payment_method|payment_status|date|uom|cat|receipt_path)\b/;
    const bad = [];
    let i = 0;
    while ((i = src.indexOf('${', i)) >= 0) {
      let d = 0, j = i + 1;
      for (; j < src.length; j++) { if (src[j] === '{') d++; else if (src[j] === '}') { d--; if (d === 0) break; } }
      const expr = src.slice(i + 2, j).trim();
      if (!expr.includes('`') && fields.test(expr) && !/^(esc|fC|fN|encodeURIComponent)\(/.test(expr) && !(/^row\(/.test(expr) && expr.includes('esc(')) && !/===|\?.*:/.test(expr))
        bad.push(`${src.slice(0, i).split('\n').length}: ${expr}`);
      i += 2;
    }
    assert(bad.length === 0, 'unescaped: ' + bad.slice(0, 5).join(' | '));
  });
});


describe('고객 ID 채번 (삭제한 번호 재사용 안 함)', () => {
  const svc = require('../electron/po-service');
  setupTestDB();
  it('첫 번호와 접두사', () => {
    assertEqual(svc.peekCustId(db, 'individual'), 'C-01', 'C');
    assertEqual(svc.peekCustId(db, 'business'), 'I-01', 'I');
  });
  it('연속 등록', () => {
    assertEqual(svc.addCustomer(db, { type: 'individual', name: 'A' }).custId, 'C-01', '1');
    assertEqual(svc.addCustomer(db, { type: 'individual', name: 'B' }).custId, 'C-02', '2');
    assertEqual(svc.addCustomer(db, { type: 'business', name: 'Biz' }).custId, 'I-01', 'biz');
  });
  it('마지막 고객을 지워도 같은 ID가 다시 생기지 않음', () => {
    db.prepare("DELETE FROM customers WHERE cust_id='C-02'").run();
    assertEqual(svc.peekCustId(db, 'individual'), 'C-03', 'peek');
    assertEqual(svc.addCustomer(db, { type: 'individual', name: 'C' }).custId, 'C-03', 'no reuse');
  });
  it('직접 넣은 큰 번호(샘플 데이터 등) 다음 번호 사용', () => {
    db.prepare("INSERT INTO customers (cust_id,type,name) VALUES ('C-15','individual','seed')").run();
    assertEqual(svc.addCustomer(db, { type: 'individual', name: 'D' }).custId, 'C-16', 'after seed');
  });
  it('100번 이후도 숫자 순서로 계산', () => {
    db.prepare("INSERT INTO customers (cust_id,type,name) VALUES ('C-99','individual','x')").run();
    assertEqual(svc.addCustomer(db, { type: 'individual', name: 'E' }).custId, 'C-100', '100');
    assertEqual(svc.addCustomer(db, { type: 'individual', name: 'F' }).custId, 'C-101', '101');
  });
  it('이름이 없으면 거부하고 번호도 소모하지 않음', () => {
    let failed = false; try { svc.addCustomer(db, { type: 'individual', name: ' ' }); } catch (e) { failed = true; }
    assert(failed, 'rejected'); assertEqual(svc.peekCustId(db, 'individual'), 'C-102', 'not consumed');
  });
});

describe('대시보드 Net Profit (세전 기준)', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'app.js'), 'utf8');
  const dash = src.slice(src.indexOf('// === OVERALL VIEW ==='), src.indexOf('// COMPANY INFO'));
  it('매출을 세금 제외 금액으로 집계', () => {
    const revLines = dash.split('\n').filter(l => l.includes('FROM purchase_orders') && /SUM\(total/.test(l));
    assert(revLines.length >= 2, 'found');
    for (const l of revLines) assert(l.includes('SUM(total-tax_hst)'), 'pre-tax: ' + l.slice(0, 70));
  });
  it('지출은 세금 제외 금액(amount)', () => assert(/SUM\(amount\),0\) as e FROM expenses/.test(dash), 'expense pre-tax'));
});

describe('차트 라이브러리 내장', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'src', 'index.html'), 'utf8');
  it('외부(CDN) 스크립트를 쓰지 않음', () => assert(!/<script[^>]+src="https?:/.test(html), 'no CDN'));
  it('내장 파일이 존재하고 의존성에 등록됨', () => {
    const m = html.match(/<script src="(\.\.\/node_modules\/chart\.js\/[^"]+)"/);
    assert(m, 'script tag');
    assert(fs.existsSync(path.join(__dirname, '..', 'src', m[1])), 'file exists');
    assert(require('../package.json').dependencies['chart.js'], 'dependency');
  });
});


describe('영수증 인식 결과 해석 (electron/receipt-ai.js)', () => {
  it('설정/초안 테이블 생성', () => {
    setupTestDB();
    const t = db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map(r => r.name);
    assert(t.includes('settings') && t.includes('expense_drafts'), 'tables');
  });
  const rai = require('../electron/receipt-ai');
  const mk = fields => ({ status: 'succeeded', analyzeResult: { documents: [{ docType: 'receipt.retailMeal', confidence: 0.98, fields }] } });
  const cur = n => ({ type: 'currency', valueCurrency: { amount: n, currencyCode: 'CAD' } });
  it('상호, 날짜, 세전, HST, 합계', () => {
    const p = rai.parseReceiptResult(mk({ MerchantName: { valueString: 'H Mart' }, TransactionDate: { valueDate: '2026-12-10' },
      Subtotal: cur(100), TotalTax: cur(13), Total: cur(113) }), '2026-12-12');
    assertEqual(p.merchant, 'H Mart', 'merchant'); assertEqual(p.date, '2026-12-10', 'date');
    assertEqual(p.subtotal, 100, 'sub'); assertEqual(p.tax, 13, 'tax'); assertEqual(p.hstRate, 13, 'rate'); assertEqual(p.warnings.length, 0, 'no warnings');
  });
  it('Subtotal이 없으면 Total - Tax', () => {
    const p = rai.parseReceiptResult(mk({ Total: cur(56.5), TotalTax: cur(6.5), TransactionDate: { valueDate: '2026-12-01' }, MerchantName: { valueString: 'Costco' } }));
    assertClose(p.subtotal, 50, 0.001, 'sub'); assertEqual(p.hstRate, 13, 'rate');
  });
  it('세금이 TaxDetails에만 있는 경우 합산', () => {
    const p = rai.parseReceiptResult(mk({ Total: cur(105), Subtotal: cur(100), MerchantName: { valueString: 'X' }, TransactionDate: { valueDate: '2026-12-01' },
      TaxDetails: { valueArray: [{ valueObject: { Amount: cur(5) } }] } }));
    assertEqual(p.tax, 5, 'tax'); assertEqual(p.hstRate, 5, 'GST 5%');
  });
  it('세금 정보가 없으면 경고', () => {
    const p = rai.parseReceiptResult(mk({ Total: cur(20), MerchantName: { valueString: 'Y' } }), '2026-12-12');
    assertEqual(p.subtotal, 20, 'total as subtotal'); assertEqual(p.tax, 0, 'no tax'); assertEqual(p.date, '2026-12-12', 'fallback date');
    assert(p.warnings.length >= 2, 'warnings');
  });
  it('금액 불일치 경고', () => {
    const p = rai.parseReceiptResult(mk({ Subtotal: cur(100), TotalTax: cur(13), Total: cur(120), MerchantName: { valueString: 'Z' }, TransactionDate: { valueDate: '2026-12-01' } }));
    assert(p.warnings.some(w => w.includes('맞지 않습니다')), 'mismatch');
  });
  it('영수증이 아니면 오류', () => {
    let failed = false; try { rai.parseReceiptResult({ analyzeResult: { documents: [] } }); } catch (e) { failed = true; }
    assert(failed, 'throws');
  });
  it('엔드포인트 검사', () => {
    assertEqual(rai.normalizeEndpoint('https://abc.cognitiveservices.azure.com/'), 'https://abc.cognitiveservices.azure.com', 'trim slash');
    let failed = false; try { rai.normalizeEndpoint('abc.com'); } catch (e) { failed = true; }
    assert(failed, 'reject');
  });
});


describe('영수증 품목 라인과 HST 배분', () => {
  const rai = require('../electron/receipt-ai');
  const cur = n => ({ valueCurrency: { amount: n } });
  const line = (content, desc, total, qty, price) => ({ content, valueObject: { Description: { valueString: desc }, TotalPrice: total != null ? cur(total) : undefined, Quantity: qty != null ? { valueNumber: qty } : undefined, Price: price != null ? cur(price) : undefined } });
  it('과세 표시(H)가 있으면 표시된 줄만 과세', () => {
    const it = rai.parseItems({ valueArray: [line('MILK 5.49', 'MILK', 5.49), line('TOWEL 12.99 H', 'TOWEL', 12.99)] }, true);
    assertEqual(it.length, 2, 'count'); assertEqual(it[0].taxable, false, 'milk'); assertEqual(it[1].taxable, true, 'towel');
  });
  it('표시가 없으면 세금 있는 영수증의 모든 줄을 과세', () => {
    const it = rai.parseItems({ valueArray: [line('A 10.00', 'A', 10), line('B 5.00', 'B', 5)] }, true);
    assert(it.every(i => i.taxable), 'all taxable');
    assert(rai.parseItems({ valueArray: [line('A', 'A', 10)] }, false).every(i => !i.taxable), 'no tax receipt');
  });
  it('TotalPrice가 없으면 단가 × 수량', () => {
    const it = rai.parseItems({ valueArray: [line('SOAP', 'SOAP', null, 2, 1.5)] }, true);
    assertEqual(it[0].amount, 3, 'amount'); assertEqual(it[0].unitPrice, 1.5, 'unit');
  });
  it('HST를 과세 줄 금액 비율로 나누고 합계를 맞춤', () => {
    const al = rai.allocateTax([{ amount: 5.49, taxable: false }, { amount: 12.99, taxable: true }, { amount: 3, taxable: true }], 2.79);
    assertEqual(al[0].hst, 0, 'exempt');
    assertClose(al[1].hst + al[2].hst, 2.79, 0.0001, 'sum equals receipt HST');
    assertClose(al[1].hst, 2.27, 0.001, 'proportional');
  });
  it('세 줄로 나눠도 반올림 합계가 정확', () => {
    const al = rai.allocateTax([{ amount: 1, taxable: true }, { amount: 1, taxable: true }, { amount: 1, taxable: true }], 1.00);
    assertClose(al.reduce((s, i) => s + i.hst, 0), 1.00, 0.0001, 'sum');
  });
  it('parseReceiptResult가 품목과 라인 합계 경고를 돌려줌', () => {
    const r = { analyzeResult: { documents: [{ fields: { MerchantName: { valueString: 'X' }, TransactionDate: { valueDate: '2026-12-01' },
      Subtotal: cur(20), TotalTax: cur(2.6), Total: cur(22.6), Items: { valueArray: [line('A 10 H', 'A', 10), line('B 5 H', 'B', 5)] } } }] } };
    const p = rai.parseReceiptResult(r);
    assertEqual(p.items.length, 2, 'items'); assert(p.warnings.some(w => w.includes('품목 라인 합계')), 'line sum warning');
  });
  it('면세 줄이 섞이면 세율을 과세 라인 기준으로 계산', () => {
    const r = { analyzeResult: { documents: [{ fields: { MerchantName: { valueString: 'X' }, TransactionDate: { valueDate: '2026-12-01' },
      Subtotal: cur(30), TotalTax: cur(1.3), Total: cur(31.3), Items: { valueArray: [line('MILK 20.00', 'MILK', 20), line('SOAP 10.00 H', 'SOAP', 10)] } } }] } };
    assertEqual(rai.parseReceiptResult(r).hstRate, 13, '13% on taxable lines (not 4.33%)');
  });
  it('expense_items 테이블과 Expense 삭제 시 함께 삭제', () => {
    setupTestDB(); db.pragma('foreign_keys = ON');
    const eid = db.prepare("INSERT INTO expenses (name,amount,date) VALUES ('식자재',15,'2026-12-01')").run().lastInsertRowid;
    db.prepare("INSERT INTO expense_items (expense_id,line_no,description,amount) VALUES (?,1,'A',10),(?,2,'B',5)").run(eid, eid);
    db.prepare('DELETE FROM expenses WHERE id=?').run(eid);
    assertEqual(db.prepare('SELECT COUNT(*) c FROM expense_items').get().c, 0, 'cascade');
  });
  it('이미 있던 expense_drafts에 items_json 열 추가', () => {
    const d = new Database(':memory:');
    d.exec("CREATE TABLE expense_drafts (id INTEGER PRIMARY KEY, file_rel TEXT NOT NULL, file_hash TEXT UNIQUE)");
    initSchema(d);
    assert(d.prepare('PRAGMA table_info(expense_drafts)').all().some(c => c.name === 'items_json'), 'column added');
    initSchema(d); // 두 번 실행해도 오류 없음
    d.close();
  });
});

// ============================================================
// RESULTS
// ============================================================
console.log(`\n${'='.repeat(50)}`);
console.log(`  RESULTS: ${_passed} passed, ${_failed} failed`);
console.log('='.repeat(50));

if (_errors.length > 0) {
  console.log('\nFailed tests:');
  for (const e of _errors) {
    console.log(`  ❌ ${e.test}: ${e.error}`);
  }
}

if (db) db.close();
process.exit(_failed > 0 ? 1 : 0);
