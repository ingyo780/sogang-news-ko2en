# 기사 번역

기사 블록과 캡션을 사용자가 선택한 GPT(OpenAI Responses API)·Gemini(Google GenerateContent API)·Claude(Anthropic Messages API)로 번역합니다. 요청·응답 변환만 서비스별로 분리하고 공식 용어집·명칭 통일·응답 검증·검토 정보·DB 저장은 공유합니다.

직제기구표의 `화학`, `수학`, `사학` 등 학문명은 학과·학부·전공 또는 동문 학번 등 소속 문맥이 있을 때만 부서명으로 검사합니다. `화학 정보`, `화학적 자극`, `박사학위` 같은 일반 표현에는 공식 부서명을 요구하지 않습니다. 기존 기사를 읽을 때도 자동 생성된 잘못된 항목과 연결 위치를 다시 검사하므로 재번역 없이 복구됩니다. 인명 등 별도 확인 항목과 확인 완료 상태는 유지합니다.

## 명칭 통일과 조직 약칭

새 번역·재번역은 모델 응답을 받은 뒤 같은 대상 ID의 정식 영문 표기를 결정해 제목·본문·캡션에 함께 적용합니다. 우선순위는 **사용자 확정 표기 → 공식 용어집 → 첫 정식 표기**입니다. 문장 전체를 치환하지 않고 연결된 이름 범위만 수정하므로 직함·소유격·다른 단어와 의도적인 영문 약칭은 유지합니다. 공식 표기가 없는 인명의 철자를 일치시키더라도 본인 표기 확인 항목은 남깁니다. 서로 다른 대상 ID로 구분된 동명이인은 합치지 않습니다.

`컴공/컴공과 → 컴퓨터공학`, `전자과 → 전자공학`, `기계과 → 기계공학`, `화생공/화공과 → 화공생명공학`, `국문과 → 국어국문학`과 학과·학부·전공 접미 및 띄어쓰기 차이는 소속 문맥에서 공식 명칭에 연결합니다. 다른 대학이 명시됐거나 일반 학문·연구 용어이면 강제로 적용하지 않습니다. 알 수 없는 기관을 이름의 단순 유사도만으로 통합하거나 영문명을 지어내지 않습니다. 조직 연결은 `reviewEntities.officialSource`에 보관해 저장 후 일괄 수정에서도 유지합니다.

명칭 통일은 추가 모델 요청 없이 서버에서 처리합니다. 모델·추론 설정과 기사 간 순차 실행 방식을 유지합니다.

## 실행

백엔드에서 `npm ci`와 `npx prisma migrate deploy`를 실행하고 서버를 재시작합니다. 수집 화면에서 서비스를 선택하고 해당 서비스의 키로 `키 확인·모델 불러오기`를 실행합니다. 모델 선택 후 `설정 적용`을 누르면 새 번역·재번역·자동 게시에 적용합니다. 키 확인은 모델 목록만 조회하므로 실제 생성 성공·잔액을 보장하지 않습니다.

로그인에는 HttpOnly·SameSite=Strict 쿠키를 사용하며 세션은 12시간 유지합니다. 번역 키는 관리자 계정에 연결해 AES-256-GCM으로 암호화하여 DB에 보관합니다. 로그아웃·다른 PC 접속·로그인 만료 후에도 키와 모델 설정은 유지되며 명시적으로 연결 해제할 때 폐기합니다. 키 원문은 설정 응답·기사·URL·브라우저 저장소·오류에 포함하지 않습니다. 서비스별 연결을 따로 보관하며 연결 해제 시 해당 계정의 해당 서비스 키를 모두 폐기합니다. 이미 요청한 번역은 마칠 수 있지만 남은 요청은 중단합니다.

운영 환경은 `TRANSLATION_ENCRYPTION_KEY`에 임의의 32바이트를 Base64로 인코딩한 값을 설정하고 HTTPS로 서비스해야 합니다. 개발 환경은 `STORAGE_ROOT/.secrets/translation.key`를 처음 연결할 때 생성합니다. DB와 별도로 보관하고 재시작·다중 인스턴스·복구 시 동일한 암호화 키를 유지하세요. 키를 바꾸면 기존 연결을 복호화할 수 없어 재연결해야 합니다. 운영 쿠키는 Secure 속성을 사용합니다.

`.env`의 공급자 키는 명시적으로 실행하는 실제 API 검증 스크립트에서만 사용하고 일반 번역 요청의 기본 키로 사용하지 않습니다.

```dotenv
OPENAI_API_KEY=your_api_key
OPENAI_MODEL=gpt-6.2-sol
GEMINI_API_KEY=your_gemini_api_key
ANTHROPIC_API_KEY=your_anthropic_api_key
```

