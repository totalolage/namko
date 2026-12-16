#!/usr/bin/env bash
set -euo pipefail

script="$PWD/scripts/release-pending.sh"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
cd "$tmp"
git init -q -b main
git config user.name test
git config user.email test@example.invalid
git remote add origin .
export GITHUB_REF=refs/heads/main GITHUB_REPOSITORY=example/namko
export GITHUB_SHA
gh() { printf '%s\n' "$releases"; }
export -f gh
export releases
commit() {
  git add -A
  git -c commit.gpgsign=false commit -qm fixture
  GITHUB_SHA=$(git rev-parse HEAD)
}
expect() {
  local result
  result=$(bash "$script")
  [[ "$result" == "$1" ]] || { echo "Expected $1, got $result" >&2; exit 1; }
}

mkdir -p apps/mobile/src packages/core/test
touch apps/mobile/src/recipe.ts
commit
releases='[[]]'
expect true
git tag v1.0.0
releases='[[{"tag_name":"v1.0.0","draft":false,"prerelease":false,"published_at":"2026-01-01"}]]'
expect false
touch apps/mobile/src/recipe.test.ts packages/core/test/example.ts README.md
commit
expect false
mv apps/mobile/src/recipe.ts README.md
commit
expect true
# A failed release followed by docs must still publish the outstanding deletion.
git tag v1.0.1
echo docs > README.md
commit
expect true
git tag v1.0.2 v1.0.0
git tag v1.0.3 v1.0.0
releases='[[{"tag_name":"v2.0.0","draft":true,"prerelease":false,"published_at":"2026-01-05"},
            {"tag_name":"v2.0.1","draft":false,"prerelease":true,"published_at":"2026-01-04"}],
           [{"tag_name":"v1.0.2","draft":false,"prerelease":false,"published_at":"2026-01-01"},
            {"tag_name":"v1.0.1","draft":false,"prerelease":false,"published_at":"2026-01-02"},
            {"tag_name":"v1.0.0","draft":false,"prerelease":false,"published_at":"2025-12-31"},
            {"tag_name":"v1.0.3","draft":false,"prerelease":false,"published_at":"2026-01-03",
             "body":"Mode rollback, runtime old."}]]'
expect false
touch bun.lock
commit
expect true
# A later merge must not invalidate an eligible queued or in-flight build.
building=$GITHUB_SHA
touch package.json
commit
GITHUB_SHA=$building
expect true
bash "$script" --verify-source
# An earlier run cannot republish over a newer release.
GITHUB_SHA=$(git rev-parse v1.0.0)
expect false
git switch -q -c diverged
touch turbo.json
commit
if bash "$script" --verify-source; then exit 1; fi
if bash "$script"; then exit 1; fi
GITHUB_SHA=$building
releases='invalid'
if bash "$script" >/dev/null 2>&1; then exit 1; fi
