// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { checkInstance } from "./instance";
import { clearDeploymentNotice, getDeploymentNotice, showDeploymentNotice } from "./notice";
import { checkVersion } from "./version";

const firstWaitMs = 2_000;
const longestWaitMs = 15_000;

let waiting = false;

/**
 * Called when a request fails without any answer, which is what a deployment does
 * while it stops the stack. Tells the user that Manta is restarting, asks `/v1/health`
 * until it answers, and then checks what the answer says about the instance and its
 * version. A request that the page itself cancelled, or that failed with no network,
 * is not a restart.
 */
export function noteRequestFailed(error: unknown) {
  if (waiting || isCancelled(error) || navigator.onLine === false) {
    return;
  }

  waiting = true;
  showDeploymentNotice("restarting");
  void waitForBackend().finally(() => {
    waiting = false;
  });
}

async function waitForBackend() {
  for (let waitMs = firstWaitMs; ; waitMs = Math.min(waitMs * 2, longestWaitMs)) {
    await new Promise((resolve) => setTimeout(resolve, waitMs));

    try {
      const response = await fetch("/v1/health", { cache: "no-store" });

      checkInstance(response);
      checkVersion(response);
      if (response.ok || getDeploymentNotice() !== "restarting") {
        clearDeploymentNotice("restarting");

        return;
      }
    } catch {
      // Still down: wait and ask again.
    }
  }
}

function isCancelled(error: unknown) {
  return error instanceof DOMException && error.name === "AbortError";
}
