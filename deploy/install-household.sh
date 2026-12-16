#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
lib=$HOME/.local/lib/namko-deploy
units=$HOME/.config/systemd/user
mkdir -p "$lib" "$units"
systemctl --user stop namko-deploy.timer 2>/dev/null || true
# Take the same lock as the reconciler before replacing its scripts.
state=${XDG_STATE_HOME:-$HOME/.local/state}/namko-deploy
mkdir -p "$state"
exec 9>"$state/lock"
flock -w 1800 9
install -m 700 deploy-household.sh household-update.sh pull-household.sh "$lib/"
install -m 644 namko-deploy.{service,timer} "$units/"
systemctl --user daemon-reload
flock -u 9
systemctl --user enable --now namko-deploy.timer