새 PC에서의 DB 설정은 루트 `.env.example`, `backend/.env.example`을 참고합니다. 실제 번역 비용은 선택한 공급자 계정에 발생합니다. 공급자 간 자동 전환은 하지 않습니다. 지원 모델 목록은 `translation-provider.ts`에서 관리하며 공급자 모델 목록과 대조해 제공합니다. 목록에 있어도 실제 요청 권한·가용성은 생성 시 최종 확인합니다.

## API

| API | 응답 |
| --- | --- |
| `GET /api/translation/config` | 현재 관리자 계정의 `{configured, provider, model, credentialId, expiresAt, providers}`. 키 값은 포함하지 않음, no-store |
| `POST /api/translation/credentials` | `{provider: openai/gemini/claude, apiKey}`. 키 확인·지원 모델 조회, 계정에 암호화해 저장 |
| `PATCH /api/translation/config` | `{credentialId, model}`. 현재 관리자 계정 소유의 유효한 키·지원 모델만 적용 |
| `DELETE /api/translation/credentials/:provider` | 현재 관리자 계정에서 해당 서비스 연결 해제 |
| `POST /api/articles/:id/translate` | 저장된 기사. `{instructions?, expectedUpdatedAt?, translationCredentialId?, translationModel?}`. 키 참조와 모델은 함께 전달하며 생략 시 현재 설정 사용 |
| `GET /api/articles/:id` | 저장된 원문·영문·캡션 조회 |

성공하면 텍스트 블록의 `textEn`, 이미지의 `captionEn`과 검토 정보를 하나의 트랜잭션으로 저장합니다. 모델은 모든 명칭의 `entities`(기사 전체에서 공유하는 대상 ID, 종류, 원문 표현, 실제 번역 표현, 등장 순번, 정식명·약칭 구분)를 반환합니다. 불확실한 명칭의 이유는 최초 등장에만 제공하고 서버에서 대상별로 묶습니다. 동명이인은 별도 ID로 구분합니다. 비명칭 `issues`는 숫자·날짜·단위, 의미 누락·추가, 원문 모호성으로 구조화합니다. 원문과 번역의 구체적인 표현을 제시하며 문체 선호·일반 단어는 제외합니다.

서버는 직제기구표 공식 표기 누락과 동일 대상의 영문 불일치를 함께 검사합니다. 미확인 항목이 있으면 `NEEDS_CONFIRMATION`, 없으면 `IN_REVIEW`입니다. 명칭·등장 위치는 응답의 `reviewEntities`, 검토 항목은 `reviewIssues`로 제공합니다. 기존 DB JSON 컬럼에 버전이 있는 객체를 저장하므로 추가 마이그레이션은 없습니다. 재번역에는 이전 명칭 ID와 확정 표기를 전달하고 동일 명칭의 검토 ID·확인 상태를 유지합니다. 확정 표기와 충돌하면 같은 항목을 미확인으로 돌립니다. 일반 의미·숫자 경고는 새 번역을 다시 검토합니다. 원문·블록 순서·ID·이미지 연결·원문 등록일은 유지합니다. 게시 승인이나 공개는 자동으로 실행하지 않습니다.

모델 응답의 ID·형식·누락·중복을 검증합니다. 번역 대상 버전을 조건으로 상태를 변경하여 동일 요청과 변경된 기사 덮어쓰기를 방지합니다. API 오류와 저장 실패 시 자신이 시작한 번역 상태만 `TRANSLATION_FAILED`로 변경합니다. 실패한 재번역은 기존에 저장된 영문 결과를 보존합니다. 키 미설정과 빈 원문은 기사 상태를 바꾸기 전에 거절합니다.

응답 검증 오류는 실제 공급자 이름과 실패 항목에 맞는 안내를 반환합니다. `TRANSLATION_INVALID_RESPONSE` 응답의 `validationReason`은 `INVALID_JSON`, `INVALID_ITEMS`, `INVALID_ITEM`, `UNKNOWN_ITEM_ID`, `DUPLICATE_ITEM_ID`, `ENTITY_ARRAY_INVALID`, `ENTITY_SHAPE_INVALID`, `ENTITY_SOURCE_MISMATCH`, `ENTITY_OCCURRENCE_MISMATCH`, `ENTITY_SPAN_OVERLAP`, `ENTITY_IDENTITY_CONFLICT` 중 하나입니다. 프론트엔드의 접힌 오류 정보와 복사 내용에도 유지합니다. 서버 로그는 공급자·모델·고정 검증 코드·항목 순번만 기록하며 API 키·원문·모델 응답 원문을 남기지 않습니다. 이전 버전의 일반 오류 코드만으로 과거 실패 응답의 세부 원인을 복원할 수는 없습니다. 명칭 검증 조건은 유지하고 잘못된 명칭 연결을 저장하지 않습니다.

