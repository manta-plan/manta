// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { checkInstance } from "./instance";
import { getDeploymentNotice } from "./notice";
import { noteRequestFailed } from "./restart";
import { checkVersion } from "./version";

const checkEveryMs = 60_000;

/**
 * Asks `/v1/health` about the instance at an interval while the page is in view, and
 * whenever it comes back into view or online, so that a tab nobody uses still hears of a
 * deployment. An answer goes through the same checks as any other response, and no answer
 * is a restart. Nothing is asked while a banner already shows. Returns the cleanup.
 */
export function watchForDeployment(): () => void {
  const check = () => {
    if (document.visibilityState !== "visible" || getDeploymentNotice() !== null) {
      return;
    }

    fetch("/v1/health", { cache: "no-store" }).then((response) => {
      checkInstance(response);
      checkVersion(response);
    }, noteRequestFailed);
  };

  const timer = setInterval(check, checkEveryMs);
  document.addEventListener("visibilitychange", check);
  window.addEventListener("online", check);

  return () => {
    clearInterval(timer);
    document.removeEventListener("visibilitychange", check);
    window.removeEventListener("online", check);
  };
}
