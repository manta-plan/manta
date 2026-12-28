// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { useEffect, useId, useState } from "react";
import { FiCopy, FiRefreshCw, FiRotateCw } from "react-icons/fi";
import { useLocation, useParams } from "wouter";
import { projectRunHref } from "../../project/lib/project-route";
import { copyRun, type RunCopyAction } from "../copy-run";
import { useRunScenarioText } from "../run-scenario";
import { isRunFinished, isRunRerunnable } from "../status";
import { getRunStartingReason, useRunsStore } from "../store/runs-store";

// How long a failed copy stays on screen.
const copyErrorVisibilityMs = 10_000;

const buttonClassName =
  "focus-visible:outline-accent-400 inline-flex h-7 shrink-0 items-center gap-1.5 rounded border px-2 text-[12px] font-medium focus-visible:outline-2 focus-visible:outline-offset-2 disabled:cursor-not-allowed disabled:opacity-50";
const rerunClassName = `${buttonClassName} border-accent-500/40 text-accent-400 hover:bg-accent-500/10`;
const duplicateClassName = `${buttonClassName} border-surface-600 text-surface-200 hover:bg-surface-700`;

type RerunButtonProps = {
  runId: string;
  runName: string;
  status: string;
  /** The id of the run's playbook. */
  playbook: string;
  /** The scenario the run started from; null when its store no longer has it. */
  scenario: string | null;
  className?: string;
};

/**
 * Runs a finished run again. A run that ended without a result gets Re-run, which starts a copy
 * of it at once, and Duplicate; a completed run gets Duplicate, which opens the copy as a draft.
 * Shows nothing for a run that has not finished, so a row or a header can place it without
 * asking for the status itself.
 */
export function RerunButton({
  runId,
  runName,
  status,
  playbook,
  scenario,
  className = "",
}: RerunButtonProps) {
  const { projectId } = useParams<{ projectId: string }>();
  const [, navigate] = useLocation();
  const reasonId = useId();
  const scenarioText = useRunScenarioText();
  const [action, setAction] = useState<RunCopyAction | null>(null);
  const isCopying = useRunsStore((s) => s.copyingRunIds[runId] === true);
  const startingReason = useRunsStore(getRunStartingReason);
  const isPlaybookMissing = useRunsStore((s) => s.missingPlaybooks[playbook] === true);

  if (!isRunFinished(status)) {
    return null;
  }

  const blockedReason = isPlaybookMissing
    ? `The library no longer has the playbook ${playbook}, so this run cannot be run again.`
    : null;
  const isRerunnable = isRunRerunnable(status);
  const rerunBlockedReason = blockedReason ?? (isRerunnable ? startingReason : null);
  const isDisabled = blockedReason !== null || isCopying || action !== null;
  const busyLabel = isCopying ? "Copying..." : "Starting...";

  async function handleCopy(next: RunCopyAction) {
    setAction(next);

    try {
      const id = await copyRun(runId, scenarioText({ scenario }), next);

      if (id !== null) {
        navigate(projectRunHref(projectId, id));
      }
    } finally {
      setAction(null);
    }
  }

  return (
    <span className={`inline-flex shrink-0 items-center gap-2 ${className}`}>
      {isRerunnable ? (
        <button
          aria-describedby={rerunBlockedReason === null ? undefined : reasonId}
          aria-label={`Re-run ${runName}`}
          className={rerunClassName}
          disabled={isDisabled || rerunBlockedReason !== null}
          onClick={() => void handleCopy("rerun")}
          title={
            rerunBlockedReason ??
            (scenario === null
              ? "Starts a new run with the same playbook, inputs and settings, on the revision this run started from."
              : "Starts a new run with the same playbook, inputs and settings. It runs on the scenario as it is now, not as it was when this run started.")
          }
          type="button"
        >
          {action === "rerun" ? (
            <FiRefreshCw className="size-3 animate-spin" aria-hidden="true" />
          ) : (
            <FiRotateCw className="size-3" aria-hidden="true" />
          )}
          {action === "rerun" ? busyLabel : "Re-run"}
        </button>
      ) : null}
      <button
        aria-describedby={blockedReason === null ? undefined : reasonId}
        aria-label={`Duplicate ${runName}`}
        className={duplicateClassName}
        disabled={isDisabled}
        onClick={() => void handleCopy("duplicate")}
        title={
          blockedReason ??
          "Copies this run into a draft, to change before it is started as a new run."
        }
        type="button"
      >
        {action === "duplicate" ? (
          <FiRefreshCw className="size-3 animate-spin" aria-hidden="true" />
        ) : (
          <FiCopy className="size-3" aria-hidden="true" />
        )}
        {action === "duplicate" ? "Copying..." : "Duplicate"}
      </button>
      {rerunBlockedReason === null ? null : (
        <span className="sr-only" id={reasonId}>
          {rerunBlockedReason}
        </span>
      )}
    </span>
  );
}

// Why the last copy of a run failed, for a limited time. With `runId`, only for that run.
export function CopyRunError({ runId, className = "" }: { runId?: string; className?: string }) {
  const copyError = useRunsStore((s) => s.copyError);
  const clearCopyError = useRunsStore((s) => s.clearCopyError);

  useEffect(() => {
    if (copyError === null) {
      return;
    }

    const timer = setTimeout(clearCopyError, copyErrorVisibilityMs);

    return () => clearTimeout(timer);
  }, [copyError, clearCopyError]);

  if (copyError === null || (runId !== undefined && copyError.runId !== runId)) {
    return null;
  }

  return (
    <div className={`bg-danger-500/10 text-danger-400 text-[12px] ${className}`} role="alert">
      {copyError.message}
    </div>
  );
}
