#!/usr/bin/env bash

# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

# Checks that a commit may be deployed to the release instance, before anything
# is built or created.
#
#   RELEASE_BRANCH_PREFIX=release/mvp-beta- SHA=<commit> VM_NAME=app \
#     GH_TOKEN=<token> scripts/deploy/check-release-ref.sh
#
# The release instance is the VM for which the Deploy workflow sets
# RELEASE_BRANCH_PREFIX. Its release branches are the branches named with that
# prefix and a name after it that has no slash: release/mvp-beta-1 or
# release/mvp-beta-december. The instance takes only commits that are on one of
# them, so a commit of a feature branch, or one that main got after the newest
# release branch started, cannot reach it through a wrong `ref` input. The
# check looks at the commit and not at the name typed into `ref`, so a tag on a
# release branch passes: that is how a rollback names an earlier deployment.
#
# With RELEASE_BRANCH_PREFIX empty the VM is not the release instance, and
# every commit passes.
#
# The prefix must be release/<name>-, because tag-release.sh makes the tags of
# the instance from <name>.
set -euo pipefail

: "${SHA:?}" "${VM_NAME:?}" "${GITHUB_REPOSITORY:?}"

prefix=${RELEASE_BRANCH_PREFIX:-}
if [ -z "$prefix" ]; then
  echo "$VM_NAME is not the release instance, so any commit can be deployed to it."
  exit 0
fi

if ! [[ "$prefix" =~ ^release/[a-z0-9]([a-z0-9.-]*[a-z0-9])?-$ ]]; then
  echo "::error::RELEASE_BRANCH_PREFIX is '$prefix', which is not the prefix of a release branch name. Write release/, a name of lowercase letters, digits, dots and hyphens, and a hyphen at the end, such as release/mvp-beta-, where .github/workflows/deploy.yml sets RELEASE_BRANCH_PREFIX."
  exit 1
fi

# One line per branch that starts with the prefix: the ref and its newest
# commit.
if ! refs=$(gh api --paginate "repos/$GITHUB_REPOSITORY/git/matching-refs/heads/$prefix" \
  --jq '.[] | "\(.ref) \(.object.sha)"' 2>&1); then
  echo "$refs"
  echo "::error::Could not list the release branches of $VM_NAME, which are the branches named $prefix* (GitHub's answer is above)."
  exit 1
fi

branches=()
while read -r ref head; do
  branch=${ref#refs/heads/}
  suffix=${branch#"$prefix"}
  if [ -z "$suffix" ] || [[ "$suffix" == */* ]]; then
    continue
  fi
  if [ "$head" = "$SHA" ]; then
    echo "Commit $SHA is the newest commit of $branch, a release branch of $VM_NAME."
    exit 0
  fi
  branches+=("$branch")
done <<<"$refs"

# The comparison is of the branch against the commit: "ahead" means that the
# branch contains the commit.
for branch in "${branches[@]}"; do
  if ! relation=$(gh api "repos/$GITHUB_REPOSITORY/compare/$SHA...$branch?per_page=1" --jq .status 2>&1); then
    echo "$relation"
    echo "::error::Could not compare commit $SHA with the branch $branch (GitHub's answer is above)."
    exit 1
  fi
  case "$relation" in
    ahead | identical)
      echo "Commit $SHA is on $branch, a release branch of $VM_NAME."
      exit 0
      ;;
  esac
done

echo "::error::Commit $SHA is on no release branch, and $VM_NAME takes only commits of a branch named $prefix*. Set the ref input to a release branch, or to a tag on one for a rollback. To release a commit of main, create a release branch from it first: git push origin $SHA:refs/heads/$prefix<name>"
exit 1
