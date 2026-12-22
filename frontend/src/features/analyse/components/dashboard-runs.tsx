// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import type { Dashboard, DashboardTab } from "../data/dashboards";
import {
  formatRunDate,
  isLatestRef,
  latestRef,
  newerRun,
  resolveRun,
  runName,
  summaryLine,
  type RefField,
  type RefScope,
} from "../lib/run-refs";
import { useElementItem } from "../lib/element-set-context";
import { useRuns } from "../lib/use-runs";
import { RunLabels } from "./frozen-view";
import { RunPicker } from "./run-picker";

type SetRef = (scope: RefScope, field: RefField, value: string | null | undefined) => void;

export function DashboardRunBar({ dashboard, setRef }: { dashboard: Dashboard; setRef: SetRef }) {
  const runs = useRuns();
  return (
    <div
      data-tour="run-pickers"
      className="border-surface-700 text-surface-400 flex shrink-0 items-center gap-x-4 border-b px-5 py-1.5 text-[11px]"
    >
      <div className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-1">
        <span className="text-surface-300 font-medium">This dashboard shows</span>
        <span data-tour="results-selector" className="flex items-center gap-1.5">
          Result
          <RunPicker
            label="Dashboard result"
            field="result"
            value={dashboard.result}
            onChange={(value) => setRef({}, "result", value)}
          />
        </span>
        <span data-tour="compare-with" className="flex items-center gap-1.5">
          Compare with
          <RunPicker
            label="Dashboard comparison"
            field="comparison"
            value={dashboard.comparison}
            onChange={(value) => setRef({}, "comparison", value)}
          />
        </span>
      </div>
      <div
        className="text-surface-400 ml-auto min-w-0 truncate text-right"
        title={summaryLine(runs, dashboard)}
      >
        {summaryLine(runs, dashboard)}
      </div>
    </div>
  );
}

export function TabRunGroup({
  dashboard,
  tab,
  setRef,
}: {
  dashboard: Dashboard;
  tab: DashboardTab;
  setRef: SetRef;
}) {
  const scope = { tabId: tab.id };
  return (
    <div
      role="group"
      aria-label="This tab"
      className="text-surface-400 mb-1 ml-auto flex shrink-0 items-center gap-2 pl-4 text-[11px]"
    >
      <span className="text-surface-300 font-medium">This tab</span>
      <span className="flex items-center gap-1">
        Result
        <RunPicker
          label="Tab result"
          field="result"
          value={tab.result}
          inherited={dashboard.result}
          inheritsFrom="dashboard"
          onChange={(value) => setRef(scope, "result", value)}
        />
      </span>
      <span className="flex items-center gap-1">
        vs
        <RunPicker
          label="Tab comparison"
          field="comparison"
          value={tab.comparison}
          inherited={dashboard.comparison}
          inheritsFrom="dashboard"
          onChange={(value) => setRef(scope, "comparison", value)}
        />
      </span>
    </div>
  );
}

/** Result and vs pickers for the element whose card this renders in; nothing for an element that draws no result. */
export function ElementRunPickers() {
  const element = useElementItem();
  if (!element?.runs) return null;
  const { item, runs } = element;
  if (runs.labelOf)
    return (
      <RunLabels
        result={item.result ?? runs.inherited.result}
        comparison={
          runs.canCompare
            ? item.comparison !== undefined
              ? item.comparison
              : runs.inherited.comparison
            : null
        }
        labelOf={runs.labelOf}
      />
    );
  return (
    <div
      role="group"
      aria-label="Element runs"
      className="flex max-w-full min-w-0 flex-wrap items-center gap-x-1.5 gap-y-1"
    >
      <RunPicker
        label="Element result"
        field="result"
        value={item.result}
        inherited={runs.inherited.result}
        inheritsFrom="tab"
        onChange={(value) => runs.onChange("result", value)}
      />
      {runs.canCompare && (
        <span className="flex items-center gap-1.5">
          <span className="text-surface-400 text-[11px]">vs</span>
          <RunPicker
            label="Element comparison"
            field="comparison"
            value={item.comparison}
            inherited={runs.inherited.comparison}
            inheritsFrom="tab"
            onChange={(value) => runs.onChange("comparison", value)}
          />
        </span>
      )}
    </div>
  );
}

/** Shown when the dashboard is locked to a run and its scenario has a newer one. */
export function NewerRunBanner({ dashboard, setRef }: { dashboard: Dashboard; setRef: SetRef }) {
  const runs = useRuns();
  const locked = resolveRun(runs, dashboard.result);
  const newer = newerRun(runs, dashboard.result);
  if (!locked || !newer || isLatestRef(dashboard.result)) return null;
  const date = formatRunDate(newer.finishedAt);
  return (
    <div
      role="status"
      className="border-warn-500/40 bg-warn-500/10 text-surface-200 flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-b px-5 py-1.5 text-[11px]"
    >
      <span className="min-w-0 flex-1">
        This dashboard is locked to {runName(locked)}. {runName(newer)} finished
        {date ? ` on ${date}` : ""} and is newer.
      </span>
      <button
        type="button"
        onClick={() => setRef({}, "result", latestRef(newer.scenario))}
        className="bg-accent-600 hover:bg-accent-500 h-6 shrink-0 rounded px-2.5 text-[11px] font-medium text-white outline-none"
      >
        Follow latest {newer.scenarioLabel}
      </button>
      <button
        type="button"
        onClick={() => setRef({}, "result", newer.id)}
        className="border-surface-600 bg-surface-800 text-surface-200 hover:bg-surface-700 h-6 shrink-0 rounded border px-2.5 text-[11px] font-medium outline-none"
      >
        Lock to {runName(newer)} instead
      </button>
    </div>
  );
}
