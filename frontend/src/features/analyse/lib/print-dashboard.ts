// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { showToast } from "../../../utils/toasts";

/** The class on the page while a dashboard prints; index.css prints only the dashboard under it. */
export const PRINTING_CLASS = "printing-dashboard";

const POLL_MS = 200;
// Charts finish drawing a moment after their data arrives.
const SETTLE_MS = 1000;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Opens the browser's print dialog for the dashboard's tabs, which `.dashboard-print-root` lays
 * out one after another, where "Save as PDF" makes the file. The page is landscape, as the grid
 * is wider than tall. Waits for every element to load first, and resolves once the dialog closes.
 */
export async function printDashboard(
  signal: AbortSignal,
  onPending: (count: number) => void,
): Promise<void> {
  const pending = () =>
    document.querySelectorAll('.dashboard-print-root [role="status"]:not([data-settled])').length;
  while (!signal.aborted) {
    const count = pending();
    onPending(count);
    await sleep(count ? POLL_MS : SETTLE_MS);
    if (!count && !pending()) break;
  }
  if (signal.aborted) return;
  if (document.querySelector('.dashboard-print-root [role="alert"]')) {
    showToast({
      title:
        "Export cancelled: a dashboard element failed to load. Check the dashboard and try again.",
    });
    return;
  }
  const page = document.createElement("style");
  page.textContent = "@page { size: A4 landscape; margin: 10mm }";
  document.head.append(page);
  document.documentElement.classList.add(PRINTING_CLASS);
  const closed = new Promise<void>((resolve) => {
    window.addEventListener("afterprint", () => resolve(), { once: true, signal });
    signal.addEventListener("abort", () => resolve(), { once: true });
  });
  try {
    window.print();
    await closed;
  } finally {
    document.documentElement.classList.remove(PRINTING_CLASS);
    page.remove();
  }
}
