#!/usr/bin/env bash

# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

# Checks that a commit may be deployed to the release instance, before anything
# is built or created.
#
#   RELEASE_BRANCH=release/mvp-beta SHA=<commit> VM_NAME=app \
#     GH_TOKEN=<token> scripts/deploy/check-release-ref.sh
#
# The release instance is the VM for which the Deploy workflow sets
# RELEASE_BRANCH. It takes only commits of that branch, so a commit of main or
# of a feature branch cannot reach it through a wrong `ref` input. The check
# looks at the commit and not at the name typed into `ref`, so a tag on the
# branch passes: that is how a rollback names an earlier deployment.
#
# With RELEASE_BRANCH empty the VM is not the release instance, and every
# commit passes.
#
# The branch must be named release/<name>, because tag-release.sh makes the
# tags of the instance from <name>.
set -euo pipefail

: "${SHA:?}" "${VM_NAME:?}" "${GITHUB_REPOSITORY:?}"

branch=${RELEASE_BRANCH:-}
if [ -z "$branch" ]; then
  echo "$VM_NAME is not the release instance, so any commit can be deployed to it."
  exit 0
fi

if ! [[ "$branch" =~ ^release/[a-z0-9]([a-z0-9.-]*[a-z0-9])?$ ]]; then
  echo "::error::RELEASE_BRANCH is '$branch', which is not a release branch name. Write release/ and a name of lowercase letters, digits, dots and hyphens, such as release/mvp-beta, where .github/workflows/deploy.yml sets RELEASE_BRANCH."
  exit 1
fi

# The comparison is of the branch against the commit: "ahead" and "identical"
# mean that the branch contains the commit.
if ! relation=$(gh api "repos/$GITHUB_REPOSITORY/compare/$SHA...$branch?per_page=1" --jq .status 2>&1); then
  echo "$relation"
  echo "::error::Could not compare commit $SHA with the branch $branch (GitHub's answer is above). Check that the branch exists: its name is set as RELEASE_BRANCH in .github/workflows/deploy.yml."
  exit 1
fi

case "$relation" in
  ahead | identical)
    echo "Commit $SHA is on $branch, the release branch of $VM_NAME."
    ;;
  *)
    echo "::error::Commit $SHA is not on $branch, and $VM_NAME takes only commits of that branch. Set the ref input to $branch, or to a tag on it for a rollback. To get a commit of main onto $VM_NAME, cherry-pick it to $branch in a PR first."
    exit 1
    ;;
esac
