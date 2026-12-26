-- ============================================================
-- 나만의 경영박사: 김치 품목 등록
--
-- setup.sql을 먼저 실행한 뒤, Supabase의 SQL Editor에 붙여 넣고 Run을 누릅니다.
-- 이미 같은 이름의 제품이 있으면 건너뛰므로 여러 번 실행해도 중복되지 않습니다.
-- HST는 '미적용', 재고 단위는 kg입니다. 단가는 앱의 [제품 · 재고] → [단위별 단가표]에서 입력합니다.
-- 판매 단위(400g ~ 30lb)는 앱에 들어 있으며 주문할 때 선택합니다.
-- ============================================================
INSERT INTO catalog (name, price, unit, taxable)
SELECT v.name, 0, 'kg', 0
FROM (VALUES
  (1, '맛김치'),
  (2, '포기김치'),
  (3, '사과김치'),
  (4, '백김치'),
  (5, '파김치'),
  (6, '갓김치'),
  (7, '열무김치'),
  (8, '동치미'),
  (9, '동치미무'),
  (10, '오이소박이'),
  (11, '깍두기'),
  (12, '석박지'),
  (13, '겉절이'),
  (14, '유채겉절이'),
  (15, '총각김치'),
  (16, '절임배추')
) AS v(no, name)
WHERE NOT EXISTS (SELECT 1 FROM catalog c WHERE c.name = v.name)
ORDER BY v.no;

SELECT id AS "번호", name AS "제품", CASE WHEN taxable = 1 THEN '적용' ELSE '미적용' END AS "HST" FROM catalog ORDER BY id;
