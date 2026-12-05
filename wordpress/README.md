# 로컬 WordPress 게시 환경

서강대학교 영문 뉴스 목록을 참고한 최소 WordPress 테마입니다. 붉은 상단 영역, 썸네일·제목·요약·게시일 목록, 기사 상세, 검색과 페이지 이동을 제공합니다. 기사 작성·수정·이미지 관리는 WordPress 기본 관리자에서 수행합니다. 별도 프론트엔드 빌드나 유료 플러그인은 필요하지 않습니다.

## 테마 실행

> 저장소 루트에서 `docker compose up -d --build`로 전체를 실행하면 아래 설치·`setup.php`·앱 비밀번호 발급을 `wordpress-setup` 컨테이너(`scripts/docker-setup.sh`)가 자동으로 처리합니다. 이 절의 수동 절차는 개발 환경용입니다.

저장소 루트 `.env`의 `WP_DB_*` 설정을 준비하고 Docker Desktop을 실행합니다. 처음에는 `.env.example`을 복사해 로컬 값으로 설정하세요. 기존 `.env`는 유지합니다.

```powershell
docker compose up -d wordpress
```

최초 설치라면 `http://localhost:8080/wp-admin/install.php`에서 사이트·관리자 계정을 설정합니다. 설치된 사이트에는 다음 명령으로 테마를 적용합니다.

```powershell
docker compose exec -T wordpress php /opt/sogang/setup.php
```

목록은 `http://localhost:8080/`, 관리는 `http://localhost:8080/wp-admin/`에서 확인합니다. `theme` 디렉터리가 컨테이너에 읽기 전용으로 연결되므로 소스를 수정한 후 브라우저를 새로고침하면 반영됩니다. `setup.php`는 테마·사이트 이름·시간대·목록 설정을 적용하며 기존 글과 계정은 삭제하지 않습니다. 다른 PC에서도 테마 소스와 이 명령으로 같은 화면을 구성할 수 있습니다. DB·업로드 파일과 계정은 Docker 볼륨에 별도로 저장됩니다.

## 게시 백엔드 연결

게시 전용 WordPress 계정의 프로필에서 앱 비밀번호를 생성하고 `backend/.env`에 설정합니다. 일반 로그인 비밀번호와 앱 비밀번호는 다릅니다. 다음 값은 예시이며 실제 비밀번호는 Git에 올리지 않습니다.

```dotenv
PUBLISHING_ENABLED=true
WP_BASE_URL=http://localhost:8080
WP_USERNAME=your_publisher
WP_APP_PASSWORD="your application password"
```

Node.js 26.13.1에서 검증했습니다. 백엔드 폴더에서 실행합니다.

```powershell
cd backend
npm ci
npm run prisma:generate
npm run db:deploy
npm run start:dev
```

로컬 시험에서는 루프백 HTTP를 사용하며, 외부 WordPress에 연결할 때는 HTTPS가 필요합니다. 고유주소 설정이 기본값이어도 호출되도록 WordPress REST API의 `?rest_route=` 경로를 사용합니다.

## 게시 API

| API | 동작 |
| --- | --- |
| `POST /api/articles/:id/publish` | 승인된 기사 게시 작업 등록. 202 응답 |
| `GET /api/articles/:id/publication` | 진행 단계·이미지 건수·게시 주소·오류 조회 |
| `POST /api/articles/:id/publication/reconcile` | 결과 불명 작업을 WordPress와 대조. 확인되면 완료 또는 기존 초안으로 재개 |

게시 요청 본문은 필요하지 않습니다. `:id`는 수집 DB의 기사 UUID입니다. 이 로컬 테스트 API에는 사용자 로그인·권한 관리가 아직 없으므로 현재 구성대로 루프백에서 사용합니다.

번역 담당자는 기존 `contentBlocks[].textEn`, `images[].captionEn`에 **HTML이 아닌 일반 영문 텍스트**를 저장합니다. 블록 ID·순서·이미지 연결을 유지하고, 검토 완료 후 기사 상태를 `APPROVED`로 전환하는 것이 연결 계약입니다. 원문 캡션이 있는 이미지는 영문 캡션도 필요합니다. 번역·검토·승인 화면과 API는 `backend/src/review/README.md`를 참고하세요.

게시기는 승인 시점의 내용을 작업에 복사해 사용합니다. 로컬 이미지 검증 → WordPress 초안 → 이미지 업로드 → 본문·대표 이미지 → 공개 순으로 실행합니다. WordPress의 `date_gmt`에는 한국어 원문 등록일인 `Article.publishedAt`을 지정하고 응답 날짜도 확인합니다. `Publication.publishedAt`은 확인된 원문 기준 게시일, `Publication.completedAt`은 실제 처리 완료 시각입니다. 재시도에도 작업에 저장한 원문 날짜를 유지합니다. 글은 WordPress에 업로드한 이미지를 사용하므로 수집 서버의 이미지 URL에 의존하지 않습니다.

