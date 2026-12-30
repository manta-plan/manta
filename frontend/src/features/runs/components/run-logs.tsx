// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { Button } from "@base-ui/react/button";
import { Tabs } from "@base-ui/react/tabs";
import { useEffect, useId, useRef, useState } from "react";
import { FiRefreshCw } from "react-icons/fi";
import { Segmented } from "../../../components/segmented";
import { startAutoRefresh } from "../auto-refresh";
import { getRunLogStepNames, getStepLogLines } from "../run-draft";
import { formatRunStatus, isRunFailed, isRunFinished, normalizeRunStatus } from "../status";
import type { ExpandedRunState } from "../types";
import { RunStatusBadge } from "./run-status-badge";
import { RunStepLogDetails, RunStepsWarning } from "./run-steps";

// A run's details refresh at this interval until the run is finished.
export const runDetailsRefreshMs = 10_000;

type RunLogsSectionProps = {
  state: ExpandedRunState;
  /** Reads the run again, with the log of `step` when that of a step is shown. */
  onRefresh: (step: string | null) => void;
  layout: "table" | "drawer";
  /** With `status`, refreshes every this many ms until the run is finished. */
  autoRefreshMs?: number;
  /** The run's current status; decides when auto-refresh stops. */
  status?: string;
};

// The tab of the playbook's own log. No step has this name: a step's name is never empty.
const playbookTab = "";
const playbookTitle = "The log of the playbook's own run, without the lines of its blocks";
const tabClassName =
  "text-surface-300 hover:bg-surface-800 focus-visible:outline-accent-400 aria-selected:border-accent-400 aria-selected:bg-surface-800 aria-selected:text-surface-50 flex shrink-0 items-center gap-2 border-b-2 border-transparent px-3 py-1.5 text-xs font-medium whitespace-nowrap focus-visible:-outline-offset-2 focus-visible:outline-2 aria-disabled:cursor-not-allowed aria-disabled:opacity-60";

/**
 * Whether reading the run again can show anything new: its status is unknown or can still
 * change, or the last read failed and is worth retrying. A finished run's log is complete.
 */
function canRefresh(status: string | undefined, error: string | null) {
  return status === undefined || !isRunFinished(status) || error !== null;
}

function emptyLogMessage(status: string | undefined, stepStatus: string | undefined) {
  const canExplain = stepStatus === "NOT_STARTED" && status !== undefined;
  if (canExplain && isRunFailed(status)) {
    return `This step did not run because the run ${formatRunStatus(status).toLowerCase()}.`;
  }
  if (canExplain && normalizeRunStatus(status) === "CANCELLED") {
    return "This step did not run because the run was cancelled.";
  }
  return (status !== undefined && isRunFinished(status)) ||
    (stepStatus !== undefined && isRunFinished(stepStatus))
    ? "No logs were recorded."
    : "No logs are available yet.";
}

type RunLogContentProps = Pick<RunLogsSectionProps, "state" | "layout" | "status"> & {
  selectedStep: string | null;
};

export function RunLogContent({ state, layout, selectedStep, status }: RunLogContentProps) {
  const step = state.steps?.find((item) => item.name === selectedStep);
  const lines =
    selectedStep === null
      ? (state.logs?.logs ?? [])
      : getStepLogLines(state.stepLogs, selectedStep);

  return (
    <>
      {layout === "drawer" && (
        <>
          {state.stepsError === null ? null : (
            <RunStepsWarning hasSteps={state.steps !== null} message={state.stepsError} />
          )}
          {state.steps?.length === 0 ? (
            <p className="text-surface-400 mt-2 text-[12px]">This playbook has no blocks.</p>
          ) : null}
          {step && <RunStepLogDetails step={step} />}
        </>
      )}
      {state.error === null ? null : (
        <p className="text-danger-400 mt-2 font-sans text-[12px]" role="alert">
          {state.error}
        </p>
      )}
      {lines === undefined && state.isLoading ? (
        <p className="text-surface-400 mt-2 text-[12px]">Loading the log...</p>
      ) : lines !== undefined && lines.length > 0 ? (
        <pre
          className={`text-surface-300 mt-2 font-mono text-[11px] leading-5 ${layout === "table" ? "bg-surface-950 max-h-56 overflow-auto rounded p-3" : ""}`}
        >
          {lines.join("\n")}
        </pre>
      ) : state.error === null ? (
        <p className="text-surface-400 mt-2 text-[12px]">
          {emptyLogMessage(status, state.stepsError === null ? step?.status : undefined)}
        </p>
      ) : null}
    </>
  );
}

