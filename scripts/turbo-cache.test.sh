#!/usr/bin/env bash
set -euo pipefail
unset TURBO_TOKEN TURBO_REMOTE_CACHE_SIGNATURE_KEY
export TURBO_CACHE=local:rw

jq -e '.remoteCache.signature == true and .futureFlags.longerSignatureKey == true' turbo.json >/dev/null

dotenvx="$PWD/node_modules/.bin/dotenvx"
turbo="$PWD/node_modules/.bin/turbo"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT

cat >"$tmp/.env.fail" <<'EOF'
TURBO_TOKEN=$(false || true)
TURBO_REMOTE_CACHE_SIGNATURE_KEY=$(false || true)
EOF
"$dotenvx" run -f "$tmp/.env.fail" -- bash -c '[[ -z ${TURBO_TOKEN:-} && -z ${TURBO_REMOTE_CACHE_SIGNATURE_KEY:-} ]]'
cp -R patches "$tmp"
ln -s "$PWD/node_modules" "$tmp/node_modules"
cp package.json bun.lock turbo.json .gitignore "$tmp"
for file in apps/*/package.json packages/*/package.json; do
  mkdir -p "$tmp/${file%/*}"
  cp "$file" "$tmp/$file"
done
cd "$tmp"
git init -q
mkdir -p apps/mobile/src packages/core/src .github/workflows
touch apps/mobile/src/probe.ts packages/core/src/probe.ts .github/workflows/ci.yml
git add .

hashes() {
  "$turbo" run build:mobile build:web lint --dry=json |
    jq -e 'reduce .tasks[] as $t ({}; .[$t.taskId] = $t.hash) |
      {mobile: ."@namko/mobile#build:mobile", web: ."@namko/web#build:web", lint: ."//#lint"} |
      select(all(.[]; length > 0))'
}

before=$(hashes)
check_change() {
  local after
  after=$(hashes)
  jq -e --argjson old "$before" --argjson web "$1" \
    '.mobile != $old.mobile and .lint != $old.lint and ((.web != $old.web) == $web)' \
    <<<"$after" >/dev/null || { echo "Unexpected Turbo invalidation for $2" >&2; exit 1; }
  before=$after
}

jq 'del(.scripts.postinstall)' package.json > next.json
mv next.json package.json
check_change true postinstall
echo "# toolchain change" >> .github/workflows/ci.yml
check_change true toolchain
echo '// edit' >> apps/mobile/src/probe.ts
check_change false mobile
echo '// edit' >> packages/core/src/probe.ts
check_change true core
