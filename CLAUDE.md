# 작업 규칙

이 저장소에서 코드를 수정할 때 아래 규칙을 따릅니다.

## 버전 자동 상향

코드를 바꾸는 작업을 할 때마다 버전을 올립니다. 사용자가 따로 요청하지 않아도 올립니다.

- 버그 수정만 있으면 patch: `npm run version:patch` (예: 4.7.0 → 4.7.1)
- 기능을 추가하거나 삭제하면 minor: `npm run version:minor` (예: 4.7.0 → 4.8.0)
- 한 번의 작업 안에서는 한 번만 올립니다.
- 스크립트(`scripts/bump-version.js`)가 package.json, package-lock.json, index.html, app.js 머리말, tests 머리말, bat 파일의 버전 표기를 함께 맞춥니다.
- 문서(`*.md`)만 바꾼 경우에는 올리지 않습니다.

## 남은 문제 목록

- `ISSUES.md`에는 아직 해결되지 않은 문제만 둡니다.
- 문제를 해결하면 해당 항목을 지우고 "해결 기록"에 날짜와 버전을 붙여 한 줄로 남깁니다.
- 새로 발견한 문제는 중요도와 함께 추가합니다.

## 코드 규칙

- 화면(`src/app.js`)에서 HTML에 넣는 사용자 데이터는 반드시 `esc()`를 거칩니다. `onclick` 같은 속성에는 숫자 id만 넘기고, 문자열은 `data-*` 속성에 넣어 읽습니다.
- 컴퓨터 앱은 DB에 직접 접속하지 않습니다. 로그인한 사용자의 권한(authenticated)으로 DB 함수 `app_sql`을 부르며, 요청 하나가 트랜잭션 하나입니다. 여러 단계로 저장하는 작업은 반드시 DB 함수(`save_po`, `save_expense` 등)로 만들고 `electron/po-service.js`에서 한 번 부릅니다.
- 화면이나 main에서 새 SQL 함수나 테이블을 쓰면 `supabase/setup.sql`의 `app_sql` 허용 목록(c_funcs, c_tables)에도 넣습니다. (테스트가 화면의 모든 SQL을 확인)
- 화면에서 confirm()/alert()는 그대로 써도 됩니다. app.js 첫 부분에서 Electron 대화상자로 바꿔 줍니다. (Windows 입력칸 먹통 문제 방지)
- 매출 집계 쿼리에는 취소 주문을 제외하는 `ACT_PO` / `ACT_PO_A` 조건을 붙입니다.
- DB 스키마는 `supabase/setup.sql`에서 관리합니다. 여러 번 실행해도 안전해야 합니다. 새 테이블은 `CREATE TABLE IF NOT EXISTS`, 새 열은 `ALTER TABLE ... ADD COLUMN IF NOT EXISTS`로 추가하고, 새 테이블은 RLS 목록과 `electron/sync.js`의 `TABLES`에도 넣습니다.
- 화면(`src/app.js`)의 SQL은 Supabase(PostgreSQL)와 오프라인 백업(SQLite)에서 모두 실행됩니다. 두 DB에서 같은 뜻인 문법만 씁니다.
  - 월: `SUBSTR(date,1,7)`, 월 번호: `SUBSTR(date,6,2)` (`strftime` 금지)
  - 검색: `LOWER(col) LIKE LOWER(?)`
  - 새 id: `INSERT ... RETURNING id` (`lastInsertRowid` 없음)
  - `GROUP BY`에는 SELECT의 집계하지 않는 열을 모두 넣습니다.
  - `IFNULL`, `GROUP_CONCAT`, `INSERT OR ...`, `datetime()` 금지. `ROUND(x,2)`는 PostgreSQL에서 실수에 쓸 수 없습니다.
  - 테스트가 app.js의 모든 SQL을 두 DB에서 실제로 실행해 확인합니다.
