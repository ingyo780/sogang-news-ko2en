# 담당자 화면(React) 이미지. 저장소 루트를 빌드 컨텍스트로 사용합니다.
# (화면 코드가 backend/src/review의 검토 규칙을 함께 가져다 쓰기 때문입니다.)

# 1단계: 화면 빌드
FROM node:26-slim AS build
WORKDIR /app/frontend
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY frontend/ ./
COPY backend/src /app/backend/src
# 타입 검사(tsc)는 백엔드의 Prisma 생성 타입까지 필요해 개발 PC에서 `npm run build`로 합니다.
# 이미지에서는 화면 파일만 만들면 되므로 Vite 빌드만 실행합니다.
RUN npx vite build

# 2단계: nginx로 화면 제공, /api·/uploads는 백엔드로 전달
FROM nginx:stable-alpine
COPY frontend/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/frontend/dist /usr/share/nginx/html
EXPOSE 80
