// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { useSyncExternalStore } from "react";

/** What a deployment did to the instance that this tab talks to. */
export type DeploymentNotice = "instance-reset";

let currentNotice: DeploymentNotice | null = null;
const listeners = new Set<() => void>();

/** Shows the banner for `notice`. It stays until the user refreshes the page. */
export function showDeploymentNotice(notice: DeploymentNotice) {
  if (currentNotice === notice) {
    return;
  }

  currentNotice = notice;
  listeners.forEach((listener) => listener());
}

export function getDeploymentNotice(): DeploymentNotice | null {
  return currentNotice;
}

export function useDeploymentNotice(): DeploymentNotice | null {
  return useSyncExternalStore(subscribe, getDeploymentNotice, getDeploymentNotice);
}

/** Forgets the notice, for tests: in the app only a page refresh ends it. */
export function resetDeploymentNotice() {
  currentNotice = null;
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void) {
  listeners.add(listener);

  return () => {
    listeners.delete(listener);
  };
}
