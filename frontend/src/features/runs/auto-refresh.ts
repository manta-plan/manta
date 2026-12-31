// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { isSessionRefused } from "../auth/session";

/**
 * Calls `refresh` at an interval and returns the cleanup. Once a reset has refused the session,
 * it calls one last time, so that the page shows that reason in place of an older error, and
 * then stops, as every refresh would fail.
 */
export function startAutoRefresh(refresh: () => void, everyMs: number): () => void {
  let isRefused = false;
  const timer = setInterval(() => {
    if (isRefused) return;
    isRefused = isSessionRefused();
    refresh();
  }, everyMs);

  return () => clearInterval(timer);
}
