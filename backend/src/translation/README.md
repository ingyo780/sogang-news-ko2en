# 기사 번역

기존 기사 블록과 캡션을 OpenAI Responses API로 번역합니다. 직제기구표에서 기사에 등장하는 부서의 공식 영문명을 함께 전달합니다.

## 실행

새 의존성이 추가되었으므로 pull 후 백엔드에서 `npm ci`를 실행합니다. 키는 `backend/.env`에만 설정합니다.

```dotenv
OPENAI_API_KEY=your_api_key
OPENAI_MODEL=gpt-6.2-sol
```

설정 후 백엔드를 재시작하고 프론트엔드를 실행합니다. 새 PC에서의 DB 설정은 루트 `.env.example`, `backend/.env.example`을 참고합니다. 실제 번역은 OpenAI API 사용 비용이 발생합니다.

## API

| API | 응답 |
| --- | --- |
| `GET /api/translation/config` | `{ configured, model }`. 키 값은 포함하지 않음 |
| `POST /api/articles/:id/translate` | 번역 결과가 저장된 기사. 선택적으로 `{ instructions, expectedUpdatedAt }` 전달 |
| `GET /api/articles/:id` | 저장된 원문·영문·캡션 조회 |

성공하면 텍스트 블록의 `textEn`, 이미지의 `captionEn`을 하나의 트랜잭션으로 저장합니다. 모델은 항목마다 공식 영문명을 확인할 수 없는 조직명·직위·인명을 `issues`에 한국어 이유로 돌려줍니다. 서버는 원문에 나온 직제기구표 부서명의 공식 영문명이 번역문에 없으면 그 항목을 추가하고, 둘을 기사의 `reviewIssues`(`{ id, key: "text:블록ID" | "image:이미지ID", reason, resolved }`)로 함께 저장합니다. 확인 필요 항목이 있으면 상태를 `NEEDS_CONFIRMATION`, 없으면 `IN_REVIEW`로 변경합니다. 재번역하면 이전 확인 필요 항목은 새 결과로 바뀝니다. 원문·블록 순서·ID·이미지 연결·원문 등록일은 유지합니다. 게시 승인이나 공개는 자동으로 실행하지 않습니다.

모델 응답의 ID·형식·누락·중복을 검증합니다. 번역 대상 버전을 조건으로 상태를 변경하여 동일 요청과 변경된 기사 덮어쓰기를 방지합니다. API 오류와 저장 실패 시 자신이 시작한 번역 상태만 `TRANSLATION_FAILED`로 변경합니다. 실패한 재번역은 기존에 저장된 영문 결과를 보존합니다. 키 미설정은 기사 상태를 바꾸기 전에 거절합니다.

요청 제한 시간은 180초이며 SDK 자동 재시도는 하지 않습니다. 네트워크 응답이 끊긴 경우 재시도 전에 저장된 기사 상태와 결과를 먼저 확인합니다. 번역 도중 프로세스를 강제 종료하거나 DB가 계속 연결되지 않으면 상태가 `TRANSLATING`에 남을 수 있으며, 이 상태의 자동 복구 작업은 아직 구현하지 않았습니다.

## 검증

```powershell
npm test
npm run build
npm run lint
```

모의 응답 테스트는 API를 호출하지 않고 응답 검증·상태 변경·공식 영문 부서명 전달·DB 저장 실패 처리를 확인합니다.

로컬 백엔드를 실행한 뒤 실제 공개 기사 1건으로 확인하려면 다음을 실행합니다.

```powershell
npm run verify:translation:live
```

이 명령은 기본적으로 `https://www.sogang.ac.kr/ko/detail/551968` 기사를 가져온 뒤 실제 번역과 DB 저장·구조 보존을 확인합니다. 결과는 Git에서 제외된 `backend/work/translation-verification-result.json`에 저장합니다. 이미 번역된 기사라면 추가 API 비용을 피하도록 재번역을 생략합니다.

다른 기사는 `TRANSLATION_VERIFY_URL`, 다른 실행 포트는 `TRANSLATION_VERIFY_ORIGIN` 환경변수로 지정합니다. 결과는 프론트엔드의 `/articles/기사UUID`에서 확인할 수 있습니다.
