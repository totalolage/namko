#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p dist/release
stage=$(mktemp -d dist/clients.XXXXXXXX)
chmod 755 "$stage"
trap 'rm -rf "$stage"' EXIT
cp -R apps/web/dist "$stage/web"
cp -R apps/mobile/dist "$stage/app"
rm -rf "$stage/app/_expo/static/js/android" "$stage/app/metadata.json"
find "$stage/app/assets" -maxdepth 1 -type f ! -name "*.*" -delete
test -s "$stage/app/manifest.webmanifest"
test -s "$stage/web/index.html"
rm -rf dist/public
mv "$stage" dist/public
bun build apps/server/src/main.ts --target=bun --outfile=dist/namko.js
bun build scripts/release.ts --target=bun --outfile=dist/namko-release.js
bun build apps/server/src/migrate.ts --target=bun --outfile=dist/namko-migrate.js
rm -rf dist/drizzle
cp -R packages/db/drizzle dist/drizzle
