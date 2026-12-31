#!/bin/sh
# Usage: ./run.sh moving-out | same-person | one-family
# Runs one trial from scratch and removes everything it created. KEEP=1 leaves the lab running.
set -eu
cd "$(dirname "$0")"

export TRIAL="${1:?which trial? moving-out, same-person or one-family}"
[ -f "$TRIAL.mjs" ]

VERSION=5.1.1
SHA256=db126b4763bda3a3754fa2103232fc03ef1bf929cfeda35f2e9af39c875233b1
WORK=$(mktemp -d)
export PLUGIN_DIR="$WORK/plugin"
TRIAL_PASSWORD=$(openssl rand -hex 16)
export TRIAL_PASSWORD

cleanup() {
  [ -n "${KEEP:-}" ] || docker compose --profile trial down --volumes --timeout 5 >/dev/null 2>&1
  [ -n "${KEEP:-}" ] || rm -rf "$WORK"
}
trap cleanup EXIT

mkdir "$PLUGIN_DIR"
ZIP=".cache/sso-authentication_$VERSION.zip"
mkdir -p .cache
[ -f "$ZIP" ] || curl -fsSL -o "$ZIP" \
  "https://github.com/K0lin/jellyfin-plugin-sso/releases/download/v$VERSION/sso-authentication_$VERSION.zip"
echo "$SHA256  $ZIP" | shasum -a 256 -c - >/dev/null || { echo "Wrong checksum: delete trials/$ZIP and try again" >&2; exit 1; }
unzip -q "$ZIP" -d "$PLUGIN_DIR"

if [ "$TRIAL" = one-family ]; then
  [ -d ../node_modules/oidc-provider ] || { echo "Run npm ci --ignore-scripts first" >&2; exit 1; }
  export COMPOSE_FILE=one-family.yml CERT_DIR="$WORK/cert"
  mkdir "$CERT_DIR"
  openssl req -x509 -newkey rsa:2048 -nodes -days 2 -subj /CN=lab.test -addext subjectAltName=DNS:id.test,DNS:films.test \
    -keyout "$CERT_DIR/key.pem" -out "$CERT_DIR/cert.pem" 2>/dev/null
fi

docker compose --profile trial down --volumes --timeout 5 >/dev/null 2>&1
docker compose up -d --quiet-pull
[ "$TRIAL" = one-family ] || for library in shared private; do
  docker compose exec -T jellyfin sh -c "mkdir -p '/media/$library/Film $library (2020)' &&
    /usr/lib/jellyfin-ffmpeg/ffmpeg -loglevel error -f lavfi -i testsrc=duration=5:size=320x240:rate=10 -c:v libx264 \
    '/media/$library/Film $library (2020)/Film $library (2020).mkv'"
done
docker compose run --rm --use-aliases -T trial
