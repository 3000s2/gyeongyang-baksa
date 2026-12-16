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
- 매출 집계 쿼리에는 취소 주문을 제외하는 `ACT_PO` / `ACT_PO_A` 조건을 붙입니다.
- DB 스키마는 `electron/db-schema.js`에서 관리합니다. 사용 중인 DB가 있으므로, 새 테이블은 CREATE TABLE IF NOT EXISTS로, 기존 테이블의 새 열은 `addColumnIfMissing()`으로 추가합니다.

## 확인

- 수정 후 `npm test`를 실행하고 모두 통과해야 합니다. (`npm test`는 Electron의 Node로, `npm run test:node`는 일반 node로 실행합니다. better-sqlite3가 어느 쪽용으로 빌드되어 있는지에 따라 고릅니다.)
- 화면 코드(`src/app.js`)의 함수는 가능하면 테스트에서 소스를 직접 읽어 실행하는 방식으로 검사합니다.