Gemini는 요청당 최대 6개 항목 또는 원문 1,800자 단위로 순차 번역합니다. 단일 문단은 ID·텍스트를 보존하도록 나누지 않습니다. 각 요청에 기사 전체 원문과 앞서 검증한 영문·명칭을 참조로 전달하고 현재 묶음의 ID와 항목 개수는 JSON 스키마로 제한합니다. 모든 묶음이 검증된 뒤 한 번에 저장합니다.

세 공급자 모두 응답 형식 오류, 번역 누락, 명칭 연결 오류가 발생하면 같은 모델에 기사 전체에서 최대 한 번 교정 요청합니다. 명칭 연결 오류에는 기존 응답도 함께 보내 정상 번역을 최대한 살립니다. 공급자가 출력 토큰 한도 도달을 알리면 여러 항목으로 이루어진 해당 묶음을 한 번만 둘로 나눕니다. 교정 또는 분할한 응답도 동일한 검증을 통과해야 하며 실패 시 기존 번역을 보존합니다. 추가 요청에는 공급자의 사용 한도와 과금 기준이 각각 적용됩니다.

공급자 요청당 제한 시간은 180초입니다. Gemini는 번역과 검토 정보 생성에 `thinkingConfig.thinkingLevel: LOW`를 명시합니다. Gemini의 명시적인 HTTP 500·502·503·504와 일시적인 429 요청 제한만 최대 2번 추가 시도하며, 지수 백오프·작은 무작위 지연과 공급자의 `Retry-After` 또는 `RetryInfo.retryDelay`를 따릅니다. 권고 대기가 60초를 넘거나 남은 요청 제한 시간에 들어가지 않으면 대기를 줄여 재요청하지 않고 오류를 반환합니다. HTTP 재시도와 대기는 같은 제한 시간을 공유합니다. 묶음 번역·응답 교정은 별도 요청이므로 기사 전체는 180초보다 오래 걸릴 수 있습니다. HTML 오류 페이지도 원래 HTTP 상태를 유지합니다. 인증·권한·모델·일일 할당량·잔액 오류와 응답 여부가 불분명한 네트워크 실패·시간 초과는 자동으로 재전송하지 않습니다. OpenAI SDK 자동 재시도는 하지 않습니다.

공급자의 일시적인 서버 오류는 `TRANSLATION_SERVICE_UNAVAILABLE`로 구분하여 API 키·잔액 오류와 다른 안내를 제공합니다. Gemini·Claude 요청 로그에는 공급자·모델(번역 요청 시)·HTTP 상태·시도 횟수·경과 시간과 응답에 포함된 토큰 수만 기록합니다. 원문·응답 본문·API 키는 기록하지 않습니다. 사용량 기록 실패는 로그에 남기고 번역 응답은 계속 처리합니다. 진행 중에는 30초마다 번역 상태를 갱신합니다. 5분 넘게 갱신되지 않은 번역은 서버 시작 시와 30초마다 점검해 `TRANSLATION_FAILED`로 전환하며 이전에 저장한 영문과 캡션은 유지합니다.

Gemini의 `PerDay`/일일 제한은 `TRANSLATION_DAILY_QUOTA_EXCEEDED`, 분당 제한은 `TRANSLATION_RATE_LIMITED`로 구분합니다. 일반 오류 문장의 "billing details" 안내만으로 잔액 소진으로 판단하지 않습니다. 일일 한도는 자동 재시도하지 않으며, 수동 일괄 번역과 자동 게시 작업은 후속 번역 요청을 멈춥니다. 수동 일괄 번역은 일시적인 서비스 장애·요청 제한도 중단하여 남은 기사 전체를 같은 오류로 실패시키지 않습니다. 이미 완료한 번역은 보존합니다.

## 검증

```powershell
npm test
npm run build
npm run lint
```

모의 응답 테스트는 API를 호출하지 않고 응답 검증·상태 변경·공식 영문 부서명 전달·DB 저장 실패 처리를 확인합니다.

