// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { useSyncExternalStore } from "react";
import { showToast } from "../../utils/toasts";
import { useTourUserId } from "../tours/first-use";

const SEEN_BETA_LIMITS_STORAGE_PREFIX = "manta.seen-beta-limits.";

const dismissedThisVisit = new Set<string>();
const listeners = new Set<() => void>();

function storageKey(userId: string) {
  return `${SEEN_BETA_LIMITS_STORAGE_PREFIX}${userId}`;
}

/**
 * Whether `userId` has yet to read the beta's limits in this browser. Storage that cannot be
 * read counts as read, so the dialog never comes back on every visit; Help > About keeps the text.
 */
export function betaLimitsDue(userId: string): boolean {
  if (dismissedThisVisit.has(userId)) return false;
  try {
    return window.localStorage.getItem(storageKey(userId)) === null;
  } catch {
    return false;
  }
}

/** Records that `userId` has read the beta's limits; the dialog closes even when that cannot be saved. */
export function markBetaLimitsSeen(userId: string) {
  dismissedThisVisit.add(userId);
  try {
    window.localStorage.setItem(storageKey(userId), "true");
  } catch {
    showToast({
      title: "Could not save that you read the beta's limits",
      description: "They may appear again on your next visit.",
    });
  }
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Whether the signed-in user's beta-limits dialog is due; first-use tours wait until it closes. */
export function useBetaLimitsDue(): boolean {
  const userId = useTourUserId();
  return useSyncExternalStore(
    subscribe,
    () => userId !== null && betaLimitsDue(userId),
    () => userId !== null && betaLimitsDue(userId),
  );
}
