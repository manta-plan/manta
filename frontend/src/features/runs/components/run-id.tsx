// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { useEffect, useState } from "react";
import { LuCheck, LuCopy } from "react-icons/lu";
import { useLocation } from "wouter";
import { projectInspectHref } from "../../project/lib/project-route";
import { useCopyToClipboard } from "../../project/lib/use-copy-to-clipboard";
import { useProjectStore } from "../../project/store/project-store";
import { inspectResultName } from "../run-scenario";
import type { RunListItem } from "../types";
import { shortRunId } from "../utils";

export function InspectRunButton({ projectId, run }: { projectId: string; run: RunListItem }) {
  const [, navigate] = useLocation();
  const record = useProjectStore((s) => s.record);
  const showScenario = useProjectStore((s) => s.showScenario);
  const switching = useProjectStore((s) => s.switchingScenario);
  const [requested, setRequested] = useState<string | null>(null);
  const result =
    record?.handle.project === projectId ? inspectResultName(record.info, run) : undefined;
  const opening = requested === result && switching === result;
  const ready = requested === result && record?.scenario === result && switching === null;

  useEffect(() => {
    if (ready) navigate(projectInspectHref(projectId));
  }, [ready, navigate, projectId]);

  if (!result) {
    if (run.status !== "COMPLETED" || record?.handle.project !== projectId) return null;
    return (
      <span className="text-surface-400 inline-block px-2 text-[12px]">
        Results unavailable in this record
      </span>
    );
  }
  const label = opening
    ? "Opening…"
    : requested === result && !ready
      ? "Couldn't open. Retry"
      : "Inspect results";
  return (
    <button
      type="button"
      className="text-accent-200 hover:bg-accent-600/15 focus-visible:outline-accent-400 inline-flex h-7 shrink-0 items-center rounded px-2 text-[12px] font-medium focus-visible:outline-2"
      aria-label={`${label} for run ${shortRunId(run.id)}`}
      aria-live="polite"
      disabled={switching !== null}
      onClick={() => {
        setRequested(result);
        showScenario(result);
      }}
    >
      {label}
    </button>
  );
}

/**
 * A run's id in short (`shortRunId`), as the run's results are named on Inspect and Analyse,
 * with a button that copies the whole uuid.
 */
export function RunId({ uuid }: { uuid: string }) {
  const { copied, copy } = useCopyToClipboard();
  const label = copied ? "Copied the full run ID" : "Copy the full run ID";
  return (
    <span className="inline-flex items-center gap-1.5">
      <span className="font-mono" title={uuid}>
        {shortRunId(uuid)}
      </span>
      <button
        type="button"
        title={label}
        aria-label={label}
        onClick={() => copy(uuid)}
        className="text-surface-400 hover:text-surface-100 focus-visible:ring-accent-500 shrink-0 cursor-pointer rounded p-0.5 outline-none focus-visible:ring-1"
      >
        {copied ? <LuCheck size={12} /> : <LuCopy size={12} />}
      </button>
    </span>
  );
}
