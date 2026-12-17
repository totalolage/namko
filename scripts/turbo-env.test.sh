#!/usr/bin/env bash
set -euo pipefail

tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
export XDG_CONFIG_HOME=$tmp
wrapper="$PWD/scripts/turbo.sh"
cd "$tmp"
mkdir -p node_modules/.bin
unset CI TURBO_TOKEN TURBO_REMOTE_CACHE_SIGNATURE_KEY TURBO_CACHE
mkdir "$tmp/namko-turbo"
echo local-token >"$tmp/namko-turbo/token"
echo local-key >"$tmp/namko-turbo/signature"
cat >node_modules/.bin/turbo <<'STUB'
#!/usr/bin/env bash
set -eu
case "$1" in
  local) [[ $TURBO_TOKEN == local-token && $TURBO_REMOTE_CACHE_SIGNATURE_KEY == local-key ]] ;;
  hosted) [[ $TURBO_TOKEN == ci-token && $TURBO_REMOTE_CACHE_SIGNATURE_KEY == ci-key ]] ;;
  offline) [[ $TURBO_CACHE == local:rw && -z ${TURBO_TOKEN:-} && -z ${TURBO_REMOTE_CACHE_SIGNATURE_KEY:-} ]] ;;
  *) exit 1 ;;
esac
STUB
chmod +x node_modules/.bin/turbo
bash "$wrapper" local
CI=true bash "$wrapper" offline
CI=true TURBO_TOKEN=ci-token TURBO_REMOTE_CACHE_SIGNATURE_KEY=ci-key bash "$wrapper" hosted
TURBO_TOKEN=partial bash "$wrapper" offline
rm "$tmp/namko-turbo/signature"
bash "$wrapper" offline
