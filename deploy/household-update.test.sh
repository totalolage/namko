#!/usr/bin/env bash
# Exercise both sides of the SSH boundary without network or household data.
set -euo pipefail
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
export tmp XDG_STATE_HOME="$tmp/state"
old=ghcr.io/totalolage/namko@sha256:$(printf 'a%.0s' {1..64})
target=ghcr.io/totalolage/namko@sha256:$(printf 'b%.0s' {1..64})
export old target
cat > "$tmp/index" <<'JSON'
{"origin":"https://namko.f8y.dev","sequence":2,"version":"0.1.2","apks":[{"versionCode":1,"sha256":"apk"}]}
JSON
jq -n --arg old "$old" --arg root /mnt/local-hdd/Applications/namko '
  {image:$old,pull_policy:"never"} as $base |
  {condition:"service_completed_successfully"} as $ok |
  {services:{
    db:{image:"postgres:17-alpine",volumes:[$root+"/database:/var/lib/postgresql/data"]},
    migrate:$base,
    "release-promote":($base+{volumes:[$root+"/releases:/data/releases"],depends_on:{migrate:$ok}}),
    namko:($base+{command:["preserve"],volumes:[$root+"/photos:/data/photos",$root+"/releases:/data/releases:ro"],
      depends_on:{"release-promote":$ok}})}}' > "$tmp/initial"
gh() {
  case "$*" in
    *releases/latest*) echo v0.1.2 ;;
    "release download "*)
      cp "$tmp/index" release-index-0.1.2.json
      echo "$target" > image.txt
      sha256sum image.txt release-index-0.1.2.json > SHA256SUMS
      if [[ $fault == corrupt ]]; then echo modified >> image.txt; fi ;;
    *statuses*) echo "$*" >> "$tmp/events" ;;
    *deployments*) cat >/dev/null; echo '{"id":10}' ;;
    *) return 1 ;;
  esac
}
ssh() {
  shift 6
  if [[ $1 == bash ]]; then "$@"; else cat >/dev/null; echo pull >> "$tmp/events"; fi
}
secret-tool() { echo fixture; }
midclt() {
  if [[ $2 == app.config ]]; then cat "$tmp/config"; return; fi
  [[ $4 == app.update && $5 == namko-household ]] || return 1
  echo update >> "$tmp/events"
  [[ $fault != migration ]] || return 1
  jq .custom_compose_config <<<"$6" > "$tmp/config"
  echo 2 > "$tmp/live"
}
sudo() {
  case "$3" in
    inspect) jq -r .services.namko.image "$tmp/config" ;;
    exec)
      case "$5" in
        cat) echo "{\"sequence\":$(cat "$tmp/live")}" ;;
        sha256sum) sha256sum "$tmp/index" ;;
        pg_dump) echo dump ;;
        *) return 1 ;;
      esac ;;
    image) jq -n --arg target "$target" '[$target]' ;;
    run)
      if [[ $* == *--entrypoint* ]]; then
        [[ $fault != mismatch ]] && sha256sum "$tmp/index"
      else
        echo backup >> "$tmp/events"
        [[ $(cat) == dump && $fault != backup ]]
      fi ;;
    stop|start) echo "$3" >> "$tmp/events" ;;
    *) return 1 ;;
  esac
}
curl() {
  case "${!#}" in
    # The proxy can take over 30 seconds to route to a new container.
    */ready) [[ $fault != health && $* == *"--retry 90 --retry-delay 2 --retry-max-time 180 "* ]] && echo ready ;;
    */health) echo '{"status":"ok"}' ;;
    */household) echo 401 ;;
    */app) echo '<html>' ;;
    */latest) echo '{"apkSha256":"apk"}' ;;
    *) return 1 ;;
  esac
}
export -f gh ssh secret-tool midclt sudo curl
export fault
hold=$tmp/state/namko-deploy/hold
run() { bash deploy/deploy-household.sh; }
for fault in corrupt mismatch newer drift backup migration health success; do
  cp "$tmp/initial" "$tmp/config"
  echo 1 > "$tmp/live"
  : > "$tmp/events"
  rm -f "$hold"
  case $fault in
    newer) echo 3 > "$tmp/live" ;;
    drift) echo 2 > "$tmp/live" ;;
    success) run; break ;;
  esac
  if run >"$tmp/error" 2>&1; then echo "Unexpected success for $fault"; exit 1; fi
  case $fault in
    backup) grep -qx start "$tmp/events"; ! grep -qx update "$tmp/events" || exit 1 ;;
    migration|health) grep -qx update "$tmp/events"; ! grep -qx start "$tmp/events" || exit 1 ;;
    *) ! grep -qx stop "$tmp/events" || exit 1; continue ;;
  esac
  grep -q state=failure "$tmp/events"
  [[ -f $hold ]]
  if run 2>/dev/null; then exit 1; fi
done
grep -q state=success "$tmp/events"
jq -e --arg image "$target" '.services.namko.command == ["preserve"] and
  ([.services.namko.image,.services.migrate.image,.services["release-promote"].image] == [$image,$image,$image])' "$tmp/config" >/dev/null
: > "$tmp/events"
run
[[ ! -s $tmp/events ]]
echo "household-update: ok"
