#!/usr/bin/env bash
set -euo pipefail

# Load the pair together, outside the checkout. CI supplies step-scoped secrets.
dir="${XDG_CONFIG_HOME:-$HOME/.config}/namko-turbo"
if [[ -z ${CI:-} && -z ${TURBO_TOKEN:-} && -z ${TURBO_REMOTE_CACHE_SIGNATURE_KEY:-} &&
      -r $dir/token && -r $dir/signature ]]; then
  TURBO_TOKEN=$(<"$dir/token")
  TURBO_REMOTE_CACHE_SIGNATURE_KEY=$(<"$dir/signature")
  export TURBO_TOKEN TURBO_REMOTE_CACHE_SIGNATURE_KEY
fi
if [[ -z ${TURBO_TOKEN:-} || -z ${TURBO_REMOTE_CACHE_SIGNATURE_KEY:-} ]]; then
  unset TURBO_TOKEN TURBO_REMOTE_CACHE_SIGNATURE_KEY
  export TURBO_CACHE=local:rw
fi
exec ./node_modules/.bin/turbo "$@"
