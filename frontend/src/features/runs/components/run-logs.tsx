// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { Button } from "@base-ui/react/button";
import { useEffect, useId, useRef, useState } from "react";
import { FiRefreshCw } from "react-icons/fi";
import { Segmented } from "../../../components/segmented";
import { getRunLogStepNames, getStepLogLines } from "../run-draft";
import { isRunFinished } from "../status";
import type { ExpandedRunState } from "../types";

// A run's details refresh at this interval until the run is finished.
export const runDetailsRefreshMs = 10_000;

type RunLogsSectionProps = {
  state: ExpandedRunState;
  /** Reads the run again, with the log of `step` when that of a step is shown. */
  onRefresh: (step: string | null) => void;
  /** Where the lines are shown; the table row caps their height. */
  logClassName: string;
  /** With `status`, refreshes every this many ms until the run is finished. */
  autoRefreshMs?: number;
  /** The run's current status; decides when auto-refresh stops. */
  status?: string;
};

// The tab of the playbook's own log. No step has this name: a step's name is never empty.
const playbookTab = "";

/**
 * Whether reading the run again can show anything new: its status is unknown or can still
 * change, or the last read failed and is worth retrying. A finished run's log is complete.
 */
function canRefresh(status: string | undefined, error: string | null) {
  return status === undefined || !isRunFinished(status) || error !== null;
}

// The log of a run with its Refresh button while there is something to refresh, shared by the
// table row and the run workspace.
// The playbook's own log shows first, and each step that runs a block has a tab for its log.
export function RunLogsSection({
  state,
  onRefresh,
  logClassName,
  autoRefreshMs,
  status,
}: RunLogsSectionProps) {
  const [selectedStep, setSelectedStep] = useState<string | null>(null);
  const panelId = useId();
  const stepNames = getRunLogStepNames(state.steps);
  const lines =
    selectedStep === null
      ? (state.logs?.logs ?? [])
      : getStepLogLines(state.stepLogs, selectedStep);

  function refresh() {
    onRefresh(selectedStep);
  }

  function selectTab(tab: string) {
    const step = tab === playbookTab ? null : tab;

    setSelectedStep(step);
    onRefresh(step);
  }

  // Read through a ref so a new callback each render doesn't restart the timer.
  const refreshRef = useRef(refresh);
  useEffect(() => {
    refreshRef.current = refresh;
  });
  const isLoadingRef = useRef(state.isLoading);
  useEffect(() => {
    isLoadingRef.current = state.isLoading;
  });

  const shouldPoll = autoRefreshMs !== undefined && status !== undefined && !isRunFinished(status);
  useEffect(() => {
    if (!shouldPoll) return;
    const timer = setInterval(() => {
      // Skip a tick while the previous refresh is still in flight.
      if (!isLoadingRef.current) refreshRef.current();
    }, autoRefreshMs);
    return () => clearInterval(timer);
  }, [shouldPoll, autoRefreshMs]);

  return (
    <section>
      <div className="flex items-center justify-between gap-3">
        <h3 className="text-surface-400 text-[11px] font-semibold tracking-wide uppercase">Logs</h3>
        {canRefresh(status, state.error) ? (
          <Button
            aria-label="Refresh run details"
            className="border-surface-600 text-surface-200 hover:bg-surface-700 focus-visible:outline-accent-400 inline-flex h-7 items-center gap-1.5 rounded border px-2 text-[12px] font-medium transition focus-visible:outline-2 focus-visible:outline-offset-2 disabled:cursor-not-allowed disabled:opacity-50"
            disabled={state.isLoading}
            onClick={refresh}
          >
            <FiRefreshCw
              className={`size-3 ${state.isLoading ? "animate-spin" : ""}`}
              aria-hidden="true"
            />
            {state.isLoading ? "Refreshing..." : "Refresh"}
          </Button>
        ) : null}
      </div>
      {stepNames.length === 0 ? null : (
        <Segmented
          ariaLabel="Log shown"
          className="mt-2 w-fit"
          kind="tabs"
          onChange={selectTab}
          options={[
            {
              value: playbookTab,
              label: "Playbook",
              title: "The log of the playbook's own run, without the lines of its steps",
            },
            ...stepNames.map((name) => ({ value: name, label: name })),
          ]}
          panelId={panelId}
          value={selectedStep ?? playbookTab}
        />
      )}
      <div id={panelId} role={stepNames.length === 0 ? undefined : "tabpanel"}>
        {state.error === null ? null : (
          <p className="mt-2 font-sans text-[12px] text-red-300" role="alert">
            {state.error}
          </p>
        )}
        {lines === undefined && state.isLoading ? (
          <p className="text-surface-400 mt-2 text-[12px]">Loading the log...</p>
        ) : lines !== undefined && lines.length > 0 ? (
          <pre
            className={`bg-surface-950 text-surface-300 mt-2 overflow-auto rounded p-3 font-mono text-[11px] leading-5 ${logClassName}`}
          >
            {lines.join("\n")}
          </pre>
        ) : state.error === null ? (
          <p className="text-surface-400 mt-2 text-[12px]">No logs are available yet.</p>
        ) : null}
      </div>
    </section>
  );
}
