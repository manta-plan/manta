// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import clsx from "clsx";
import { getOwn } from "../run-draft";
import { isRunFailed, isStepSkipped } from "../status";
import type { RunDebugFilesListing, RunStep } from "../types";
import { RunDebugFiles } from "./run-debug-files";
import { RunStatusBadge } from "./run-status-badge";

// The steps of a run's playbook with the state of each, shared by the table row and the run
// workspace. A skipped step is dimmed; a failed one shows why it failed.
/** The warning shown when a run's steps did not load although its detail and logs did. */
export function RunStepsWarning({ message, hasSteps }: { message: string; hasSteps: boolean }) {
  return (
    <p className="text-[12px] text-amber-300" role="alert">
      {hasSteps
        ? `Could not refresh the steps, so they may be out of date: ${message}`
        : `Could not load the steps: ${message}`}
    </p>
  );
}

type RunStepsSectionProps = {
  runId: string;
  steps: RunStep[];
  debugFiles: Record<string, RunDebugFilesListing>;
};

export function RunStepsSection({ runId, steps, debugFiles }: RunStepsSectionProps) {
  return (
    <section>
      <h3 className="text-surface-400 text-[11px] font-semibold tracking-wide uppercase">Steps</h3>
      {steps.length === 0 ? (
        <p className="text-surface-400 mt-2 text-[12px]">This playbook has no steps.</p>
      ) : (
        <ol className="mt-2 grid gap-1.5">
          {steps.map((step) => (
            <li
              className={clsx(
                "border-surface-700 bg-surface-800 rounded border px-3 py-2",
                isStepSkipped(step.status) && "border-dashed opacity-60",
              )}
              key={step.name}
            >
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0 truncate">
                  <span className="text-surface-50 text-[12px] font-semibold">{step.name}</span>
                  <span className="text-surface-400 ml-2 text-[11px]">
                    {step.block ?? "Nested playbook"}
                  </span>
                </div>
                <div className="flex shrink-0 flex-col items-end gap-1.5">
                  <RunStatusBadge status={step.status} />
                  {step.debug ? (
                    <RunDebugFiles
                      listing={getOwn(debugFiles, step.name)}
                      runId={runId}
                      step={step}
                    />
                  ) : null}
                </div>
              </div>
              {isRunFailed(step.status) && step.message !== null ? (
                <pre
                  className="mt-2 font-mono text-[11px] leading-5 break-words whitespace-pre-wrap text-red-300"
                  role="alert"
                >
                  {step.message}
                </pre>
              ) : null}
              {step.output === null ? null : (
                <p className="text-surface-400 mt-1.5 text-[11px]">
                  Output revision{" "}
                  <span className="text-surface-200 font-mono break-all">
                    {step.output.revision_uuid}
                  </span>
                </p>
              )}
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
