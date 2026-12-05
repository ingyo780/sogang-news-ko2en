# 게시와 검증 생략 자동 게시

기존 `POST /api/articles/:id/publish`는 검증 완료 버전과 모든 확인 항목의 확인을 요구합니다. 게시 스냅샷·원문 날짜·분류·이미지 검사와 중복 게시 방지는 두 모드에서 동일하게 적용합니다.

수집 화면의 **선택 기사 번역 및 즉시 게시 (검증 미실시)**는 별도 서버 작업을 등록합니다.

- `POST /api/automatic-publications`: `{requestId: UUID, articleIds: UUID[]}`, 202. 동일 요청은 기존 작업을 반환하며 같은 ID로 대상 변경은 409입니다. 한 요청에 최대 10,000건을 받습니다.
- `GET /api/automatic-publications/:id`: 기사별 `QUEUED`, `RUNNING`, `PUBLISHING`, `PUBLISHED`, `FAILED`, `UNKNOWN` 상태와 오류·게시 URL을 제공합니다.

서버는 DB에 대기 목록을 보관하고 필요한 기사만 번역한 뒤 `reviewMode: SKIPPED`로 게시를 등록합니다. 기존 번역은 재사용합니다. 미확인 항목을 해결 처리하거나 `reviewedAt`·`reviewedVersion`을 생성하지 않습니다. `Publication.reviewMode`와 게시 화면에 검증 미실시 사실을 표시합니다. 게시 필수 정보가 없거나 번역에 실패하면 해당 기사만 실패 처리합니다.

같은 기사의 진행 중인 자동 작업은 DB 부분 고유 인덱스로 중복 등록을 차단합니다. 대기 중 내용이 바뀌면 게시하지 않으며, 번역 후에도 최신 버전인지 검사합니다. 5분 실행권과 15초 갱신을 사용합니다. 실행이 중단되면 기존 게시 작업을 다시 조회하고, 결과가 불명확한 WordPress 요청은 새 글을 만들지 않고 `UNKNOWN`으로 남겨 기존 게시 결과 확인 절차로 연결합니다.

새로고침이나 화면 이동 후에도 서버 작업은 계속됩니다. 브라우저는 마지막 요청 ID로 진행 상황을 복구합니다. `PUBLISHING_ENABLED=false`이면 새 작업을 받지 않고 대기 작업의 번역·게시도 시작하지 않습니다.

작업 생성 시 해당 브라우저에서 선택한 공급자·모델·키 참조를 DB에 고정합니다. 설정을 바꾸어도 기존 작업은 최초 설정을 사용합니다. 키 만료·연결 해제·인증·잔액 오류 시 해당 기사는 `WAITING_CREDENTIALS`로 대기합니다. 이후 같은 작업에서 번역이 필요한 기사는 API를 다시 호출하지 않고 대기하며, 이미 번역된 기사는 계속 게시합니다. 진행 중인 게시 작업과 완료된 결과는 유지합니다. 유효한 번역 설정이 있는 브라우저에서 `POST /api/automatic-publications/:id/resume`을 호출하면 그 브라우저에 적용한 설정으로 대기 항목만 재개합니다. 작업을 시작한 브라우저가 아니어도 재개할 수 있으며, 이후 번역 비용은 재개한 브라우저의 키에 청구됩니다. `POST /api/automatic-publications/:id/cancel`은 아직 시작하지 않은 대기·재연결 대기 항목을 `AUTOMATIC_PUBLICATION_CANCELLED` 실패로 종료하여 해당 기사를 다시 자동 게시에 넣을 수 있게 합니다. 처리 중·게시 중인 항목은 그대로 완료합니다. 내용 버전 검사는 계속 적용되며 새로 수정한 기사를 덮어쓰지 않습니다.

로컬 개발 DB에는 `npx prisma migrate deploy`로 마이그레이션을 적용합니다. `npm run verify:automatic`은 별도 임시 PostgreSQL DB와 모의 LLM·WordPress 공급자를 사용해 HTTP 검증, 중복 등록 방지, 번역 재사용, 부분 실패, 검증 생략 기록, 결과 불명확·실행 중단 복구를 검사합니다. 실제 번역 비용과 WordPress 게시를 발생시키지 않습니다.
