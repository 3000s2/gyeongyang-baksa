-- ============================================================
-- 나만의 경영박사: 예전 앱 DB 계정(app_desktop) 접속 차단
--
-- 모든 컴퓨터를 v6.5.0 이상으로 업데이트한 뒤에 한 번 실행하세요.
-- 실행하면 v6.4 이하의 컴퓨터 앱은 더 이상 접속하지 못합니다. (휴대폰 앱과 v6.5 이상은 영향이 없습니다)
-- 기록은 지워지지 않습니다.
-- ============================================================
DO $$
DECLARE t TEXT;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_desktop') THEN RETURN; END IF;
  ALTER ROLE app_desktop NOLOGIN PASSWORD NULL;
  REVOKE ALL ON ALL TABLES IN SCHEMA public FROM app_desktop;
  REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM app_desktop;
  REVOKE ALL ON ALL FUNCTIONS IN SCHEMA public FROM app_desktop;
  REVOKE ALL ON SCHEMA public FROM app_desktop;
  FOR t IN SELECT tablename FROM pg_policies WHERE schemaname = 'public' AND policyname = 'old_desktop' LOOP
    EXECUTE format('DROP POLICY old_desktop ON %I', t);
  END LOOP;
END $$;

SELECT CASE WHEN EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_desktop' AND rolcanlogin) THEN '아직 접속할 수 있습니다' ELSE '접속을 차단했습니다' END AS "예전 앱 계정";
