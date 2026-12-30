// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import clsx from "clsx";
import { Link, useParams } from "wouter";
import { projectRunHref } from "../../project/lib/project-route";
import { isRunFailed, isStepSkipped } from "../status";
import type { RunStep } from "../types";
import { RunStatusBadge } from "./run-status-badge";

/** The warning shown when a run's steps did not load although its detail and logs did. */
export function RunStepsWarning({ message, hasSteps }: { message: string; hasSteps: boolean }) {
  return (
    <p className="text-[12px] text-amber-300" role="alert">
      {hasSteps
        ? `Could not refresh the blocks, so they may be out of date: ${message}`
        : `Could not load the blocks: ${message}`}
    </p>
  );
}

function RunStepResult({ step }: { step: RunStep }) {
  return (
    <>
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
          <span className="text-surface-200 font-mono break-all">{step.output.revision_uuid}</span>
        </p>
      )}
    </>
  );
}

export function RunStepLogDetails({ step }: { step: RunStep }) {
  const { projectId } = useParams<{ projectId: string }>();
  const source = step.cached_from;

  return (
    <div className="text-surface-400 flex flex-wrap items-baseline gap-x-4 text-[11px]">
      <span className="mt-1.5 break-all">{step.block}</span>
      {step.cached && source !== null ? (
        <Link
          className="text-accent-400 focus-visible:outline-accent-400 mt-1.5 break-all hover:underline focus-visible:outline-2"
          href={projectRunHref(projectId, source.run_uuid)}
        >
          Reused from {source.step} in run {source.run_uuid.slice(0, 8)}
        </Link>
      ) : null}
      <RunStepResult step={step} />
    </div>
  );
}

export function RunStepsSection({ steps }: { steps: RunStep[] }) {
  return (
    <section>
      <h3 className="text-surface-400 text-[11px] font-semibold tracking-wide uppercase">Blocks</h3>
      {steps.length === 0 ? (
        <p className="text-surface-400 mt-2 text-[12px]">This playbook has no blocks.</p>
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
              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0 truncate">
                  <span className="text-surface-50 text-[12px] font-semibold">{step.name}</span>
                  <span className="text-surface-400 ml-2 text-[11px]">
                    {step.block ?? "Nested playbook"}
                  </span>
                </div>
                <RunStatusBadge
                  status={step.status}
                  cached={step.cached}
                  cachedFrom={step.cached_from}
                />
              </div>
              <RunStepResult step={step} />
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
