#!/usr/bin/env bash
# Records the registry digest of a pushed release image in the TrueNAS package.
# Usage: release-digest.sh <image> <version> <push-log> <package-dir>
set -euo pipefail

if (($# != 4)); then
  echo "Usage: $0 <image> <version> <push-log> <package-dir>" >&2
  exit 2
fi
image=$1 version=$2 log=$3 package=$4

[[ "$image" =~ ^[a-z0-9]+([._/-][a-z0-9]+)*$ ]] || { echo "Invalid image $image" >&2; exit 1; }
[[ "$version" =~ ^[0-9]+[.][0-9]+[.][0-9]+$ ]] || { echo "Invalid version $version" >&2; exit 1; }
[[ -d "$package" && -f "$package/SHA256SUMS" ]] || { echo "Missing package in $package" >&2; exit 1; }
[[ ! -e "$package/image.txt" ]] || { echo "$package/image.txt already exists" >&2; exit 1; }

# docker push ends with "<tag>: digest: sha256:<hex> size: <bytes>" for the pushed tag.
pushed=$(tr -d '\r' < "$log" |
  awk -v tag="$version:" '$1 == tag && $2 == "digest:" && $4 == "size:" && NF == 5 { print $3 }' |
  sort -u)
[[ "$pushed" =~ ^sha256:[0-9a-f]{64}$ ]] || {
  echo "Expected one digest for $version in docker push output, got: ${pushed:-nothing}" >&2
  exit 1
}

# The tag must still resolve to the pushed manifest in the registry.
remote=$(docker buildx imagetools inspect "$image:$version" --format '{{json .Manifest}}' |
  jq -r .digest)
[[ "$remote" == "$pushed" ]] || {
  echo "Registry digest ${remote:-nothing} differs from pushed $pushed" >&2
  exit 1
}

printf '%s@%s\n' "$image" "$pushed" > "$package/image.txt"
sums=$(cd "$package" && find . -maxdepth 1 -type f ! -name SHA256SUMS -printf '%P\0' | sort -z |
  xargs -0 sha256sum --)
printf '%s\n' "$sums" > "$package/SHA256SUMS"
(cd "$package" && sha256sum --quiet -c SHA256SUMS)
grep -q '  image.txt$' "$package/SHA256SUMS"
