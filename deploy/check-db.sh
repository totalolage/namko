#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
project="namko-db-$$-$RANDOM"
export NAMKO_TEST_IMAGE="namko:$project"
export NAMKO_DB_PORT=0
export NAMKO_API_PORT=0
if [[ ${1:-} == --dev ]]; then
  export NAMKO_API_PORT=8080
fi
NAMKO_LOCAL_PASSWORD=$(openssl rand -hex 24)
export NAMKO_LOCAL_PASSWORD
compose=(docker compose -p "$project" -f deploy/local.yaml -f deploy/local-smoke.yaml)
docker build -f deploy/Dockerfile -t "$NAMKO_TEST_IMAGE" dist
cleanup() {
  "${compose[@]}" down -v --timeout 5
  docker image rm "$NAMKO_TEST_IMAGE" >/dev/null
}
trap cleanup EXIT
"${compose[@]}" up --wait --wait-timeout 60
origin="http://$("${compose[@]}" port namko 8080)"
test "$(curl -sS -o /dev/null -w '%{http_code}' "$origin/api/ready")" = 503
DATABASE_URL="postgres://namko:$NAMKO_LOCAL_PASSWORD@$("${compose[@]}" port db 5432)/namko"
export DATABASE_URL
bun run --cwd packages/db db:migrate
bun run --cwd packages/db db:migrate
test "$(curl -fsS "$origin/api/ready")" = ready
test "$(curl -sS -o /dev/null -w '%{http_code}' "$origin/api/household")" = 401
if [[ ${1:-} == --dev ]]; then
  echo "Disposable Namko API at $origin. Stop with Ctrl+C to discard this temporary database."
  env -u DATABASE_URL -u NAMKO_LOCAL_PASSWORD bun run --cwd apps/web dev --host 127.0.0.1 --strictPort
else
  # Exercise the bundled auth handler on the production read-only filesystem.
  compose+=(-f deploy/local-auth.yaml)
  "${compose[@]}" up --wait --wait-timeout 60 --no-deps namko
  origin="http://$("${compose[@]}" port namko 8080)"
  curl -fsS "$origin/api/auth/get-session" | bun -e 'if ((await Bun.stdin.json()) !== null) process.exit(1)'
  test "$(docker inspect --format '{{.State.Running}}' "$("${compose[@]}" ps -aq namko)")" = true
  # Household, sync and contention suites against real PostgreSQL. They empty the disposable database.
  NAMKO_TEST_DATABASE_URL="$DATABASE_URL" bun test --timeout 60000 ./apps/server/test
  "${compose[@]}" stop db
  test "$(curl --max-time 6 -sS -o /dev/null -w '%{http_code}' "$origin/api/ready")" = 503
  curl -fsS "$origin/api/health" >/dev/null
fi
