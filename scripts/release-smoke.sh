#!/usr/bin/env bash
# Starts a built Namko image and checks health plus every release route against
# the release set it carries. The workflow publishes only after this passes.
# Usage: scripts/release-smoke.sh <image> <release-dir>
set -euo pipefail

image=${1:?image}
dir=${2:?release directory}
index="$dir/index.json"
test -s "$index"

cid=$(docker run -d --read-only -p 127.0.0.1::8080 -e NAMKO_RELEASE_DIR=/app/release "$image")
headers=$(mktemp)
trap 'rm -f "$headers"; docker rm -f "$cid" >/dev/null' EXIT
port=$(docker port "$cid" 8080/tcp | head -n1 | sed 's/.*://')
base="http://127.0.0.1:$port"

for _ in $(seq 60); do
  if curl -fsS "$base/api/health" 2>/dev/null | jq -e '.status == "ok"' >/dev/null; then break; fi
  sleep 1
done
curl -fsS "$base/api/health" | jq -e '.status == "ok"' >/dev/null

sha() { sha256sum | cut -d' ' -f1; }
fail() {
  echo "release smoke: $*" >&2
  docker logs "$cid" >&2 || true
  exit 1
}

# Native release: metadata matches the newest APK and the bytes match its digest.
if jq -e '.apks | length > 0' "$index" >/dev/null; then
  latest=$(curl -fsS "$base/api/mobile/releases/latest")
  expected=$(jq -c '.apks | max_by(.versionCode) | {versionCode, apkSha256: .sha256, sizeBytes}' "$index")
  actual=$(jq -c '{versionCode, apkSha256, sizeBytes}' <<<"$latest")
  [ "$expected" = "$actual" ] || fail "latest release $actual, expected $expected"
  path=$(jq -r '.apkUrl' <<<"$latest" | sed -E 's#^https?://[^/]+##')
  [ "$(curl -fsS "$base$path" | sha)" = "$(jq -r .apkSha256 <<<"$latest")" ] || fail "APK digest"
else
  [ "$(curl -s -o /dev/null -w '%{http_code}' "$base/api/mobile/releases/latest")" = 404 ] ||
    fail "latest release without an APK"
fi

# OTA: each runtime gets its signed update or rollback, and every asset matches its key.
while read -r channel; do
  runtime=$(jq -r .runtimeVersion <<<"$channel")
  kind=$(jq -r .current.kind <<<"$channel")
  body=$(curl -fsS -D "$headers" \
    -H 'expo-protocol-version: 1' -H 'expo-platform: android' \
    -H "expo-runtime-version: $runtime" -H 'expo-current-update-id: smoke' \
    -H 'expo-embedded-update-id: embedded' "$base/api/mobile/updates/manifest")
  grep -qi '^expo-protocol-version: 1' "$headers" || fail "$runtime protocol header"
  grep -q 'expo-signature: sig="' <<<"$body" || fail "$runtime signature"
  if [ "$kind" = update ]; then
    grep -q 'name="manifest"' <<<"$body" || fail "$runtime manifest part"
    id=$(jq -r .current.id <<<"$channel")
    for key in $(jq -r --arg id "$id" '.updates[] | select(.id == $id) | .assets[].sha256' "$index"); do
      [ "$(curl -fsS "$base/api/mobile/updates/assets/$key" | sha)" = "$key" ] || fail "asset $key"
    done
  else
    grep -q 'name="directive"' <<<"$body" || fail "$runtime directive part"
  fi
done < <(jq -c '.channels[]' "$index")
echo "Release smoke passed for $image"
