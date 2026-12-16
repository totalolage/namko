#!/usr/bin/env bash
# Read the registry password only on stdin. Keep Docker's temporary login in RAM.
set -euo pipefail
[[ $1 =~ ^ghcr.io/totalolage/namko@sha256:[a-f0-9]{64}$ ]]
dir=$(mktemp -d /dev/shm/namko.XXXXXXXX)
trap 'sudo -n docker --config "$dir" logout ghcr.io >/dev/null 2>&1 || true; rm -rf "$dir"' EXIT
sudo -n docker --config "$dir" login ghcr.io -u totalolage --password-stdin >/dev/null 2>&1
sudo -n docker --config "$dir" pull "$1" >/dev/null