원문 날짜가 없거나 잘못되었거나 미래이면 오늘 날짜로 대체하지 않고 게시를 거절합니다. 검토 화면에서 원문 게시일을 수정하면 번역 내용은 보존하고 승인을 해제합니다. 다시 검사 완료한 뒤 게시하세요. 원격 글·이미지가 이미 생성된 작업의 날짜는 바로 변경할 수 없으며 먼저 게시 결과를 확인해야 합니다. WordPress가 다른 날짜를 반환하면 결과 확인 상태로 남기고 관리자에게 날짜 대조·수정을 요청합니다.

## 실패와 재시도

기사 분류는 `NEWS → sogang-news`, `PEOPLE → sogang-people`, `RESEARCH → research-highlights`로 연결합니다. `setup.php`가 없는 카테고리를 준비하고 게시기는 정확한 슬러그로 ID를 조회해 작업 스냅샷에 고정합니다. 카테고리 연결이 없으면 원격 글을 만들기 전에 거절합니다. WordPress 응답의 분류도 확인하며 불일치하면 결과 확인 상태로 유지합니다. 목록의 All News·Sogang News·Sogang People·Research Highlights 탭은 원문 게시일 기준 최신순으로 표시하고 분류 내 검색과 페이지 이동을 유지합니다.

기존 **로컬** 게시물의 분류만 복원하려면 백엔드의 DB 마이그레이션·원문 분류 복원과 WordPress `setup.php`를 적용한 뒤 실행합니다. 첫 명령은 조회만 하며 두 번째는 확인한 기존 글의 카테고리를 수정합니다. 날짜와 본문이 보존되는지도 검사하고 새 글을 만들지 않습니다. 원격 운영 WordPress는 이 보조 스크립트의 대상이 아닙니다.

```powershell
node scripts/backfill-wordpress-categories.mjs
node scripts/backfill-wordpress-categories.mjs --apply
```

작업은 DB에 저장되고 서버가 1초마다 대기 작업을 처리합니다. 동일 기사에 대한 요청은 기존 작업을 반환하며, 실행권과 유효기간을 DB에서 관리해 여러 서버가 같은 작업을 처리하지 않게 합니다.

- `FAILED` / 기사 `UPLOAD_FAILED`: 명확한 실패. 같은 게시 요청으로 기존 초안·업로드한 이미지를 재사용합니다.
- `UNKNOWN` / 기사 `UPLOAD_UNKNOWN`: 타임아웃·연결 단절·실행 중단 등으로 성공 여부를 모르는 상태. `reconcile`로 결과부터 확인합니다. 중단된 실행은 실행권 만료 후 이 상태가 됩니다.
- WordPress 글·이미지가 조회되지 않아 결과를 확정할 수 없다면 자동으로 새 글·이미지를 만들지 않습니다. WordPress 관리자와 작업 기록을 확인해야 합니다.
- 게시 시도 후 내용을 바꾸거나 WordPress 대상 주소를 바꿨다면 자동 재시도하지 않습니다. 기존 원격 초안·이미지와 작업 기록을 확인해 정리하는 운영 절차가 필요합니다.

이미 공개된 글의 수정·재게시, 예약·대량 게시, 여러 게시 대상 관리는 현재 범위에 포함하지 않습니다.

## 검증

백엔드에서 실행합니다.

```powershell
npm run build
npm run lint
npm test
npm run verify:publication
```

`verify:publication`은 **로컬 WordPress**와 DB의 데이터베이스 생성 권한을 사용하는 통합 검증입니다. 별도 PostgreSQL DB와 임시 저장소에 영문·승인 상태의 테스트 기사를 준비해 실제 게시·이미지·중복 요청·상태 복구를 검사합니다. 기존 개발 기사 데이터는 바꾸지 않고 검증용 DB·저장소와 이 실행이 만든 WordPress 글·이미지는 정리합니다. 실행 전에 WordPress와 올바른 앱 비밀번호가 준비되어 있어야 합니다.

샘플 글을 남겨 테마에서 확인하려면 다음을 사용합니다.

```powershell
npm run verify:publication -- --keep-post
```

결과 파일은 Git에서 제외된 `backend/work/publication-verification-result.json`에 저장됩니다. 샘플 글은 테스트 콘텐츠임을 본문과 제목에 표시합니다.
