#!/bin/sh
# 시험용 WordPress 자동 설정 (compose의 wordpress-setup 컨테이너가 실행)
# 1) 최초 설치  2) 서강 뉴스룸 테마·분류 적용  3) 게시용 앱 비밀번호 발급
# 여러 번 실행해도 안전합니다. 이미 끝난 단계는 건너뜁니다.
set -eu

wp() { command wp --allow-root --path=/var/www/html "$@"; }

secret_dir=/run/sogang-secrets
password_file="${secret_dir}/wp-app-password"
uuid_file="${secret_dir}/wp-app-password.uuid"
app_name=sogang-newsroom-backend

# WordPress 컨테이너가 코어 파일과 wp-config.php를 준비할 때까지 기다립니다.
waited=0
until [ -f /var/www/html/wp-config.php ] && [ -f /var/www/html/wp-load.php ]; do
  if [ "$waited" -ge 180 ]; then
    echo "[wordpress-setup] WordPress 파일이 준비되지 않았습니다. 'docker compose logs wordpress'를 확인하세요." >&2
    exit 1
  fi
  sleep 2
  waited=$((waited + 2))
done

# 1. 최초 설치
if wp core is-installed >/dev/null 2>&1; then
  echo "[wordpress-setup] WordPress가 이미 설치되어 있습니다."
else
  echo "[wordpress-setup] WordPress를 설치합니다: ${WP_SITE_URL}"
  wp core install \
    --url="$WP_SITE_URL" \
    --title="Sogang Newsroom" \
    --admin_user="$WP_ADMIN_USER" \
    --admin_password="$WP_ADMIN_PASSWORD" \
    --admin_email="$WP_ADMIN_EMAIL" \
    --skip-email
fi

if ! wp user get "$WP_ADMIN_USER" --field=ID >/dev/null 2>&1; then
  echo "[wordpress-setup] WordPress에 '${WP_ADMIN_USER}' 사용자가 없습니다." >&2
  echo "[wordpress-setup] .env의 WP_ADMIN_USER를 기존 WordPress 관리자 아이디로 맞춰 주세요." >&2
  exit 1
fi

# 2. 테마·사이트 설정·분류(Sogang News, Sogang People, Research Highlights)
php /opt/sogang/setup.php

# 3. 게시용 앱 비밀번호
# 저장된 비밀번호가 아직 유효하면 그대로 둡니다. 실행 중인 백엔드가 쓰는 값이 바뀌지 않게 하기 위해서입니다.
mkdir -p "$secret_dir"
chmod 700 "$secret_dir"
if [ -s "$password_file" ] && [ -s "$uuid_file" ] \
  && wp user application-password exists "$WP_ADMIN_USER" "$(cat "$uuid_file")" >/dev/null 2>&1; then
  echo "[wordpress-setup] 기존 게시용 앱 비밀번호를 사용합니다."
else
  for old in $(wp user application-password list "$WP_ADMIN_USER" --name="$app_name" --field=uuid); do
    wp user application-password delete "$WP_ADMIN_USER" "$old" >/dev/null
  done
  password="$(wp user application-password create "$WP_ADMIN_USER" "$app_name" --porcelain)"
  uuid="$(wp user application-password list "$WP_ADMIN_USER" --name="$app_name" --field=uuid | head -n 1)"
  umask 077
  printf '%s' "$password" > "${password_file}.tmp"
  printf '%s' "$uuid" > "${uuid_file}.tmp"
  mv "${password_file}.tmp" "$password_file"
  mv "${uuid_file}.tmp" "$uuid_file"
  echo "[wordpress-setup] 게시용 앱 비밀번호를 새로 발급했습니다."
fi

# 4. 업로드 폴더 권한
# 이 컨테이너는 root로 실행되므로, 위 단계에서 만들어진 wp-content/uploads 하위 폴더가
# root 소유가 될 수 있습니다. 그러면 WordPress(www-data, UID 33)가 사진을 저장하지 못해
# 게시 중 이미지 업로드가 500 오류로 실패합니다. 매 실행마다 소유자를 되돌립니다.
uploads_dir=/var/www/html/wp-content/uploads
mkdir -p "$uploads_dir"
chown -R 33:33 "$uploads_dir"

echo "[wordpress-setup] 완료: ${WP_SITE_URL}"