`npm run verify:api-model`은 유료 호출 없이 별도 임시 DB·실제 HTTP로 계정 설정 공유·암호화·재시작 복구·자동 게시 재개를 확인합니다. `.env`에 `OPENAI_API_KEY`, `GEMINI_API_KEY`를 설정하고 `npm run verify:api-model:live`를 실행하면 각 서비스에 짧은 기사 1건(제목·본문·사진 설명)을 실제 번역하고 저장을 검증합니다. 개발 기사와 실제 게시물은 변경하지 않고 임시 DB·암호화 키 파일을 정리합니다. Claude는 별도 키 없이 모의 응답으로 검증합니다. 결과는 `backend/work/api-model-verification[-live].json`에 저장합니다.

실제 기사 여러 건을 별도 PostgreSQL DB에서 수집·이미지 다운로드·번역·저장까지 검증하려면 다음을 실행합니다. **실제 API 비용이 발생합니다.** 기본값은 뉴스·인물·연구 성과 및 기존 실패 사례를 포함한 기사 8건을 Gemini와 OpenAI로 각각 번역합니다. 개발 DB의 기사·이미지 불변성을 확인하고 임시 DB·파일을 정리하며 WordPress에는 게시하지 않습니다.

```powershell
npm run verify:articles:live
# 일부 기사만 재검증하거나 Gemini 재번역을 반복할 때:
npm run verify:articles:live -- --providers=gemini --ids=549681,551871 --repeat=2 --tag=gemini-repeat
```

결과와 원문·영문 대조 자료는 Git에서 제외된 `backend/work/live-articles-<tag>.json`에 저장합니다. `--repeat`는 1~3이며 매번 실제 번역 비용이 발생합니다. 실패 사례의 기존 번역 보존, 성공 사례의 모든 문단·캡션 번역 및 원문 구조·이미지·링크·게시일 보존을 확인합니다.

로컬 백엔드를 실행한 뒤 실제 공개 기사 1건으로 확인하려면 다음을 실행합니다.

```powershell
npm run verify:translation:live
```

이 명령은 기본적으로 `https://www.sogang.ac.kr/ko/detail/551968` 기사를 가져온 뒤 실제 번역과 DB 저장·구조 보존을 확인합니다. 결과는 Git에서 제외된 `backend/work/translation-verification-result.json`에 저장합니다. 이미 번역된 기사라면 추가 API 비용을 피하도록 재번역을 생략합니다.

다른 기사는 `TRANSLATION_VERIFY_URL`, 다른 실행 포트는 `TRANSLATION_VERIFY_ORIGIN` 환경변수로 지정합니다. 결과는 프론트엔드의 `/articles/기사UUID`에서 확인할 수 있습니다.

### Claude 가상 검증

```powershell
npm run verify:claude
```

Claude 키나 유료 API 호출 없이 실제 Nest HTTP 경로·번역 어댑터·공통 응답 검증·저장을 확인합니다. 로컬 Anthropic 형식의 HTTP 서버와 별도 PostgreSQL DB를 사용하며, 외부 HTTP 요청을 차단합니다. 개발 DB 기사·이미지 불변성을 확인하고 임시 DB·파일·서버를 정리합니다. 결과는 `backend/work/claude-verification.json`에 저장합니다.

모의 카탈로그의 Sonnet·Opus·Haiku 선택, 인증·버전 헤더, 모델 목록 페이지 처리, JSON 스키마 변환, 제목·부제·본문·캡션 저장, 명칭 오류 1회 교정, 개행·원문 구조·이미지·링크·게시일 보존을 검사합니다. 20가지 오류 상황에는 잘못된 JSON·항목 ID·명칭 연결, 번역 누락·잘림·거절, 인증·권한·모델·요청 제한·지출 한도·529 혼잡·503 장애, 서버·클라이언트 시간 초과·연결 실패가 포함됩니다. 모든 실패에서 기존 영문과 캡션 보존 및 재요청 횟수를 확인합니다.

Claude의 529 혼잡 응답은 `TRANSLATION_SERVICE_UNAVAILABLE`, `contract_spend_limit_reached`·`enforced_spend_limit_reached`는 `TRANSLATION_QUOTA_EXCEEDED`로 분류합니다. 후자는 일시적인 분당 요청 제한과 구분하여 후속 번역을 중단할 수 있습니다. `timeout_error`는 HTTP 500·504 모두 `TRANSLATION_TIMEOUT`으로 분류합니다. 공급자 인증·버전·구조화 응답 규격은 [Messages API](https://platform.claude.com/docs/en/api/messages/create), 오류 코드는 [API errors](https://platform.claude.com/docs/en/api/errors)를 기준으로 합니다.

이 검증은 모의 응답을 사용하므로 실제 키의 인증·모델 접근 권한·잔액·가용성과 Claude가 생성하는 번역 품질까지 입증하지는 않습니다.
