-- ============================================================
-- 나만의 경영박사: 데이터 초기화 (시험용 기록을 지우고 새로 시작할 때만 사용)
--
-- 주의: 실행하면 되돌릴 수 없습니다. 먼저 컴퓨터 앱의 [백업 · 연결]에서 [지금 백업]을 누르세요.
--
-- 삭제되는 것: 주문, 주문 품목, 입금, 환불, 지출, 영수증 확인 대기, 재고 기록, 변경 기록
-- 유지되는 것: 제품 목록, 회사 정보, 로그인 계정, 연결 설정
-- 선택하는 것: 거래처 (아래 v_delete_customers)
--
-- 사용 방법
--   1. Supabase의 SQL Editor에 이 파일 전체를 붙여 넣습니다.
--   2. 아래 v_confirm의 따옴표 안에 초기화 라고 적습니다. 적지 않으면 아무것도 지우지 않고 멈춥니다.
--   3. 거래처도 지우려면 v_delete_customers를 TRUE로 바꿉니다.
--   4. Run을 누릅니다. 삭제 후 건수가 표로 나옵니다.
-- ============================================================
DO $$
DECLARE
  v_confirm TEXT := '';                    -- 예: '초기화'
  v_delete_customers BOOLEAN := FALSE;     -- 거래처도 지우려면 TRUE
BEGIN
  IF v_confirm <> '초기화' THEN
    RAISE EXCEPTION '삭제하지 않았습니다. 초기화하려면 v_confirm의 따옴표 안에 초기화 라고 적고 다시 실행하세요.';
  END IF;
  -- 번호도 1번부터 다시 시작합니다.
  TRUNCATE purchase_orders, po_items, payment_log, expenses, expense_items, expense_drafts, stock_moves RESTART IDENTITY;
  IF v_delete_customers THEN
    DELETE FROM customers;
    DELETE FROM id_counters WHERE prefix = 'C';
  END IF;
  -- 변경 기록은 마지막에 지웁니다. (위에서 거래처를 지운 기록까지 함께 정리)
  TRUNCATE audit_log RESTART IDENTITY;
END $$;

SELECT (SELECT count(*) FROM purchase_orders) AS "주문", (SELECT count(*) FROM payment_log) AS "입금", (SELECT count(*) FROM expenses) AS "지출",
       (SELECT count(*) FROM stock_moves) AS "재고 기록", (SELECT count(*) FROM customers) AS "거래처", (SELECT count(*) FROM catalog) AS "제품";
