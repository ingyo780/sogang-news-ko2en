# 서강대 기사 영문화 에이전트

서강대학교 국문 기사를 수집해 AI로 영문 번역하고, 담당자가 검토·승인한 기사만 시험용 홈페이지(WordPress)에 게시하는 웹 서비스입니다.

## 실행 방법 (담당자용)

준비물은 **Docker Desktop**(Windows·Mac) 또는 **Docker Engine**(Linux) 하나입니다. Node.js 등은 설치하지 않아도 됩니다.

### 1. 소스코드 받기

```powershell
git clone https://github.com/ingyo780/sogang-news-ko2en.git
cd sogang-news-ko2en
```

Git이 없다면 GitHub에서 **Code → Download ZIP**으로 받아 압축을 풀어도 됩니다.

### 2. 설정 파일 만들기

`.env.example`을 복사해 같은 폴더에 `.env`로 저장하고, `replace_with_...`로 표시된 비밀번호를 바꿉니다. 비밀번호는 영문·숫자만 사용하세요.

```powershell
copy .env.example .env
notepad .env
```

### 3. 실행

Docker Desktop을 켠 뒤 실행합니다. 처음에는 이미지를 내려받고 빌드하느라 몇 분 걸립니다.

```powershell
docker compose up -d --build
```

다음 화면이 열리면 준비가 끝난 것입니다.

| 주소 | 내용 |
| --- | --- |
| http://localhost:5173 | 담당자 화면 (`.env`의 `ADMIN_INITIAL_ID` / `ADMIN_INITIAL_PASSWORD`로 로그인) |
| http://localhost:8080 | 시험용 영문 뉴스 홈페이지 |
| http://localhost:8080/wp-admin | 홈페이지 관리자 (`.env`의 `WP_ADMIN_USER` / `WP_ADMIN_PASSWORD`) |

처음 실행할 때 WordPress 설치, 서강 뉴스룸 테마·분류 적용, 게시용 앱 비밀번호 발급, DB 구성이 자동으로 처리됩니다.

로그인 후 할 일은 두 가지입니다.

1. 화면 우측 상단 관리자 아이디 → **계정 설정**에서 비밀번호를 바꿉니다.
2. **기사 수집** 화면 오른쪽 '번역 API 설정'에서 GPT·Gemini·Claude 중 하나의 API 키를 연결합니다.

### 자주 쓰는 명령

| 하려는 일 | 명령 |
| --- | --- |
| 상태 보기 | `docker compose ps` |
| 끄기 (데이터 유지) | `docker compose down` |
| 다시 켜기 | `docker compose up -d` |
| 새 버전 반영 | `git pull` 후 `docker compose up -d --build` |
| 서버 로그 보기 | `docker compose logs -f backend` |
| 홈페이지 자동 설정 로그 | `docker compose logs wordpress-setup` |
| DB 백업 | `docker compose exec -T db pg_dump -U sogang_dev sogang_news > backup.sql` |

`docker compose down -v`는 DB와 홈페이지 데이터까지 지우므로 사용하지 마세요.

### 백업 대상

- **DB**: 위 백업 명령으로 저장합니다.
- **`backend/storage` 폴더**: 수집한 이미지·원문 기록과 API 키 암호화 키(`.secrets/translation.key`)가 들어 있습니다. 이 키를 잃으면 저장된 API 키를 다시 연결해야 합니다.

### 문제가 생겼을 때

| 증상 | 확인할 것 |
| --- | --- |
| `... is required` 오류 | `.env` 파일이 없거나 해당 항목이 비어 있습니다. |
| 화면이 열리지 않음 | `docker compose ps`에서 `backend`가 `healthy`인지, `docker compose logs backend`에 오류가 있는지 확인합니다. |
| `wordpress-setup`이 실패함 | 이미 설치된 WordPress라면 `.env`의 `WP_ADMIN_USER`가 기존 관리자 아이디와 같은지 확인합니다. |
| 포트 사용 중 오류 | `.env`의 `APP_PORT`·`WP_PORT`·`POSTGRES_PORT`를 비어 있는 번호로 바꿉니다. |
| 로그인이 안 됨 | 주소를 `127.0.0.1`이 아닌 `localhost`로 열었는지 확인합니다. |

화면 사용법과 오류 메시지별 대처는 서비스 소개자료의 담당자용 운영 매뉴얼을 참고하세요.

## 개발 환경

DB와 시험용 홈페이지만 Docker로 띄우고, 서버·화면은 Node.js(26.13.1에서 검증)로 실행합니다. 이 경우 `backend/.env`가 필요합니다(`backend/.env.example` 참고). 최상위 `.env`에는 `.env.example`의 `WP_ADMIN_*` 항목도 있어야 compose가 실행됩니다. 개발 모드와 Docker 실행은 같은 DB 볼륨과 `backend/storage` 폴더를 함께 씁니다.

```powershell
docker compose up -d db wordpress
cd backend; npm ci; npm run db:deploy; npm run start:dev
cd frontend; npm ci; npm run dev
```

전체를 Docker로 실행 중이면 화면 포트(5173)가 겹치므로 `docker compose stop frontend backend` 후 개발 서버를 켭니다.

모듈별 설명은 `backend/src/*/README.md`, `frontend/README.md`, `wordpress/README.md`에 있습니다.
