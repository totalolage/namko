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
curl -fsS "$origin/" | grep -q 'href="/api/health"'
curl -fsS "$origin/namko.svg" | cmp - assets/namko.svg
test "$(curl -sS -o /dev/null -w '%{http_code}' "$origin/api/ready")" = 404
