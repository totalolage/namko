#!/usr/bin/env bash
# Called only for main pushes under the release lock, after a full checkout.
set -euo pipefail

# Later pushes can queue while this commit builds. Reject rewritten history.
git fetch --quiet --no-tags origin "$GITHUB_REF"
git merge-base --is-ancestor "$GITHUB_SHA" FETCH_HEAD
if [[ "${1:-}" == --verify-source ]]; then exit 0; fi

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

baseline=$(git rev-parse --verify "refs/tags/$tag^{commit}")
if git merge-base --is-ancestor "$GITHUB_SHA" "$baseline"; then
  echo "Already covered by $tag." >&2
  echo false
  exit 0
fi
git merge-base --is-ancestor "$baseline" "$GITHUB_SHA"
echo "Checking changes since $tag" >&2
changes=$(git diff --name-only --no-renames "$baseline" "$GITHUB_SHA" -- \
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
