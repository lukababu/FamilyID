#!/bin/sh
# Usage: ./run.sh [familyid | keycloak]
# Runs the OpenID Foundation's sign-in tests from scratch and removes everything it created. Without a name it tests
# both servers, one after the other. KEEP=1 leaves the lab running.
set -eu
cd "$(dirname "$0")"

[ -d ../node_modules/oidc-provider ] || { echo "Run npm ci --ignore-scripts first" >&2; exit 1; }
CERT_DIR=$(mktemp -d)
LAB_PASSWORD=$(openssl rand -hex 16)
export CERT_DIR LAB_PASSWORD

cleanup() {
  [ -n "${KEEP:-}" ] || docker compose --profile runner down --volumes --timeout 5 >/dev/null 2>&1
  [ -n "${KEEP:-}" ] || rm -rf "$CERT_DIR"
}
trap cleanup EXIT

openssl req -x509 -newkey rsa:2048 -nodes -days 2 -subj /CN=lab.test \
  -addext subjectAltName=DNS:signin.test,DNS:id.test,DNS:familyid,DNS:familyid-real \
  -keyout "$CERT_DIR/key.pem" -out "$CERT_DIR/cert.pem" 2>/dev/null
chmod 644 "$CERT_DIR/key.pem"
chmod 755 "$CERT_DIR"

docker compose --profile runner down --volumes --timeout 5 >/dev/null 2>&1
docker compose up -d --quiet-pull
failed=0
for SERVER in ${1:-familyid keycloak}; do
  export SERVER
  docker compose run --rm -T runner || { failed=1; docker compose logs --tail 40 "$SERVER"; }
done
exit $failed