- 화면에서 저장은 `apiRun()`, 조회는 `apiQuery()`를 씁니다. (실패하면 알림이나 연결 끊김 안내를 보여 줍니다)
- 금액 열은 `NUMERIC(12,2)`, 수량은 `NUMERIC(12,3)`, 단가는 `NUMERIC(12,4)`, 세율은 `NUMERIC(7,3)`을 씁니다. `DOUBLE PRECISION`은 위도와 경도에만 씁니다. (테스트가 확인)
- 화면 문구는 한국어로 씁니다. DB에 저장하는 값(결제 상태 `Paid`, 결제 방법 `CASH`, `E-transfer`, `Cheque` 등)은 영어 그대로 두고 `payL()`, `methodL()`로 바꿔서 보여 줍니다. 인보이스 PDF와 세금 보고서 엑셀은 거래처와 회계사를 위해 영어로 둡니다.
- 지출 항목은 `expenses.category`에 T2125 줄 번호로 저장합니다. 목록은 `src/app.js`와 `docs/core.js`의 `EXP_CATS`에 똑같이 들어 있습니다. (테스트가 같은지 확인)
- 가게 이름 비교 규칙(`normName`, `sameShop`, `makeSuggester`)은 `src/app.js`와 `docs/core.js`의 `NAME MATCH` 블록에 똑같이 있고, DB에는 `norm_name`, `same_shop`, `suggest_category`로 같은 규칙이 있습니다. 하나를 고치면 셋 다 고칩니다. (테스트가 확인)
- 입금(add_payment, delete_payment, pay_orders, recalc_payment), 새 주문(create_po), 거래처(add_customer, update_customer), 재고(add_stock, delete_stock_move, stock_sync_po), 배달 목록(delivery_orders, delivery_summary, unpaid_by_customer, order_form)은 `supabase/setup.sql`의 DB 함수가 처리합니다. 컴퓨터 앱(`electron/po-service.js`)과 휴대폰 앱(`docs/orders.js`)이 같은 함수를 부릅니다. 컴퓨터 앱의 주문 저장은 save_po, 지출 저장은 save_expense를 씁니다. JS의 calcTotals와 결과가 같은지 테스트가 확인합니다.
- 지운 항목 되돌리기와 완전 삭제는 DB 함수 `restore_deleted`, `purge_deleted`가 변경 기록으로 처리합니다. 새 테이블을 되돌릴 수 있게 하려면 audit 트리거 목록과 두 함수에 함께 넣습니다.
- 저장하는 화면 함수를 새로 만들면 `src/app.js` 맨 아래의 '두 번 누름 방지' 목록에 넣습니다. 금액 반올림은 `round2`/`r2`만 씁니다. (`Math.round(x*100)/100`은 DB와 1센트 어긋날 수 있음)
- 매출과 지출은 모든 화면에서 HST를 뺀 금액(`total-tax_hst`, `amount`)으로 보여 주고, HST는 '받은 HST'와 '낸 HST'로 따로 보여 줍니다. 앱은 공제액이나 납부액, 환급액을 계산하지 않습니다. (회계사가 계산. 테스트가 확인)
- 거래처 화면에는 이름, 전화, 주소, 노트만 둡니다. `customers.name`은 화면용 이름(같은 이름이면 'A', 'B', 'C'가 붙음), `base_name`은 원래 이름이며 인보이스에는 `base_name`을 씁니다. 이름은 반드시 add_customer와 update_customer로 저장합니다.
- 배달 목록(휴대폰)은 배달할 주문 전부를 배달 예정일 순서로 묶어 보여 줍니다. (`delivery_orders`의 'todo') 배달 완료를 누른 시각은 `delivered_at`에 남습니다.
- 환불은 `purchase_orders`의 `kind='refund'` 줄입니다. 수량과 금액이 마이너스라서 매출, HST, 입금 합계에서 저절로 빠집니다. 주문 건수를 셀 때는 환불을 빼고, 배달 목록에도 넣지 않습니다. 금액은 DB 함수 `refund_po`만 계산합니다. `payment_log.refund_id`가 있는 줄은 안 받은 돈에서 뺀 표시이며 실제로 오간 돈이 아닙니다.
- HST는 품목의 `po_items.taxable`을 따릅니다. 새 주문은 제품(`catalog.taxable`)의 설정을 복사하므로, 제품 설정을 바꿔도 지난 주문은 그대로입니다. DB의 `hst_of`, `calcTotals`, `calcPOTotal`, `orderPreview`의 결과가 같아야 합니다.
- 목록은 반드시 페이지로 나눕니다. 컴퓨터는 `renderPager`(이미 불러온 목록은 `pageOf`), 휴대폰은 `docs/core.js`의 `pageOf`, `pagerHtml`을 씁니다.
- 화면 용어: 미수금(받을 돈), 잔액(주문의 남은 돈), 현재고, 출고 예정, 생산 필요, 생산 입고, 재고 실사 조정, 특이사항(거래처 노트), 매출 HST, 매입 HST, 매입 환불, HST 적용/미적용. 새 화면도 이 용어와 '-하시겠습니까?', '-하세요' 문체를 씁니다. 구어체는 쓰지 않습니다.
- 판매 단위는 `UNITS`(src/app.js, docs/core.js)이고 단가는 `catalog.prices`(JSON 글자)입니다. `po_items.product_name`에는 '맛김치 1kg'처럼 단위까지 적고, `po_items.stock_qty`(트리거가 계산, kg)로 재고를 셉니다. 화면에서는 '단위' 대신 '무게'라고 씁니다.
- 재고는 무게별 개수(`stock_moves.unit`, `unit_qty`)로 세고 `qty`는 kg로 환산한 값입니다. 배달하면 같은 무게에서 먼저 빼고, 모자라면 무게 미지정 재고에서 뺍니다. 부족 계산은 `STOCK MATH` 블록(src/app.js, docs/core.js가 똑같아야 함)에 있습니다.
- `connection.json`, `docs/connection.json`은 사용자가 `npm run connect`로 만드는 파일입니다. 전달하는 압축 파일에 넣거나 지우지 않습니다.
- 만들 수량은 현황의 '이번에 만들 것'에서만 계산해 보여 주고, 주문 입력 화면에는 재고 안내를 넣지 않습니다. (사용자 결정)
- 휴대폰의 주문 수정은 DB 함수 update_po를 씁니다. 금액 규칙은 create_po, calcTotals와 같아야 합니다. (테스트가 확인)
- 거래처 노트는 새 주문에서 거래처를 고를 때 알림으로 띄웁니다. 인보이스에는 넣지 않습니다.
- 재고는 판매 제품(`catalog`)의 재고만 다룹니다. `stock_moves`의 합이 만들어 둔 수량이고, 배달 완료로 바뀌면 트리거가 재고에서 뺍니다. (0 아래로는 내려가지 않음) 예전 원재료 테이블(`materials`, `material_db`)은 화면에서 쓰지 않습니다.
- 화면 디자인: IBM Plex Sans KR(앱 안에 포함), 색은 `src/style.css`와 `docs/index.html`의 `:root` 변수를 쓰고 이모지는 쓰지 않습니다. 금액은 `fC()`로 표시합니다. (예: $1,234.50, −$38.98)
- 주문이 있는 거래처는 지우지 않고 숨깁니다(`customers.active = 0`). 새 주문의 거래처 검색은 `active=1`만 보여 줍니다.
- Supabase의 secret 키(service_role)는 앱에 절대 넣지 않습니다. 컴퓨터 앱과 휴대폰 앱 모두 Project URL, publishable 키, 사용자 로그인만 씁니다. DB 비밀번호를 받는 기능을 다시 넣지 않습니다.

