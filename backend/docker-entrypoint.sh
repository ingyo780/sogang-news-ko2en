#!/bin/sh
# 컨테이너 시작 순서: 암호화 키 준비 → 게시용 앱 비밀번호 읽기 → 원문 사이트 인증서 보완 → DB 마이그레이션 → 서버 실행
set -eu

case "${STORAGE_ROOT:-storage}" in
  /*) storage_dir="${STORAGE_ROOT}" ;;
  *) storage_dir="/app/${STORAGE_ROOT:-storage}" ;;
esac

# 1. 번역 API 키 암호화 키
# 운영 모드는 TRANSLATION_ENCRYPTION_KEY가 필요합니다. 비어 있으면 저장소 폴더의
# .secrets/translation.key(개발 모드와 같은 파일)를 만들거나 읽어서 사용합니다.
# 이 파일을 잃으면 저장된 API 키를 풀 수 없으므로 DB와 함께 백업해야 합니다.
if [ -z "${TRANSLATION_ENCRYPTION_KEY:-}" ]; then
  key_file="${storage_dir}/.secrets/translation.key"
  mkdir -p "$(dirname "$key_file")"
  chmod 700 "$(dirname "$key_file")"
  if [ ! -s "$key_file" ]; then
    node -e "require('fs').writeFileSync(process.argv[1], require('crypto').randomBytes(32), { flag: 'wx', mode: 0o600 })" "$key_file"
    echo "[backend] 새 암호화 키를 만들었습니다: ${key_file}"
  fi
  TRANSLATION_ENCRYPTION_KEY="$(node -e "const k = require('fs').readFileSync(process.argv[1]); if (k.length !== 32) { console.error('translation.key must be 32 bytes'); process.exit(1); } process.stdout.write(k.toString('base64'))" "$key_file")"
  export TRANSLATION_ENCRYPTION_KEY
fi

# 2. WordPress 게시용 앱 비밀번호
# wordpress-setup 컨테이너가 발급해 공유 볼륨에 저장한 값을 읽습니다.
if [ "${PUBLISHING_ENABLED:-false}" = "true" ] && [ -z "${WP_APP_PASSWORD:-}" ] && [ -n "${WP_APP_PASSWORD_FILE:-}" ]; then
  waited=0
  until [ -s "$WP_APP_PASSWORD_FILE" ]; do
    if [ "$waited" -ge 120 ]; then
      echo "[backend] 게시용 앱 비밀번호 파일이 없습니다: ${WP_APP_PASSWORD_FILE}" >&2
      echo "[backend] 'docker compose logs wordpress-setup'으로 WordPress 자동 설정 결과를 확인하세요." >&2
      exit 1
    fi
    sleep 2
    waited=$((waited + 2))
  done
  WP_APP_PASSWORD="$(cat "$WP_APP_PASSWORD_FILE")"
  export WP_APP_PASSWORD
fi

# 3. 원문 사이트 중간 인증서 보완
# www.sogang.ac.kr은 HTTPS 응답에 중간 인증서를 빠뜨려 보냅니다. Windows는 인증서의
# AIA 주소에서 중간 인증서를 자동으로 받아 확인하지만, 컨테이너의 Node.js는 그러지 않아
# 수집이 실패합니다(UNABLE_TO_VERIFY_LEAF_SIGNATURE). Windows와 같은 방식으로 중간
# 인증서를 받아, 신뢰하는 루트 인증서로 이어지는 것이 확인될 때만 NODE_EXTRA_CA_CERTS에
# 추가합니다. 인증서·호스트 이름 확인은 그대로 유지됩니다.
trusted_roots="${SOURCE_CA_ROOTS:-/etc/ssl/certs/ca-certificates.crt}"
work_dir="$(mktemp -d)"

download() {
  node -e "fetch(process.argv[1], { signal: AbortSignal.timeout(15000) }).then((r) => r.ok ? r.arrayBuffer() : Promise.reject(new Error('HTTP ' + r.status))).then((b) => require('fs').writeFileSync(process.argv[2], Buffer.from(b))).catch((e) => { console.error(e.message); process.exit(1); })" "$1" "$2"
}

# 인증서의 AIA(CA Issuers) 주소에서 발급자 인증서를 받아 PEM으로 저장합니다.
fetch_issuer() {
  issuer_url="$(openssl x509 -in "$1" -noout -ext authorityInfoAccess 2>/dev/null \
    | sed -n 's/.*CA Issuers - URI:\(.*\)/\1/p' | head -n 1 | tr -d '\r ')"
  [ -n "$issuer_url" ] || return 1
  download "$issuer_url" "$2.raw" || return 1
  openssl x509 -inform DER -in "$2.raw" -out "$2" 2>/dev/null \
    || openssl x509 -inform PEM -in "$2.raw" -out "$2" 2>/dev/null \
    || openssl pkcs7 -inform DER -in "$2.raw" -print_certs -out "$2" 2>/dev/null \
    || return 1
}

complete_chain() {
  host="$1"
  openssl s_client -connect "${host}:443" -servername "$host" </dev/null 2>/dev/null \
    | openssl x509 -out "$work_dir/leaf.pem" 2>/dev/null || return 1
  # 이미 확인되는 사이트는 그대로 둡니다.
  openssl verify -CAfile "$trusted_roots" "$work_dir/leaf.pem" >/dev/null 2>&1 && return 0
  : > "$work_dir/chain.pem"
  current="$work_dir/leaf.pem"
  for level in 1 2 3; do
    fetch_issuer "$current" "$work_dir/issuer-${level}.pem" || return 1
    cat "$work_dir/issuer-${level}.pem" >> "$work_dir/chain.pem"
    if openssl verify -CAfile "$trusted_roots" -untrusted "$work_dir/chain.pem" "$work_dir/leaf.pem" >/dev/null 2>&1; then
      cat "$work_dir/chain.pem" >> "$extra_ca_file"
      echo "[backend] ${host}: 빠진 중간 인증서를 받아 확인했습니다."
      return 0
    fi
    current="$work_dir/issuer-${level}.pem"
  done
  return 1
}

extra_ca_file="$work_dir/source-intermediates.pem"
: > "$extra_ca_file"
for host in ${SOURCE_TLS_HOSTS:-www.sogang.ac.kr}; do
  complete_chain "$host" \
    || echo "[backend] ${host}: 중간 인증서를 보완하지 못했습니다. 수집이 실패하면 네트워크를 확인한 뒤 'docker compose restart backend'를 실행하세요." >&2
done
if [ -s "$extra_ca_file" ]; then
  mkdir -p /tmp/sogang-ca
  cp "$extra_ca_file" /tmp/sogang-ca/source-intermediates.pem
  NODE_EXTRA_CA_CERTS=/tmp/sogang-ca/source-intermediates.pem
  export NODE_EXTRA_CA_CERTS
fi
rm -rf "$work_dir"

# 4. DB 스키마 적용(이미 적용된 마이그레이션은 건너뜀)과 기사 분류 복원
echo "[backend] DB 마이그레이션을 적용합니다."
npm run db:deploy

# 5. 서버 실행
echo "[backend] 서버를 시작합니다."
exec "$@"
