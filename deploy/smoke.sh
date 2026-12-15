#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")/.."
project="namko-smoke-$$-$RANDOM"
export NAMKO_TEST_IMAGE="namko:$project"
compose=(docker compose -p "$project" -f deploy/truenas.yaml -f deploy/smoke.yaml)
docker compose -f deploy/truenas.yaml config --quiet
docker build -f deploy/Dockerfile -t "$NAMKO_TEST_IMAGE" dist
cleanup() {
  "${compose[@]}" down --timeout 5
  docker image rm "$NAMKO_TEST_IMAGE" >/dev/null
}
trap cleanup EXIT
"${compose[@]}" up --wait --wait-timeout 45
container=$("${compose[@]}" ps -q namko)
test "$(docker inspect --format '{{.State.Health.Status}}' "$container")" = healthy
origin="http://$("${compose[@]}" port namko 8080)"
curl -fsS "$origin/api/health" |
  bun -e 'const body = await Bun.stdin.json(); if (body.service !== "namko" || body.status !== "ok") process.exit(1)'
curl -fsS "$origin/" | cmp - dist/public/web/index.html
for page in /app/ /app/plan "/app/auth/android?state=s"; do
  curl -fsS "$origin$page" | cmp - dist/public/app/index.html
done
curl -fsS "$origin/app/manifest.webmanifest" | cmp - dist/public/app/manifest.webmanifest
for pair in "/ web/uk.html" "/app/plan app/uk.html" "/app/manifest.webmanifest app/uk.webmanifest"; do
  read -r path file <<< "$pair"
  curl -fsS -H 'Accept-Language: en, cs;q=0.4, uk-UA;q=0.8' "$origin$path" | cmp - "dist/public/$file"
done
curl -fsS -H 'Accept-Language: uk' -b 'namko-locale=cs' "$origin/" | cmp - dist/public/web/index.html
for page in / /app/; do
  asset=$(curl -fsS "$origin$page" | grep -oE 'src="/[^"]+\.js"' | head -1 | cut -d'"' -f2)
  curl -fsS "$origin$asset" -o /dev/null
done
for path in /app/metadata.json /app/missing.js /api/mobile/releases/latest; do
  test "$(curl -sS -o /dev/null -w '%{http_code}' "$origin$path")" = 404
done
curl -fsS "$origin/namko.svg" | cmp - assets/namko.svg
test "$(curl -sS -o /dev/null -w '%{http_code}' "$origin/api/ready")" = 404
bun scripts/household-journey.mjs "$origin"
bun test ./scripts/pwa-upgrade.test.mjs