## 확인

- 수정 후 `npm test`를 실행하고 모두 통과해야 합니다. (`npm test`는 Electron의 Node로, `npm run test:node`는 일반 node로 실행합니다. better-sqlite3 13은 N-API 미리 빌드 파일을 쓰므로 둘 다 됩니다. 테스트는 PGlite로 supabase/setup.sql을 실행해서 검사합니다.)
- Electron은 지원 중인 최신 주 버전(현재 45)을 유지합니다. 네이티브 모듈을 다시 빌드하지 않으므로(npmRebuild: false) N-API 미리 빌드 파일이 있는 라이브러리만 씁니다. 개발에는 Node.js 22.12 이상이 필요합니다.
- 화면 코드(`src/app.js`)의 함수는 가능하면 테스트에서 소스를 직접 읽어 실행하는 방식으로 검사합니다.

## 서버 함수와 휴대폰 앱

- 영수증 해석 코드는 `electron/receipt-ai.js`와 `supabase/functions/analyze-receipt/index.ts`의 `SHARED PARSE START`~`END` 부분에 똑같이 들어 있습니다. 한쪽을 고치면 다른 쪽에 그대로 복사합니다. (테스트가 같은지 확인)
- 휴대폰 앱은 `docs/`(GitHub Pages)입니다. 계산 함수는 `docs/core.js`에 두고 테스트에서 직접 불러 검사합니다.
- `docs/app.js`가 불러오는 supabase-js 버전은 package.json의 버전과 같아야 합니다. (테스트가 확인)
- 서버 함수는 사용자의 로그인 토큰으로만 DB와 저장소에 접근합니다. secret 키를 쓰지 않습니다.

## 동시 사용

- PO, Expense, 거래처, 제품에는 `row_version`이 있습니다. 수정 창은 열 때 읽은 번호를 `editVer`에 두고, 저장할 때 같이 보내서 다른 사람이 먼저 바꿨으면 거부합니다. 새 수정 화면을 만들면 같은 방식을 따릅니다.
- 실시간 반영은 `src/app.js`의 `PAGE_TABLES`(화면 → 지켜볼 테이블, 새로 고침 함수)로 정합니다. 새 화면을 추가하면 여기에도 넣습니다.
