// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { showDeploymentNotice } from "./notice";

const commitHeader = "X-Manta-Commit";
const commitPattern = /^[0-9a-f]{7,40}$/;

/**
 * Compares the commit that the backend runs with the one this bundle was built from.
 * A deployment replaces both, so a tab that was open before it runs the old bundle
 * against the new backend. Nothing is said when either side has no commit to compare:
 * a stack that builds its images locally has none, and the bundle then calls its own
 * commit "unknown".
 */
export function checkVersion(response: Response, bundleCommit = __APP_VERSION__) {
  const backendCommit = response.headers.get(commitHeader);

  if (
    backendCommit === null ||
    !commitPattern.test(backendCommit) ||
    !commitPattern.test(bundleCommit)
  ) {
    return;
  }

  if (!backendCommit.startsWith(bundleCommit) && !bundleCommit.startsWith(backendCommit)) {
    showDeploymentNotice("new-version");
  }
}
