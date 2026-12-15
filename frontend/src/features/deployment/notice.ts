// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { useSyncExternalStore } from "react";

/** What a deployment did to the instance that this tab talks to. */
export type DeploymentNotice = "restarting" | "new-version" | "instance-reset";

// What the user most needs to hear comes last: a reset says more than a new version, and
// a new version says more than a restart that is over.
const noticeOrder: DeploymentNotice[] = ["restarting", "new-version", "instance-reset"];

let currentNotice: DeploymentNotice | null = null;
const listeners = new Set<() => void>();

/** Shows the banner for `notice`, unless one that says more is showing. */
export function showDeploymentNotice(notice: DeploymentNotice) {
  if (currentNotice !== null && noticeOrder.indexOf(currentNotice) >= noticeOrder.indexOf(notice)) {
    return;
  }

  setNotice(notice);
}

/** Takes the banner for `notice` down, when it is the one showing. */
export function clearDeploymentNotice(notice: DeploymentNotice) {
  if (currentNotice === notice) {
    setNotice(null);
  }
}

export function getDeploymentNotice(): DeploymentNotice | null {
  return currentNotice;
}

export function useDeploymentNotice(): DeploymentNotice | null {
  return useSyncExternalStore(subscribe, getDeploymentNotice, getDeploymentNotice);
}

/** Forgets the notice, for tests: in the app only a page refresh ends a notice that stays. */
export function resetDeploymentNotice() {
  setNotice(null);
}

function setNotice(notice: DeploymentNotice | null) {
  currentNotice = notice;
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void) {
  listeners.add(listener);

  return () => {
    listeners.delete(listener);
  };
}
