#!/usr/bin/env bash
# Called only for main pushes under the release lock, after a full checkout.
set -euo pipefail

tip=$(git ls-remote --exit-code origin "$GITHUB_REF" | cut -f1)
if [[ "$tip" != "$GITHUB_SHA" ]]; then
  echo "A newer push will check the outstanding changes." >&2
  echo false
  exit 0
fi

# Publication ends with a stable GitHub release. A tag alone can be partial.
# A rollback restores an older target without advancing the main baseline.
tag=$(gh api --paginate --slurp "repos/$GITHUB_REPOSITORY/releases?per_page=100" |
  jq -r '[.[][] | select(.draft == false and .prerelease == false and
    ((.body // "") | startswith("Mode rollback,") | not) and
    (.tag_name | test("^v[0-9]+[.][0-9]+[.][0-9]+$")))] | max_by(.published_at).tag_name // empty')
if [[ -z "$tag" ]]; then
  echo true
  exit 0
fi

echo "Checking changes since $tag" >&2
changes=$(git diff --name-only --no-renames "refs/tags/$tag^{commit}" "$GITHUB_SHA" -- \
  apps packages assets patches bun.lock bunfig.toml package.json 'tsconfig*.json' turbo.json \
  deploy/Dockerfile deploy/household.yaml deploy/package.sh \
  scripts/release.ts scripts/release-smoke.sh scripts/release-pending.sh .github/workflows/release.yml \
  ':!*.md' ':!*.test.*' ':!*.spec.*' ':!**/test/**' ':!**/testing/**')
if [[ -n "$changes" ]]; then
  echo "$changes" >&2
  echo true
else
  echo false
fi
