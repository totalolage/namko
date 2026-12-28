#!/usr/bin/env bash
# LAN-side reconciler. Install a reviewed copy, never execute a release asset.
set -euo pipefail
umask 077
here=$(cd "$(dirname "$0")" && pwd)
repo=totalolage/namko
origin=https://namko.f8y.dev
state=${XDG_STATE_HOME:-$HOME/.local/state}/namko-deploy
mkdir -p "$state"
exec 9>"$state/lock"
flock -n 9 || exit 0
[[ ! -e $state/hold ]] || { echo "Deployment paused. Inspect $state/hold" >&2; exit 1; }
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
cd "$work"
tag=$(gh api "repos/$repo/releases/latest" --jq .tag_name)
[[ $tag =~ ^v[0-9]+\.[0-9]+\.([1-9][0-9]*)$ ]]
sequence=${BASH_REMATCH[1]}
index=release-index-${tag#v}.json
gh release download "$tag" -R "$repo" -p image.txt -p "$index" -p SHA256SUMS
for file in image.txt "$index"; do
  awk -v file="$file" '$2 == file && NF == 2 {print $1 "  " file}' SHA256SUMS | sha256sum --quiet -c -
done
image=$(<image.txt)
[[ $image =~ ^ghcr.io/totalolage/namko@sha256:[a-f0-9]{64}$ ]]
jq -e --arg version "${tag#v}" --argjson seq "$sequence" --arg origin "$origin" \
  '.version == $version and .sequence == $seq and .origin == $origin' "$index" >/dev/null
hash=$(sha256sum "$index" | cut -d' ' -f1)
remote=(ssh -T -o BatchMode=yes -o ConnectTimeout=15 nas)
run_nas() {
  "${remote[@]}" bash -s -- "$1" "$image" "$sequence" "$hash" < "$here/household-update.sh"
}
result=$(run_nas check)
if [[ $result == current ]]; then echo "$tag already installed"; exit; fi
[[ $result == pending ]]
echo "Preparing $tag $image"
# Reserve stdin for Docker's password prompt.
pull=$(sed "s/'/'\\\\''/g" "$here/pull-household.sh")
secret-tool lookup service namko-deploy account GHCR_PULL_TOKEN |
  "${remote[@]}" "bash -c '$pull' -- $image"
run_nas verify
latest=$(gh api "repos/$repo/releases/latest" --jq .tag_name)
[[ $latest == "$tag" ]] || exit 0
deployment=$(jq -n --arg ref "$tag" '{ref:$ref, environment:"truenas",
  auto_merge:false, required_contexts:[]}' |
  gh api "repos/$repo/deployments" --input - | jq -er '.id | numbers')
report() {
  gh api "repos/$repo/deployments/$deployment/statuses" -f state="$1" -f environment_url="$origin" --silent
}
report in_progress
printf '%s %s deployment %s\n' "$tag" "$image" "$deployment" > "$state/hold"
trap 'rm -rf "$work"; report failure' EXIT
run_nas apply
[[ $(run_nas check) == current ]]
# Pangolin returns 503 until its next 30-second health check sees the new container.
curl -fsS --max-time 10 --retry 90 --retry-delay 2 --retry-max-time 180 --retry-all-errors \
  "$origin/api/ready" | grep -qx ready
curl -fsS --max-time 10 "$origin/api/health" | jq -e '.status == "ok"' >/dev/null
[[ $(curl -sS --max-time 10 -o /dev/null -w '%{http_code}' "$origin/api/household") == 401 ]]
curl -fsS --max-time 15 "$origin/app" | grep -i '<html' >/dev/null
apk=$(jq -er '.apks | max_by(.versionCode).sha256' "$index")
curl -fsS --max-time 10 "$origin/api/mobile/releases/latest" |
  jq -e --arg apk "$apk" '.apkSha256 == $apk' >/dev/null
trap 'rm -rf "$work"' EXIT
report success
mv "$state/hold" "$state/installed"
echo "Verified $tag"