// The log of a run with its Refresh button while there is something to refresh, shared by the
// table row and the run workspace.
// The playbook's own log shows first, and each step that runs a block has a tab for its log.
export function RunLogsSection({
  state,
  onRefresh,
  layout,
  autoRefreshMs,
  status,
}: RunLogsSectionProps) {
  const [selectedStep, setSelectedStep] = useState<string | null>(null);
  const panelId = useId();
  const stepNames = getRunLogStepNames(state.steps);
  const value = selectedStep ?? playbookTab;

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
    return startAutoRefresh(() => {
      // Skip a tick while the previous refresh is still in flight.
      if (!isLoadingRef.current) refreshRef.current();
    }, autoRefreshMs);
  }, [shouldPoll, autoRefreshMs]);

  const heading = (
    <h3 className="text-surface-400 text-[11px] font-semibold tracking-wide uppercase">Logs</h3>
  );
  const refreshButton = canRefresh(status, state.error) ? (
    <Button
      aria-label="Refresh run details"
      className="border-surface-600 text-surface-200 hover:bg-surface-700 focus-visible:outline-accent-400 inline-flex h-7 shrink-0 items-center gap-1.5 rounded border px-2 text-[12px] font-medium transition focus-visible:outline-2 focus-visible:outline-offset-2 disabled:cursor-not-allowed disabled:opacity-50"
      disabled={state.isLoading}
      onClick={refresh}
    >
      <FiRefreshCw
        className={`size-3 ${state.isLoading ? "animate-spin" : ""}`}
        aria-hidden="true"
      />
      <span className={layout === "drawer" ? "@max-md:sr-only" : undefined}>
        {state.isLoading ? "Refreshing..." : "Refresh"}
      </span>
    </Button>
  ) : null;
  const log = (
    <RunLogContent state={state} layout={layout} selectedStep={selectedStep} status={status} />
  );

  if (layout === "drawer") {
    const logSteps = new Set(stepNames);

    return (
      <Tabs.Root
        className="@container flex h-full flex-col"
        value={value}
        onValueChange={selectTab}
      >
        <div className="border-surface-700 flex shrink-0 items-center gap-3 border-b">
          {heading}
          <Tabs.List aria-label="Log shown" className="flex min-w-0 flex-1 overflow-x-auto">
            <Tabs.Tab className={tabClassName} value={playbookTab} title={playbookTitle}>
              Playbook
            </Tabs.Tab>
            {state.steps?.map((item) => (
              <Tabs.Tab
                key={item.name}
                className={tabClassName}
                value={item.name}
                disabled={!logSteps.has(item.name)}
                title={`${item.name} · ${item.block ?? "Nested playbook"}`}
              >
                <span className="max-w-48 truncate">{item.name}</span>
                <RunStatusBadge status={item.status} cached={item.cached} />
              </Tabs.Tab>
            ))}
          </Tabs.List>
          {refreshButton}
        </div>
        <Tabs.Panel
          key={value}
          value={value}
          className="focus-visible:outline-accent-400 min-h-0 flex-1 overflow-auto focus-visible:outline-2 focus-visible:-outline-offset-2"
        >
          {log}
        </Tabs.Panel>
      </Tabs.Root>
    );
  }

  return (
    <section>
      <div className="flex items-center justify-between gap-3">
        {heading}
        {refreshButton}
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
              title: playbookTitle,
            },
            ...stepNames.map((name) => ({ value: name, label: name })),
          ]}
          panelId={panelId}
          value={value}
        />
      )}
      <div id={panelId} role={stepNames.length === 0 ? undefined : "tabpanel"}>
        {log}
      </div>
    </section>
  );
}
