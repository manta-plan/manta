#!/usr/bin/env bash

# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

# Tags the commit that the release instance now runs, after its deployment
# succeeded.
#
#   RELEASE_BRANCH_PREFIX=release/mvp-beta- SHA=<commit> VM_NAME=app \
#     GH_TOKEN=<token> scripts/deploy/tag-release.sh
#
# The tag is the prefix without release/ and without its last hyphen, then a
# dot and the next free number: mvp-beta.1, mvp-beta.2 and so on. The numbers
# run on across the release branches, so the instance has one list of tags.
# Every tag names a commit that ran on the instance, and a rollback deploys one
# by its tag.
#
# A commit that already has such a tag keeps it and gets no second one, so a
# rollback or a repeated deployment adds no tag.
#
# The token needs write access to the repository's contents.
set -euo pipefail

: "${RELEASE_BRANCH_PREFIX:?}" "${SHA:?}" "${VM_NAME:?}" "${GITHUB_REPOSITORY:?}"

name=${RELEASE_BRANCH_PREFIX#release/}
name=${name%-}
summary=${GITHUB_STEP_SUMMARY:-/dev/null}

# One line per tag that starts with the name: the ref and the object it names.
tags=$(gh api --paginate "repos/$GITHUB_REPOSITORY/git/matching-refs/tags/$name." \
  --jq '.[] | "\(.ref) \(.object.sha)"')

highest=0
existing=""
while read -r ref object; do
  number=${ref#"refs/tags/$name."}
  [[ "$number" =~ ^[0-9]+$ ]] || continue
  # 10# because a number with a leading zero would be read as octal.
  number=$((10#$number))
  if [ "$object" = "$SHA" ]; then
    existing="$name.$number"
  fi
  if [ "$number" -gt "$highest" ]; then
    highest=$number
  fi
done <<<"$tags"

if [ -n "$existing" ]; then
  echo "Commit $SHA already has the tag $existing, so it gets no new one."
  echo "$VM_NAME runs \`$existing\` again, so no tag was added." >>"$summary"
  exit 0
fi

tag="$name.$((highest + 1))"
if ! answer=$(gh api "repos/$GITHUB_REPOSITORY/git/refs" -f "ref=refs/tags/$tag" -f "sha=$SHA" --jq .ref 2>&1); then
  echo "$answer"
  echo "::error::Could not create the tag $tag on commit $SHA (GitHub's answer is above). The deployment to $VM_NAME itself succeeded. Create the tag by hand, so a rollback can name this deployment: git tag $tag $SHA && git push origin $tag"
  exit 1
fi

echo "Tagged commit $SHA as $tag."
echo "$VM_NAME runs \`$tag\`, a new tag on commit \`$SHA\`." >>"$summary"
