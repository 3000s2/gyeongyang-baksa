// DB 스키마 생성 (main.js와 tests가 함께 사용합니다)
// 새 테이블은 CREATE TABLE IF NOT EXISTS로 만듭니다.
// 이미 있는 테이블에 열을 추가할 때는 아래 addColumnIfMissing()을 씁니다. (사용 중인 DB가 있으므로)

function addColumnIfMissing(db, table, column, def) {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all().map(c => c.name);
  if (!cols.includes(column)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${def}`);
}

function initSchema(db) {
  db.exec(`
  CREATE TABLE IF NOT EXISTS company_info (
    id INTEGER PRIMARY KEY CHECK(id=1),
    name TEXT DEFAULT '',
    address TEXT DEFAULT '',
    contact TEXT DEFAULT '',
    notes TEXT DEFAULT '',
    tax_gst REAL DEFAULT 0,
    tax_pst REAL DEFAULT 0,
    tax_hst REAL DEFAULT 0,
    gmap_api_key TEXT DEFAULT '',
    store_address TEXT DEFAULT '',
    store_lat REAL DEFAULT 0,
    store_lng REAL DEFAULT 0
  );
  INSERT OR IGNORE INTO company_info (id) VALUES (1);

  -- Raw material names (dropdown list)
  CREATE TABLE IF NOT EXISTS material_db (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL UNIQUE
  );

  -- Raw materials inventory
  CREATE TABLE IF NOT EXISTS materials (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    material_db_id INTEGER,
    name TEXT NOT NULL,
    quantity REAL DEFAULT 0,
    uom TEXT DEFAULT 'Kg',
    alert_qty REAL DEFAULT 0,
    created_at TEXT DEFAULT (date('now','localtime')),
    FOREIGN KEY (material_db_id) REFERENCES material_db(id)
  );

  -- Customers (individual C-XX / business I-XX)
  CREATE TABLE IF NOT EXISTS customers (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    cust_id TEXT NOT NULL UNIQUE,
    type TEXT NOT NULL DEFAULT 'individual',
    name TEXT NOT NULL,
    phone TEXT DEFAULT '',
    address TEXT DEFAULT '',
    discount_rate REAL DEFAULT 0,
    lat REAL DEFAULT 0,
    lng REAL DEFAULT 0,
    created_at TEXT DEFAULT (date('now','localtime'))
  );

  -- 고객 ID 번호 기록. 삭제한 고객의 번호를 다시 쓰지 않도록, 지금까지 쓴 가장 큰 번호를 접두사(C, I)별로 남깁니다.
  CREATE TABLE IF NOT EXISTS id_counters (
    prefix TEXT PRIMARY KEY,
    last INTEGER NOT NULL DEFAULT 0
  );

  -- Product catalog
  CREATE TABLE IF NOT EXISTS catalog (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    price REAL DEFAULT 0,
    note TEXT DEFAULT '',
    created_at TEXT DEFAULT (date('now','localtime'))
  );

  -- Purchase orders (sales orders from customers)
  -- subtotal: 할인 전 품목 합계, total: 할인과 세금을 반영한 최종 금액
  CREATE TABLE IF NOT EXISTS purchase_orders (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    customer_id INTEGER,
    order_date TEXT NOT NULL,
    delivery_date TEXT DEFAULT '',
    discount REAL DEFAULT 0,
    discount_type TEXT DEFAULT '$',
    payment_method TEXT DEFAULT 'CASH',
    payment_status TEXT DEFAULT 'Unpaid',
    paid_amount REAL DEFAULT 0,
    invoice_date TEXT DEFAULT '',
    subtotal REAL DEFAULT 0,
    total REAL DEFAULT 0,
    note TEXT DEFAULT '',
    tax_gst REAL DEFAULT 0,
    tax_pst REAL DEFAULT 0,
    tax_hst REAL DEFAULT 0,
    tax_gst_rate REAL DEFAULT 0,
    tax_pst_rate REAL DEFAULT 0,
    tax_hst_rate REAL DEFAULT 0,
    order_status TEXT DEFAULT '',
    delivery_address TEXT DEFAULT '',
    delivered INTEGER DEFAULT 0,
    created_at TEXT DEFAULT (datetime('now','localtime')),
    FOREIGN KEY (customer_id) REFERENCES customers(id)
  );

  CREATE TABLE IF NOT EXISTS po_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    po_id INTEGER NOT NULL,
    catalog_id INTEGER,
    product_name TEXT DEFAULT '',
    qty INTEGER DEFAULT 1,
    price REAL DEFAULT 0,
    total REAL DEFAULT 0,
    FOREIGN KEY (po_id) REFERENCES purchase_orders(id) ON DELETE CASCADE,
    FOREIGN KEY (catalog_id) REFERENCES catalog(id)
  );

  -- Expenses. receipt_path: DB 폴더 기준 상대 경로를 '|'로 이어서 저장합니다. (예: receipts/20261212_HMart.jpg)
  CREATE TABLE IF NOT EXISTS expenses (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    amount REAL DEFAULT 0,
    date TEXT NOT NULL,
    note TEXT DEFAULT '',
    receipt_path TEXT DEFAULT '',
    tax_gst REAL DEFAULT 0,
    tax_pst REAL DEFAULT 0,
    tax_hst REAL DEFAULT 0,
    tax_gst_rate REAL DEFAULT 0,
    tax_pst_rate REAL DEFAULT 0,
    tax_hst_rate REAL DEFAULT 0,
    created_at TEXT DEFAULT (datetime('now','localtime'))
  );

  -- Payments for each PO
  CREATE TABLE IF NOT EXISTS payment_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    po_id INTEGER NOT NULL,
    amount REAL NOT NULL,
    date TEXT NOT NULL,
    note TEXT DEFAULT '',
    created_at TEXT DEFAULT (datetime('now','localtime')),
    FOREIGN KEY (po_id) REFERENCES purchase_orders(id) ON DELETE CASCADE
  );

  -- 앱 설정 (키-값). 예: Azure 엔드포인트/키, 월별 영수증 인식 사용량
  CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT DEFAULT ''
  );

  -- 영수증 자동 인식 결과 (저장 전 확인 대기). file_rel은 DB 폴더 기준 상대 경로입니다.
  CREATE TABLE IF NOT EXISTS expense_drafts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    file_rel TEXT NOT NULL,
    file_hash TEXT UNIQUE,
    source_name TEXT DEFAULT '',
    status TEXT DEFAULT 'pending',
    merchant TEXT DEFAULT '',
    name TEXT DEFAULT '',
    date TEXT DEFAULT '',
    subtotal REAL DEFAULT 0,
    tax REAL DEFAULT 0,
    total REAL DEFAULT 0,
    hst_rate REAL DEFAULT 0,
    warnings TEXT DEFAULT '',
    error TEXT DEFAULT '',
    expense_id INTEGER,
    items_json TEXT DEFAULT '',
    created_at TEXT DEFAULT (datetime('now','localtime'))
  );

  -- 영수증 품목 라인 (Expense 1건에 여러 줄). hst는 영수증 HST 총액을 과세 라인 금액 비율로 나눈 값입니다.
  CREATE TABLE IF NOT EXISTS expense_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    expense_id INTEGER NOT NULL,
    line_no INTEGER DEFAULT 0,
    description TEXT DEFAULT '',
    qty REAL DEFAULT 1,
    unit_price REAL DEFAULT 0,
    amount REAL DEFAULT 0,
    taxable INTEGER DEFAULT 1,
    hst REAL DEFAULT 0,
    FOREIGN KEY (expense_id) REFERENCES expenses(id) ON DELETE CASCADE
  );

  CREATE INDEX IF NOT EXISTS idx_po_date ON purchase_orders(order_date);
  CREATE INDEX IF NOT EXISTS idx_po_cust ON purchase_orders(customer_id);
  CREATE INDEX IF NOT EXISTS idx_po_items_po ON po_items(po_id);
  CREATE INDEX IF NOT EXISTS idx_po_status ON purchase_orders(order_status);
  CREATE INDEX IF NOT EXISTS idx_po_pay ON purchase_orders(payment_status);
  CREATE INDEX IF NOT EXISTS idx_po_delivered ON purchase_orders(delivered,order_date);
  CREATE INDEX IF NOT EXISTS idx_exp_date ON expenses(date);
  CREATE INDEX IF NOT EXISTS idx_exp_name ON expenses(name);
  CREATE INDEX IF NOT EXISTS idx_cust_type ON customers(type);
  CREATE INDEX IF NOT EXISTS idx_cust_name ON customers(name);
  CREATE INDEX IF NOT EXISTS idx_mat_alert ON materials(quantity, alert_qty);
  CREATE INDEX IF NOT EXISTS idx_mat_name ON materials(name);
  CREATE INDEX IF NOT EXISTS idx_paylog_po ON payment_log(po_id);
  CREATE INDEX IF NOT EXISTS idx_cat_name ON catalog(name);
  CREATE INDEX IF NOT EXISTS idx_expitems_exp ON expense_items(expense_id);
  `);

  // v4.12.0: 영수증 품목 라인 (이미 만들어진 DB용)
  addColumnIfMissing(db, 'expense_drafts', 'items_json', "TEXT DEFAULT ''");
}

module.exports = { initSchema, addColumnIfMissing };
