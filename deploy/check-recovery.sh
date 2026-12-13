#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
project="namko-restore-$$-$RANDOM"
export NAMKO_DB_PORT=0
NAMKO_LOCAL_PASSWORD=$(openssl rand -hex 24)
export NAMKO_LOCAL_PASSWORD
compose=(docker compose -p "$project" -f deploy/local.yaml)
temp=$(mktemp -d)
cleanup() {
  "${compose[@]}" down -v --timeout 5
  rm -rf "$temp"
}
trap cleanup EXIT
"${compose[@]}" up --wait --wait-timeout 60
db=("${compose[@]}" exec -T db)
sql=("${db[@]}" psql -v ON_ERROR_STOP=1 -At -U namko)
address=$("${compose[@]}" port db 5432)
cp -R packages/db/drizzle "$temp/drizzle"
bun build apps/server/src/migrate.ts --target=bun --outfile="$temp/namko-migrate.js"
migrate() {
  (cd "$temp" && DATABASE_URL="postgres://namko:$NAMKO_LOCAL_PASSWORD@$address/$1" bun namko-migrate.js)
}
migrate namko
migrate namko
"${sql[@]}" -d namko -c "INSERT INTO household_seed (email) VALUES ('fixture@example.invalid')"
mkdir "$temp/photos"
printf 'sample' >"$temp/photos/test"
"${db[@]}" pg_dump -Fc -U namko namko >"$temp/db.dump"
tar -C "$temp" -cf "$temp/photos.tar" photos
"${db[@]}" createdb -U namko restored
"${db[@]}" pg_restore -U namko --exit-on-error -d restored <"$temp/db.dump"
mkdir "$temp/restore"
tar -C "$temp/restore" -xf "$temp/photos.tar"
cmp "$temp/photos/test" "$temp/restore/photos/test"
migrate restored
test "$("${sql[@]}" -d restored -c 'SELECT email FROM household_seed')" = fixture@example.invalid
