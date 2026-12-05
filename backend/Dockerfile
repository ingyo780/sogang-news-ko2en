# 백엔드(NestJS) 실행 이미지. 저장소 루트에서 `docker compose up -d`로 실행합니다.
FROM node:26-slim

# Prisma 엔진이 OpenSSL과 루트 인증서를 사용합니다.
RUN apt-get update \
  && apt-get install -y --no-install-recommends openssl ca-certificates \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund

COPY . .
# prisma.config.ts는 클라이언트 생성 단계에서도 DATABASE_URL을 읽습니다.
# 빌드에는 형식만 맞는 값을 쓰고, 실제 접속 정보는 compose가 실행 시 넣어 줍니다.
RUN DATABASE_URL=postgresql://build:build@localhost:5432/build npm run build

COPY docker-entrypoint.sh /usr/local/bin/sogang-backend-entrypoint
# Windows에서 CRLF로 저장돼도 실행되도록 줄바꿈을 정리합니다.
RUN sed -i 's/\r$//' /usr/local/bin/sogang-backend-entrypoint \
  && chmod +x /usr/local/bin/sogang-backend-entrypoint

ENV NODE_ENV=production \
  HOST=0.0.0.0 \
  PORT=3000 \
  STORAGE_ROOT=storage

EXPOSE 3000
ENTRYPOINT ["sogang-backend-entrypoint"]
CMD ["node", "dist/main.js"]
