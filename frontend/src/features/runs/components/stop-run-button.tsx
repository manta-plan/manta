// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { useEffect, useState } from "react";
import { FiSquare } from "react-icons/fi";
import { ConfirmDialog } from "../../../components/confirm-dialog";
import { isRunStoppable } from "../status";
import { useRunsStore } from "../store/runs-store";

// How long a failed stop stays on screen.
const stopErrorVisibilityMs = 10_000;

type StopRunButtonProps = {
  runId: string;
  runName: string;
  status: string;
  className?: string;
};

// Stops a run that has not finished, after the user confirms it. Shows nothing for any other
// run, so a row or a header can place it without asking for the status itself.
export function StopRunButton({ runId, runName, status, className = "" }: StopRunButtonProps) {
  const [isConfirmOpen, setIsConfirmOpen] = useState(false);
  const isStopping = useRunsStore((s) => s.stoppingRunIds[runId] === true);
  const stopRun = useRunsStore((s) => s.stopRun);

  // Closes the dialog when the request ends: stopRun itself resolves only after the reads that
  // follow, and until then "Cancel run" would be clickable again.
  useEffect(() => {
    if (!isStopping) {
      setIsConfirmOpen(false);
    }
  }, [isStopping]);

  if (!isRunStoppable(status) && !isStopping && !isConfirmOpen) {
    return null;
  }

  return (
    <>
      <button
        aria-label={`Cancel run ${runName}`}
        className={`border-danger-500/40 text-danger-500 hover:bg-danger-500/10 focus-visible:outline-accent-400 inline-flex h-7 shrink-0 items-center gap-1.5 rounded border px-2 text-[12px] font-medium focus-visible:outline-2 focus-visible:outline-offset-2 disabled:cursor-not-allowed disabled:opacity-50 ${className}`}
        disabled={isStopping}
        onClick={() => setIsConfirmOpen(true)}
        type="button"
      >
        <FiSquare className="size-3" aria-hidden="true" />
        {isStopping ? "Cancelling..." : "Cancel run"}
      </button>
      <ConfirmDialog
        cancelLabel="Keep run"
        confirmLabel="Cancel run"
        confirmingLabel="Cancelling..."
        description={`Cancel run ${runName}? It ends without a result and cannot be resumed.`}
        isConfirming={isStopping}
        onConfirm={() => void stopRun(runId)}
        onOpenChange={(open) => !open && !isStopping && setIsConfirmOpen(false)}
        open={isConfirmOpen}
        title="Cancel run"
      />
    </>
  );
}

// Why the last request to stop a run failed, for a limited time. With `runId`, only for that run.
export function StopRunError({ runId, className = "" }: { runId?: string; className?: string }) {
  const stopError = useRunsStore((s) => s.stopError);
  const clearStopError = useRunsStore((s) => s.clearStopError);

  useEffect(() => {
    if (stopError === null) {
      return;
    }

    const timer = setTimeout(clearStopError, stopErrorVisibilityMs);

    return () => clearTimeout(timer);
  }, [stopError, clearStopError]);

  if (stopError === null || (runId !== undefined && stopError.runId !== runId)) {
    return null;
  }

  return (
    <div className={`bg-red-500/10 text-[12px] text-red-300 ${className}`} role="alert">
      {stopError.message}
    </div>
  );
}
