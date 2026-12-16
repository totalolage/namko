#!/usr/bin/env bash
# Run over SSH on TrueNAS. Never print the Compose config or middleware output.
set -euo pipefail
app=namko-household
server=ix-$app-namko-1
root=/mnt/local-hdd/Applications/namko
mode=$1 image=$2 sequence=$3 index_hash=$4
[[ $image =~ ^ghcr.io/totalolage/namko@sha256:[a-f0-9]{64}$ ]]
[[ $sequence =~ ^[1-9][0-9]*$ && $index_hash =~ ^[a-f0-9]{64}$ ]]
docker=(sudo -n docker)
config=$(midclt call app.config "$app")
old=$("${docker[@]}" inspect --format '{{.Config.Image}}' "$server")
[[ $old =~ ^ghcr.io/totalolage/namko@sha256:[a-f0-9]{64}$ ]]
update=$(jq -ce --arg old "$old" --arg image "$image" --arg root "$root" '
  select(.services.db.image == "postgres:17-alpine" and
    .services.db.volumes == [$root+"/database:/var/lib/postgresql/data"] and
    .services.namko.volumes == [$root+"/photos:/data/photos",$root+"/releases:/data/releases:ro"] and
    .services["release-promote"].volumes == [$root+"/releases:/data/releases"] and
    .services.namko.depends_on["release-promote"].condition == "service_completed_successfully" and
    .services["release-promote"].depends_on.migrate.condition == "service_completed_successfully" and
    all((.services.namko,.services.migrate,.services["release-promote"]);
      .image == $old and .pull_policy == "never"))
  | (.services.namko,.services.migrate,.services["release-promote"]).image = $image
  | {custom_compose_config:.}' <<<"$config")
current=$("${docker[@]}" exec "$server" cat /data/releases/index.json |
  jq -er '.sequence | numbers | select(. > 0 and . == floor)')
[[ $current =~ ^[1-9][0-9]*$ ]]
if ((current == sequence)); then
  [[ $old == "$image" ]]
  "${docker[@]}" exec "$server" sha256sum /data/releases/index.json | grep -q "^$index_hash "
  echo current
  exit
fi
((current < sequence)) || { echo "Refusing downgrade" >&2; exit 1; }
if [[ $mode == check ]]; then echo pending; exit; fi
"${docker[@]}" image inspect "$image" --format '{{json .RepoDigests}}' |
  jq -e --arg image "$image" 'index($image) != null' >/dev/null
"${docker[@]}" run --rm --pull never --network none --read-only --entrypoint sha256sum "$image" \
  /app/release/index.json | grep -q "^$index_hash "
if [[ $mode == verify ]]; then exit 0; fi
[[ $mode == apply ]]
backup="auto-$sequence-$(date -u +%Y%m%dT%H%M%SZ)"
echo "Saving $old in backups/$backup" >&2
"${docker[@]}" stop -t 30 "$server" >/dev/null
trap '"${docker[@]}" start "$server" >/dev/null' EXIT
# shellcheck disable=SC2016 # Positional arguments belong to the backup container.
"${docker[@]}" exec ix-$app-db-1 pg_dump -Fc -U namko -d namko |
  "${docker[@]}" run --rm -i --pull never --network none --read-only \
    --mount "type=bind,src=$root/backups,dst=/backup" \
    --mount "type=bind,src=$root/photos,dst=/photos,readonly" \
    --mount "type=bind,src=$root/releases,dst=/releases,readonly" \
    postgres:17-alpine sh -ec '
      umask 077
      mkdir "/backup/$1"
      cd "/backup/$1"
      printf "%s\n" "$2" > image.txt
      cat > database.dump
      pg_restore -f /dev/null database.dump
      tar -cf files.tar -C / photos releases
      tar -tf files.tar >/dev/null
      sha256sum database.dump files.tar image.txt > SHA256SUMS
    ' sh "$backup" "$old"
[[ $(midclt call app.config "$app") == "$config" ]]
# Once migration can start, restarting the old binary requires operator review.
trap - EXIT
midclt call -q -j app.update "$app" "$update" >/dev/null 2>&1
