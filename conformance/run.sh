#!/bin/sh
# Usage: ./run.sh
# Runs the OpenID Foundation's sign-in tests from scratch and removes everything it created. KEEP=1 leaves it running.
set -eu
cd "$(dirname "$0")"

CERT_DIR=$(mktemp -d)
LAB_PASSWORD=$(openssl rand -hex 16)
export CERT_DIR LAB_PASSWORD

cleanup() {
  [ -n "${KEEP:-}" ] || docker compose --profile runner down --volumes --timeout 5 >/dev/null 2>&1
  [ -n "${KEEP:-}" ] || rm -rf "$CERT_DIR"
}
trap cleanup EXIT

openssl req -x509 -newkey rsa:2048 -nodes -days 2 -subj /CN=signin.test -addext subjectAltName=DNS:signin.test \
  -keyout "$CERT_DIR/key.pem" -out "$CERT_DIR/cert.pem" 2>/dev/null
chmod 644 "$CERT_DIR/key.pem"
chmod 755 "$CERT_DIR"

docker compose --profile runner down --volumes --timeout 5 >/dev/null 2>&1
docker compose up -d --quiet-pull
docker compose run --rm -T runner
