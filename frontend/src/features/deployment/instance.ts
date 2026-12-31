// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { showDeploymentNotice } from "./notice";

const instanceIdHeader = "X-Manta-Instance-Id";

let knownInstanceId: string | null = null;
let latestInstanceId: string | null = null;

/**
 * Compares the instance that answered with the one that answered first in this tab.
 * The backend creates the ID with its database, so a different one means that a
 * deployment reset the data since this tab last heard from the instance.
 * A response without the header, such as one that a proxy made, says nothing.
 */
export function checkInstance(response: Response) {
  const instanceId = response.headers.get(instanceIdHeader);

  if (instanceId === null) {
    return;
  }

  latestInstanceId = instanceId;

  if (knownInstanceId === null) {
    knownInstanceId = instanceId;
  } else if (instanceId !== knownInstanceId) {
    showDeploymentNotice("instance-reset");
  }
}

/** The instance that answered last, null when none has named itself yet. */
export function getInstanceId(): string | null {
  return latestInstanceId;
}

/** Forgets the instance this tab knows, for tests. */
export function forgetInstance() {
  knownInstanceId = null;
  latestInstanceId = null;
}
