#!/usr/bin/env bash
set -euo pipefail
cd apps/mobile

# Bun hardlinks installed files to its shared cache. Detach patch targets before
# patch-package writes them in place, so other installs keep the original Expo.
while read -r file; do
  if [[ -f "$file" && ! -L "$file" ]]; then
    cp -p "$file" "$file.namko"
    mv "$file.namko" "$file"
  fi
done < <(sed -n 's|^+++ b/||p' patches/expo-updates+*.patch)
