# 기사 검증과 게시

프론트엔드 `/translate`에서 번역과 검증을 한 화면으로 진행합니다. 수집 화면에서 선택한 기사는 `/translate?ids=UUID,UUID&start=1`로 열며, 최초 번역이 필요한 기사부터 순서대로 번역합니다. `/articles/:id`와 `/review`의 기존 주소도 통합 화면으로 연결됩니다.

- 상단에서 기사 선택과 이전/다음 전환을 하고, 좌측 국문·우측 영문의 2열로 대조합니다. 국문과 영문은 각각 스크롤할 수 있습니다.
- **확인 필요**: 번역 때 AI와 직제기구표 점검이 표시한 항목을 해당 영문 문단·캡션 아래에 이유와 함께 보여 줍니다. 미확인 항목이 남은 문단은 주황 선으로 표시하며, 영문 머리의 "다음 위치" 버튼으로 미확인 위치로 이동합니다. 항목마다 확인 완료를 체크합니다.
- **직접 수정**: 영문 문구를 누르면 팝업으로 편집하며, 그 문단의 확인 필요 이유도 함께 보여 줍니다. 기사 전환 시 각 기사의 수정 내용을 화면에 보존합니다.
- **임시저장**: 영문 수정과 확인 완료 체크를 서버에 저장합니다. 미확인 항목이 남아 있으면 확인 필요, 없으면 검증 대기 상태가 되며 다시 접속해 이어서 작업할 수 있습니다.
- **검사 완료**: 영문이 빈 곳이 없고 확인 필요 항목을 모두 확인 완료하면 현재 버전을 승인합니다. 화면을 유지하며 다음 기사로 전환하거나 하단에서 게시할 수 있습니다. 수정 저장과 승인은 하나의 DB 트랜잭션입니다.
- **재번역**: 추가 지침을 입력합니다. 기존 규칙과 공식 부서명 용어집을 유지하며 원문을 재번역합니다. 성공한 결과만 교체하고 다시 검증 대기로 전환합니다. 실패 시 기존 번역을 보존합니다.

통합 화면 하단에서는 현재 기사 또는 작업 대상 전체 중 검증 완료된 기사를 게시합니다. 상단의 미리보기는 현재 영문·이미지·캡션을 표시하고 보기 설정에서 글자 크기·줄 간격을 변경합니다. `/publications`에서도 검증 완료 기사를 선택해 게시할 수 있으며 게시 중·게시 완료·실패/확인 필요 탭에서 기사별 결과와 게시 주소를 확인합니다. 알려진 실패는 게시 재시도, 응답 유실 등으로 결과가 불확실하면 게시 결과 확인을 사용합니다.

## 실행

백엔드에서 `npm run db:deploy`로 마이그레이션을 적용하고 `npm run build`, `npm run start:prod`를 실행합니다. 프론트엔드에서는 `npm run dev`를 실행합니다.

게시하려면 `backend/.env`의 `PUBLISHING_ENABLED=true`와 `WP_BASE_URL`, `WP_USERNAME`, `WP_APP_PASSWORD`가 필요합니다. API 키와 WordPress 비밀번호는 브라우저에 전달하지 않습니다. 실제 운영 홈페이지 게시 전 해당 홈페이지와의 연동 설정이 필요합니다.

## API

| API                                            | 동작                                                         |
| ---------------------------------------------- | ------------------------------------------------------------ |
| `GET /api/articles?status=IN_REVIEW`           | 검증 대기 목록. 기존 `after`, `limit` 커서 페이지네이션 사용 |
| `POST /api/articles/:id/approve`               | 현재 버전 승인 또는 수정 후 승인                             |
| `POST /api/articles/:id/draft`                 | 수정 내용과 확인 항목을 검증 대기 상태로 임시저장            |
| `POST /api/articles/:id/translate`             | 추가 지침을 적용한 번역/재번역                               |
| `POST /api/articles/:id/publish`               | 승인한 버전으로 게시 작업 시작                               |
| `GET /api/articles/:id/publication`            | 기사별 게시 진행·결과 조회                                   |
| `POST /api/articles/:id/publication/reconcile` | 불확실한 원격 게시 결과 확인                                 |

승인 요청 예시:

```json
{
  "expectedUpdatedAt": "2026-12-03T12:00:00.000Z",
  "blocks": [{ "id": "paragraph-id", "textEn": "Edited paragraph." }],
  "captions": [{ "imageId": "image-id", "captionEn": "Edited caption." }],
  "reviewChecks": ["text:paragraph-id", "image:image-id"],
  "resolvedIssues": ["확인 필요 항목 UUID"]
}
```

수정이 없으면 `blocks`와 `captions`를 생략합니다. 통합 화면은 확인한 텍스트를 `text:블록ID`, 이미지·캡션을 `image:이미지ID` 형태의 `reviewChecks`로 전송합니다. `reviewChecks`는 저장만 하며 승인 조건이 아닙니다.

번역 때 저장된 확인 필요 항목(`reviewIssues`)은 `resolvedIssues`에 확인 완료한 항목 ID **전체**를 보내 저장합니다. 생략하면 저장된 상태를 유지합니다. 다른 기사의 항목 ID는 `400 REVIEW_ISSUE_INVALID`로 거절합니다. 확인 필요 항목이 하나라도 남아 있으면 승인과 게시를 `409 REVIEW_ISSUES_UNRESOLVED`로 거절합니다. 임시저장 후 상태는 남은 항목이 있으면 `NEEDS_CONFIRMATION`, 없으면 `IN_REVIEW`입니다. 단순 승인 API(`expectedUpdatedAt`만 전송)는 남은 확인 필요 항목이 없을 때만 승인됩니다. 기존 블록·이미지 ID에 대응하는 영문 문구만 수정할 수 있으며 번역이 누락된 제목·문단·원문이 있는 캡션은 승인할 수 없습니다. 오래된 화면이나 이미 처리 중인 기사에 대한 저장·승인은 `409`로 거절합니다. 기사 응답의 `contentVersion`, `reviewedVersion`, `reviewedAt`에 승인 버전과 시각을 기록하며 승인 후 편집·재번역은 차단합니다.

재번역 요청은 `{ "instructions": "Use short sentences.", "expectedUpdatedAt": "..." }`입니다. 지침은 최대 4,000자이며 성공한 번역의 `translationInstructions`에 기록합니다. 기존 무본문 최초 번역 요청도 지원합니다.

## 확인

`npm test`는 승인·수정·버전 충돌·추가 지침·재번역 실패 보존·게시 승인 경계를 검증합니다. `npm run verify:publication`은 별도 PostgreSQL DB와 저장소를 만들어 실제 HTTP 승인/수정 API와 로컬 WordPress 게시·이미지·캡션·중복 방지·응답 유실 복구를 확인합니다. 테스트 게시물과 미디어를 삭제하고 개발 기사 데이터가 바뀌지 않았는지도 확인합니다. 이 명령은 로컬 WordPress 설정이 필요합니다.
