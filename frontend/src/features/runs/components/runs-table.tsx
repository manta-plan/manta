// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { Button } from "@base-ui/react/button";
import { Fragment } from "react";
import { FiChevronDown } from "react-icons/fi";
import { Link, useParams } from "wouter";
import { projectRunHref } from "../../project/lib/project-route";
import { ColumnPicker } from "../../level/table/column-picker";
import type { ExpandedRunState, RunListItem } from "../types";
import { formatRunDuration, formatRunStartedAt, runDisplayName, shortRunId } from "../utils";
import { useRunScenarioText } from "../run-scenario";
import { usePlaybookName } from "../playbook-name";
import { RerunButton } from "./rerun-button";
import { RunDetailsPanel } from "./run-details-panel";
import { InspectRunButton, RunId } from "./run-id";
import { RunNameEditor } from "./run-name-editor";
import { RunStatusFilter } from "./run-filter-drawer";
import { RunStatusBadge } from "./run-status-badge";
import { StopRunButton } from "./stop-run-button";

const optionalColumns = [
  "Playbook",
  "Scenario",
  "Status",
  "Started",
  "Duration",
  "Trigger",
  "Owner",
] as const;
const runColumns = ["Run", ...optionalColumns, "Details"].map((header) => ({ header }));

export function RunColumnPicker({
  hidden,
  onChange,
}: {
  hidden: string[];
  onChange: (hidden: string[]) => void;
}) {
  return (
    <ColumnPicker
      columns={runColumns}
      hidden={new Set(hidden)}
      onChange={onChange}
      fixed={["Run", "Details"]}
    />
  );
}

type RunsTableProps = {
  hidden?: string[];
  runs: RunListItem[];
  expandedRunId: string | null;
  expandedRuns: Record<string, ExpandedRunState>;
  onRefreshRunDetails: (runId: string, step: string | null) => void;
  onToggleRunDetails: (runId: string) => void;
};

export function RunsTable({
  hidden = [],
  runs,
  expandedRunId,
  expandedRuns,
  onRefreshRunDetails,
  onToggleRunDetails,
}: RunsTableProps) {
  const { projectId } = useParams<{ projectId: string }>();
  const scenarioText = useRunScenarioText();
  const playbookName = usePlaybookName();
  const visible = optionalColumns.filter((column) => !hidden.includes(column));

  return (
    <div className="overflow-x-auto">
      <table className="w-full border-collapse text-left text-[12px]">
        <thead className="bg-surface-800 text-surface-400">
          <tr>
            <th className="px-4 py-2 font-semibold">Run</th>
            {visible.map((column) => (
              <th key={column} className="min-w-24 px-3 py-2 font-semibold">
                {column === "Status" ? (
                  <span className="flex items-center gap-1">
                    {column}
                    <RunStatusFilter />
                  </span>
                ) : (
                  column
                )}
              </th>
            ))}
            <th className="px-4 py-2 text-right font-semibold">Details</th>
          </tr>
        </thead>
        <tbody className="divide-surface-700 divide-y">
          {runs.map((run) => {
            const isExpanded = expandedRunId === run.id;
            const playbook = playbookName(run.playbook);
            const name = runDisplayName(run, playbook);
            const expandedRun = expandedRuns[run.id];
            const cells = {
              Playbook: (
                <>
                  {playbook}
                  {playbook !== run.playbook && (
                    <div className="text-surface-400 mt-1 text-[11px]">{run.playbook}</div>
                  )}
                </>
              ),
              Scenario: scenarioText(run) ?? "—",
              Status: <RunStatusBadge status={run.status} />,
              Started: formatRunStartedAt(run.startedAt),
              Duration: formatRunDuration(run.durationSeconds),
              Trigger: run.trigger,
              Owner: run.owner,
            };

            return (
              <Fragment key={run.id}>
                <tr className="hover:bg-surface-800/70 transition">
                  <td className="px-4 py-3">
                    <div className="flex min-w-0 items-center gap-1">
                      <RunNameEditor
                        className="has-[form]:flex-1"
                        fallback={playbook}
                        name={run.name}
                        runId={run.id}
                      >
                        <Link
                          aria-label={`Open run ${name} (${shortRunId(run.id)})`}
                          className="text-surface-50 hover:text-accent-300 focus-visible:outline-accent-400 max-w-xs min-w-0 truncate font-semibold focus-visible:outline-2"
                          href={projectRunHref(projectId, run.id)}
                          title={name}
                        >
                          {name}
                        </Link>
                      </RunNameEditor>
                      <InspectRunButton projectId={projectId} run={run} />
                    </div>
                    <div className="text-surface-400 mt-1 flex items-center gap-2">
                      <RunId uuid={run.id} />
                    </div>
                  </td>
                  {visible.map((column) => (
                    <td key={column} className="text-surface-200 max-w-56 px-3 py-3 break-words">
                      {cells[column]}
                    </td>
                  ))}
                  <td className="px-4 py-3 text-right whitespace-nowrap">
                    <StopRunButton
                      className="mr-2 align-middle"
                      runId={run.id}
                      runName={name}
                      status={run.status}
                    />
                    <RerunButton
                      className="mr-2 align-middle"
                      playbook={run.playbook}
                      runId={run.id}
                      runName={name}
                      scenario={run.scenario}
                      status={run.status}
                    />
                    <Button
                      aria-expanded={isExpanded}
                      aria-label={`${isExpanded ? "Collapse" : "Expand"} details for ${name}`}
                      className="hover:bg-surface-700 focus-visible:outline-accent-400 text-surface-400 inline-flex size-8 items-center justify-center rounded align-middle transition focus-visible:outline-2 focus-visible:outline-offset-2"
                      onClick={() => onToggleRunDetails(run.id)}
                    >
                      <FiChevronDown
                        className={`size-4 transition-transform ${isExpanded ? "rotate-180" : ""}`}
                        aria-hidden="true"
                      />
                    </Button>
                  </td>
                </tr>
                {isExpanded ? (
                  <tr className="bg-surface-800/40">
                    <td className="px-4 py-4" colSpan={visible.length + 2}>
                      <RunDetailsPanel
                        state={expandedRun}
                        onRefresh={(step) => onRefreshRunDetails(run.id, step)}
                      />
                    </td>
                  </tr>
                ) : null}
              </Fragment>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
