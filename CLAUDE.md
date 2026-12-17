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
- 여러 단계로 저장해야 하는 작업은 `electron/po-service.js`처럼 main 프로세스에서 한 트랜잭션으로 처리합니다.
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
- Supabase의 secret 키(service_role)는 앱에 절대 넣지 않습니다. 컴퓨터 앱은 `app_desktop` DB 계정과 publishable 키 + 사용자 로그인만 씁니다.

## 확인

- 수정 후 `npm test`를 실행하고 모두 통과해야 합니다. (`npm test`는 Electron의 Node로, `npm run test:node`는 일반 node로 실행합니다. better-sqlite3가 어느 쪽용으로 빌드되어 있는지에 따라 고릅니다. 테스트는 PGlite로 supabase/setup.sql을 실행해서 검사합니다.)
- 화면 코드(`src/app.js`)의 함수는 가능하면 테스트에서 소스를 직접 읽어 실행하는 방식으로 검사합니다.

## 서버 함수와 휴대폰 앱

- 영수증 해석 코드는 `electron/receipt-ai.js`와 `supabase/functions/analyze-receipt/index.ts`의 `SHARED PARSE START`~`END` 부분에 똑같이 들어 있습니다. 한쪽을 고치면 다른 쪽에 그대로 복사합니다. (테스트가 같은지 확인)
- 휴대폰 앱은 `docs/`(GitHub Pages)입니다. 계산 함수는 `docs/core.js`에 두고 테스트에서 직접 불러 검사합니다.
- `docs/app.js`가 불러오는 supabase-js 버전은 package.json의 버전과 같아야 합니다. (테스트가 확인)
- 서버 함수는 사용자의 로그인 토큰으로만 DB와 저장소에 접근합니다. secret 키를 쓰지 않습니다.
