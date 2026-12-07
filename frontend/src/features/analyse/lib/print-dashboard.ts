// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

/** The class on the page while a dashboard prints; index.css prints only the dashboard under it. */
export const PRINTING_CLASS = "printing-dashboard";

// Charts finish drawing a moment after they are laid out at the paper's width.
const SETTLE_MS = 800;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Opens the browser's print dialog for the dashboard's open tab, where "Save as PDF" makes the
 * file. The page is landscape, as the grid is wider than tall. Resolves once the dialog closes.
 */
export async function printDashboard(): Promise<void> {
  const page = document.createElement("style");
  page.textContent = "@page { size: A4 landscape; margin: 10mm }";
  document.head.append(page);
  document.documentElement.classList.add(PRINTING_CLASS);
  const closed = new Promise<void>((resolve) =>
    window.addEventListener("afterprint", () => resolve(), { once: true }),
  );
  try {
    await sleep(SETTLE_MS);
    window.print();
    await closed;
  } finally {
    document.documentElement.classList.remove(PRINTING_CLASS);
    page.remove();
  }
}
