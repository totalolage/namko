#!/usr/bin/env bash
set -euo pipefail

script="$PWD/scripts/release-digest.sh"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
cd "$tmp"
image=ghcr.io/totalolage/namko
digest=sha256:$(printf 'pushed' | sha256sum | cut -d' ' -f1)
other=sha256:$(printf 'other' | sha256sum | cut -d' ' -f1)
# The registry stub answers only for the tag being recorded.
docker() {
  [[ "$*" == "buildx imagetools inspect $image:1.2.3 --format {{json .Manifest}}" ]] || return 9
  [[ -n "$registry" ]] || return 1
  printf '{"mediaType":"application/vnd.oci.image.index.v1+json","digest":"%s","size":1}\n' "$registry"
}
export -f docker
export image registry

fresh() {
  rm -rf package
  mkdir package
  echo compose > package/namko-1.2.3.yaml
  echo '{}' > package/release-index-1.2.3.json
  (cd package && sha256sum -- * > SHA256SUMS)
  cp package/SHA256SUMS sums.before
  registry=$digest
}
log() {
  printf 'The push refers to repository [%s]\n5f70bf18a086: Pushed\n' "$image"
  printf '%s\n' "$@"
}
fails() {
  if bash "$script" "$@" 2>/dev/null; then
    echo "Expected failure: $*" >&2
    exit 1
  fi
  cmp -s sums.before package/SHA256SUMS || { echo "SHA256SUMS changed: $*" >&2; exit 1; }
}

fresh
log "1.2.3: digest: $digest size: 1234" > push.log
bash "$script" "$image" 1.2.3 push.log package
[[ "$(cat package/image.txt)" == "$image@$digest" ]]
[[ "$(wc -l < package/image.txt)" == 1 ]]
grep -Eqx 'ghcr[.]io/totalolage/namko@sha256:[0-9a-f]{64}' package/image.txt
(cd package && sha256sum --quiet -c SHA256SUMS)
[[ "$(cut -d' ' -f3 package/SHA256SUMS | tr '\n' ' ')" == \
  "image.txt namko-1.2.3.yaml release-index-1.2.3.json " ]]
# A retry must not overwrite a recorded digest.
cp package/SHA256SUMS sums.before
fails "$image" 1.2.3 push.log package

# Windows line endings and repeated identical lines still name one digest.
fresh
log "1.2.3: digest: $digest size: 1234" "1.2.3: digest: $digest size: 1234" | sed 's/$/\r/' > push.log
bash "$script" "$image" 1.2.3 push.log package

for bad in \
  "" \
  "latest: digest: $digest size: 1234" \
  "11.2.3: digest: $digest size: 1234" \
  "1.2.3: digest: ${digest^^} size: 1234" \
  "1.2.3: digest: ${digest}0 size: 1234" \
  "1.2.3: digest: $digest" \
  "1.2.3: digest: $digest size: 1234 extra"; do
  fresh
  log "$bad" > push.log
  fails "$image" 1.2.3 push.log package
  # A registry agreeing with a malformed push line must not make it valid.
  registry=$(awk '{ print $3 }' <<<"$bad")
  [[ -z "$registry" ]] || fails "$image" 1.2.3 push.log package
done

fresh
log "1.2.3: digest: $digest size: 1234" "1.2.3: digest: $other size: 1234" > push.log
fails "$image" 1.2.3 push.log package

fresh
log "1.2.3: digest: $digest size: 1234" > push.log
registry=$other
fails "$image" 1.2.3 push.log package
registry=""
fails "$image" 1.2.3 push.log package
registry=$digest
fails "$image:1.2.3" 1.2.3 push.log package
fails "$image" v1.2.3 push.log package
fails "$image" 1.2.3 missing.log package
fails "$image" 1.2.3 push.log
[[ ! -e package/image.txt ]]
rm package/SHA256SUMS
if bash "$script" "$image" 1.2.3 push.log package 2>/dev/null; then exit 1; fi
[[ ! -e package/image.txt ]]
echo "release-digest: ok"
