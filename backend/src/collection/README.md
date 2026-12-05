# 기간 수집과 원문 분류

`NEWS`(게시판 143), `PEOPLE`(610), `RESEARCH`(58)를 원문의 `configPkId`에서 판별합니다. 기사 DB의 `sourceBoardId`는 원문 게시판, `category`는 검토·게시 분류입니다. 알 수 없는 분류는 `UNKNOWN`으로 보관하고 게시를 차단합니다. 분류를 수정하면 번역은 보존하며 버전 갱신·승인 해제 후 다시 검토합니다. 원격 게시 자원이 생성된 기사의 분류는 바로 변경하지 않습니다.

## 실행과 기존 데이터

원문 편집기에 남은 `file:` 이미지 태그는 `LOCAL_IMAGE_REFERENCE_SKIPPED` 경고와 함께 제외하고, 정상 업로드 이미지·캡션·본문은 계속 추출합니다. 작성자의 로컬 파일에 접근하거나 내려받지 않습니다. 다른 비지원 주소나 실제 업로드 이미지의 다운로드 실패는 기존대로 오류 처리합니다. 경고와 원문 HTML은 수집 원문 기록에 보관합니다.

백엔드에서 `npm run db:deploy`로 스키마를 적용합니다. 이 명령은 `scripts/backfill-categories.mjs`도 실행합니다. 보관된 원문 JSON과 기사 URL이 일치할 때만 분류를 복원하며 본문·번역·상태·검토 버전·`updatedAt`은 변경하지 않습니다. 자료가 없거나 잘못된 기사는 `UNKNOWN`으로 유지하고 검토 화면에서 확인합니다.

## 공개 목록

사이트가 사용하는 공개 GET `/api/api/v1/mainKo/BbsData/boardList`에 `bbsConfigFk`, `pageNum`, `pageSize=100`을 전달합니다. 이 경로·게시판·페이지 범위만 네트워크 허용 목록에 추가하며 인증·관리자 API는 사용하지 않습니다. 응답의 게시판·기사 ID·날짜·페이지 구조를 검증하고 제목 HTML을 일반 텍스트로 변환합니다.

기간은 한국 시간의 시작일 00:00 이상, 종료일 다음 날 00:00 미만입니다. 원문 등록일을 사용하며 고정글·날짜 변경 때문에 누락되지 않도록 모든 목록 페이지를 확인합니다. 날짜가 없는 항목은 실패·확인 필요 목록에 남기고 자동 추출하지 않습니다. 결과는 조회 당시 원문 상태에 따라 달라질 수 있습니다. 추출 후 상세 기사의 게시일과 분류도 다시 대조합니다.

## API

| API | 동작 |
| --- | --- |
| `POST /api/collection/batches` | `{requestId: UUID, startDate: YYYY-MM-DD, endDate: YYYY-MM-DD, autoCollect: true}`. 전체 분류 조회·추출 작업 등록, 202. `categories` 생략 시 전체 분류. 기존 수동 API는 `autoCollect` 생략 시 조회 후 READY에서 대기 |
| `GET /api/collection/batches` | 최근 20개 작업 |
| `GET /api/collection/batches/:id?limit=30&after=원문ID` | 상태·전체 건수·기사별 결과·현재 저장 상태. 최대 100건, `nextCursor` 제공 |
| `POST /api/collection/batches/:id/start` | `{}`는 전체 대기 대상, `{sourceIds: [...]}`는 선택 대상 추출, 202 |
| `POST /api/collection/batches/:id/cancel` | 처리 중인 기사를 마친 후 중단 |
| `POST /api/collection/batches/:id/retry` | 미완료 목록 조회 또는 실패·남은 추출 재개, 202 |
| `PATCH /api/articles/:id/category` | `{category: NEWS/PEOPLE/RESEARCH, expectedUpdatedAt: ISO}`. 분류 수정·승인 해제 |

기사 목록과 수집 이력의 `category` 필터는 `status`와 함께 사용하며 `UNKNOWN`도 조회할 수 있습니다. 동일 `requestId`와 조건은 기존 작업을 반환하고 다른 조건이면 409입니다. 추출이 끝나도 번역·게시를 자동 실행하지 않습니다. 선택 제외는 `SKIPPED`로 보존하고 반복 추출은 같은 URL의 저장 기사를 재사용합니다. 완료된 항목은 재시도하지 않습니다. 날짜 불명·분류 충돌은 자동 재시도에서 제외하고 확인을 안내합니다.

## 진행과 복구

`CollectionBatch`와 `CollectionBatchItem`에 진행을 보관합니다. 수집 화면은 `autoCollect: true`로 요청해 `DISCOVERING → COLLECTING → COMPLETED/PARTIAL`을 자동 진행합니다. 기존 수동 API는 `READY` 선택 단계를 유지합니다. 오류는 `FAILED`, 사용자 중단은 `CANCELLED`입니다. 페이지 결과와 다음 페이지 위치는 한 트랜잭션으로 저장합니다. 서버가 1초마다 작업을 처리하며 180초 실행권과 15초 갱신을 사용합니다. 만료되면 새 실행이 이어받고 저장된 기사를 재사용합니다. 진행 변경 시 소유자를 확인하고 DB 행을 잠가 이전 실행의 쓰기를 차단합니다.

브라우저는 현재 작업 ID·기간을 보관하고 다시 열면 서버에서 진행을 조회합니다. 화면은 시작일·종료일과 수집 버튼, 진행·실패 정보만 표시합니다. 완료되면 모든 결과 페이지를 읽어 성공 기사를 작업 목록에 중복 없이 자동 추가·선택합니다. 목록 복원과 검증 화면 전달에도 100건 제한을 두지 않습니다. 전체 결과는 DB 수집 이력에 남습니다.

## 검증

`npm test`는 날짜·목록 응답·허용 경로를 검사합니다. `npm run verify:multi`는 별도 로컬 PostgreSQL DB와 공개 목록 형태의 테스트 응답으로 실제 HTTP 요청, 중복 등록, 페이지 이동, 신규/DB 재사용, 부분 실패, 재개, 실행권 복구, 분류 수정 충돌을 확인합니다. 유료 번역·WordPress 게시를 실행하지 않고 테스트 DB·저장소를 정리합니다. `npm run verify:publication`은 별도 DB와 로컬 WordPress에서 게시 분류·원문 날짜·중복 방지를 확인한 뒤 테스트 게시물을 정리합니다.
