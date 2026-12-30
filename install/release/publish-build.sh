#!/bin/bash
# Publish the completed CI build. Unsigned test builds remain draft previews.
set -euo pipefail
tag=${1:?usage: publish-build.sh <tag>}
root=$(cd "$(dirname "$0")/../.." && pwd)
cd "$root"
notes=$(mktemp)
issues=$(mktemp)
trap 'rm -f "$notes" "$issues"' EXIT
repo=${GITHUB_REPOSITORY:?GitHub repository required}
gh issue list --state all --limit 500 --json number,title --jq '.[] | "\(.number)\t\(.title)"' > "$issues"
args=(--verify-tag --notes-file "$notes")
title=$tag
mode=publish
if [[ $tag == *-test* ]]; then
  mode=preview
  args+=(--draft)
  title="$tag (test)"
fi
bash install/release/release-notes.sh "$tag" "$issues" "$mode" > "$notes"
cd build/release
sha256sum -c SHA256SUMS
mapfile -t files < attach.txt
[ "${#files[@]}" -ge 2 ]
[ "${files[-1]}" = SHA256SUMS ]
diff <(printf '%s\n' "${files[@]:0:${#files[@]}-1}") <(awk '{print $2}' SHA256SUMS)

annotated=$(gh api "repos/$repo/git/ref/tags/$tag" --jq 'select(.object.type == "tag") | .object.sha')
[ -n "$annotated" ]
target=$(gh api "repos/$repo/git/tags/$annotated" --jq 'select(.object.type == "commit") | .object.sha')
[ "$target" = "$(git rev-parse HEAD)" ] || { echo "Release tag moved: $tag" >&2; exit 1; }
gh release create "$tag" "${args[@]}" --title "$title" "${files[@]}"
