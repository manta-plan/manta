// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { FiRefreshCw } from "react-icons/fi";
import { LuCircleAlert, LuCircleDashed } from "react-icons/lu";
import type { DraftCheck } from "../types";

const className =
  "border-surface-600 bg-surface-800/50 text-surface-400 flex items-center gap-2 rounded-lg border border-dashed p-3 text-[12px]";

function describeCheck(check: DraftCheck | undefined): string {
  if (check === undefined) {
    return "Not started yet.";
  }

  if (check.state === "outdated") {
    return "Changed since the last check.";
  }

  if (check.state === "checking") {
    return "Checking the inputs and settings...";
  }

  if (check.answer?.valid === false) {
    if (check.answer.skipped_steps !== null) {
      return "Not ready to start. Resolve the issues first.";
    }

    return check.plan === null
      ? "Not ready to start. The flow shows every step until the inputs are valid."
      : "Not ready to start. The flow shows the steps for the last valid inputs.";
  }

  return "Not started yet. Review the Planned Flow, then Start.";
}

/** The state of the backend's check of a draft, with a button to repeat one that failed. */
export function DraftCheckNotice({
  check,
  onRetry,
}: {
  check: DraftCheck | undefined;
  onRetry: () => void;
}) {
  if (check?.state === "failed") {
    return (
      <div className={className}>
        <LuCircleAlert className="shrink-0 text-red-300" size={16} aria-hidden="true" />
        <p className="mr-auto text-red-300" role="alert">
          The inputs and settings could not be checked: {check.error}
        </p>
        <button
          className="border-surface-600 text-surface-200 hover:bg-surface-700 focus-visible:outline-accent-400 shrink-0 rounded border px-2 py-1 font-medium focus-visible:outline-2"
          onClick={onRetry}
          type="button"
        >
          Retry
        </button>
      </div>
    );
  }

  return (
    <div className={className}>
      {check?.state === "checking" ? (
        <FiRefreshCw className="size-4 shrink-0 animate-spin" aria-hidden="true" />
      ) : (
        <LuCircleDashed className="text-surface-500 shrink-0" size={16} aria-hidden="true" />
      )}
      {describeCheck(check)}
    </div>
  );
}
