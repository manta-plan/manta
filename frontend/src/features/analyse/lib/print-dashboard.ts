// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { showToast } from "../../../utils/toasts";

/** The class on the page while a dashboard prints; index.css prints only the dashboard under it. */
export const PRINTING_CLASS = "printing-dashboard";

const POLL_MS = 200;
// Charts finish drawing a moment after their data arrives.
const SETTLE_MS = 1000;
const GIVE_UP_MS = 25_000;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Opens the browser's print dialog for the dashboard's tabs, which `.dashboard-print-root` lays
 * out one after another, where "Save as PDF" makes the file. The page is landscape, as the grid
 * is wider than tall. Waits for every element to load first, and resolves once the dialog closes.
 * Aborting `signal` ends it without printing; so does an element still loading after `GIVE_UP_MS`.
 */
export async function printDashboard(signal: AbortSignal): Promise<void> {
  const page = document.createElement("style");
  page.textContent = "@page { size: A4 landscape; margin: 10mm }";
  document.head.append(page);
  document.documentElement.classList.add(PRINTING_CLASS);
  const closed = new Promise<void>((resolve) =>
    window.addEventListener("afterprint", () => resolve(), { once: true }),
  );
  try {
    const started = Date.now();
    await sleep(POLL_MS);
    // A loading element shows a skeleton, or a thin bar while it refreshes; both are status regions.
    while (
      !signal.aborted &&
      document.querySelector('.dashboard-print-root [role="status"]:not([data-settled])')
    ) {
      if (Date.now() - started >= GIVE_UP_MS) {
        showToast({
          title: "Export cancelled: an element is still loading. Try again in a moment.",
        });
        return;
      }
      await sleep(POLL_MS);
    }
    await sleep(SETTLE_MS);
    if (signal.aborted) return;
    window.print();
    await closed;
  } finally {
    document.documentElement.classList.remove(PRINTING_CLASS);
    page.remove();
  }
}
