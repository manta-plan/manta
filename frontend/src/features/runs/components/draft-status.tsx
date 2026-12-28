// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import type { ReactNode } from "react";
import type { DraftCheck } from "../types";

/** The row under the columns of a run, which says more about its status. */
export function StatusRow({ children }: { children: ReactNode }) {
  return (
    <div className="border-surface-700 text-surface-400 mt-3 flex items-center gap-3 border-t pt-2 text-[12px]">
      {children}
    </div>
  );
}

function describeCheck(check: DraftCheck | undefined): string {
  switch (check?.state) {
    case "failed":
      return `The inputs and settings could not be checked: ${check.error}`;
    case "checking":
      return "Checking the inputs and settings...";
    case "checked":
      return "Ready to start.";
    default:
      return "Not checked yet.";
  }
}

/**
 * What keeps a draft from starting, or else the state of the backend's check of it, with a
 * button to repeat a check that failed.
 */
export function DraftStatus({
  blockedReason,
  check,
  onRetry,
}: {
  /** What to resolve before the draft can start; null when there are no issues. */
  blockedReason: string | null;
  check: DraftCheck | undefined;
  onRetry: () => void;
}) {
  const hasFailed = check?.state === "failed";
  const hasProblem = hasFailed || blockedReason !== null;

  return (
    <StatusRow>
      <p
        className={hasProblem ? "text-red-300" : undefined}
        role={hasProblem ? "alert" : undefined}
      >
        {hasFailed ? describeCheck(check) : (blockedReason ?? describeCheck(check))}
      </p>
      {hasFailed ? (
        <button
          className="border-surface-600 text-surface-200 hover:bg-surface-700 focus-visible:outline-accent-400 shrink-0 rounded border px-2 py-1 font-medium focus-visible:outline-2"
          onClick={onRetry}
          type="button"
        >
          Retry
        </button>
      ) : null}
    </StatusRow>
  );
}
