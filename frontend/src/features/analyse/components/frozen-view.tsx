// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { LuLock } from "react-icons/lu";
import type { Dashboard, DashboardTab, FrozenInfo } from "../data/dashboards";
import { frozenSummaryText } from "../lib/freeze";
import { formatRunDate } from "../lib/run-refs";
import { useFrozenLabel } from "../lib/use-runs";
import { AggregationMark } from "./aggregation-mark";

/** The result's name, then `vs` the comparison's, as read-only text, where a live dashboard has pickers. */
export function RunLabels({
  result,
  comparison,
  labelOf,
  labelled = false,
}: {
  result: string | null;
  comparison: string | null;
  labelOf: (ref: string) => string;
  labelled?: boolean;
}) {
  return (
    <span className="text-surface-400 flex max-w-full min-w-0 flex-wrap items-center gap-x-1.5 gap-y-1 text-[11px]">
      {result !== null && (
        <span className="flex max-w-full min-w-0 items-center gap-1">
          <span className="shrink-0">Result</span>
          <RunName label={labelOf(result)} />
          <AggregationMark result={result} labelled={labelled} />
        </span>
      )}
      {comparison !== null && (
        <span className="flex max-w-full min-w-0 items-center gap-1">
          <span className="shrink-0">vs</span>
          <RunName label={labelOf(comparison)} />
          <AggregationMark result={comparison} labelled={labelled} />
        </span>
      )}
    </span>
  );
}

/** A run's name that shortens with an ellipsis where its card is narrow, the full name on hover. */
function RunName({ label }: { label: string }) {
  return (
    <span className="text-surface-100 min-w-0 truncate font-medium" title={label}>
      {label}
    </span>
  );
}

export function FrozenPill({ frozen }: { frozen: FrozenInfo }) {
  return (
    <span className="border-surface-500/60 bg-surface-700/60 text-surface-200 flex shrink-0 items-center gap-1 rounded-full border px-2 text-[10px] font-medium">
      <LuLock size={10} aria-hidden />
      Frozen {formatRunDate(frozen.frozenAt)}
    </span>
  );
}

/** Stands where an element would be when the run a frozen dashboard saved is no longer there. */
export function UnavailableRun({ names }: { names: string[] }) {
  return (
    <div
      role="status"
      data-settled=""
      className="border-warn-500/40 bg-warn-500/10 text-surface-200 flex h-full min-h-[120px] flex-col items-center justify-center gap-1 rounded border px-4 py-6 text-center text-[12px]"
    >
      <span className="font-medium">Saved run unavailable</span>
      <span className="text-surface-300 text-[11px]">
        {names.join(" and ")} {names.length === 1 ? "is" : "are"} no longer in this record, so this
        element cannot show its numbers.
      </span>
    </div>
  );
}

/** The note the author left when freezing; nothing when there is none. */
export function FrozenBanner({ frozen }: { frozen: FrozenInfo }) {
  if (!frozen.note) return null;
  return (
    <div
      role="status"
      className="border-surface-600 bg-surface-800 text-surface-300 shrink-0 border-b px-5 py-1.5 text-[11px] whitespace-pre-wrap"
    >
      {frozen.note}
    </div>
  );
}

export function FrozenRunBar({ dashboard, frozen }: { dashboard: Dashboard; frozen: FrozenInfo }) {
  const labelOf = useFrozenLabel(frozen);
  return (
    <div
      data-tour="run-pickers"
      className="border-surface-700 text-surface-400 flex shrink-0 flex-wrap items-center gap-x-4 gap-y-1 border-b px-5 py-1.5 text-[11px]"
    >
      <span className="text-surface-300 font-medium">This dashboard shows</span>
      <RunLabels
        result={dashboard.result}
        comparison={dashboard.comparison}
        labelOf={labelOf}
        labelled
      />
      <span className="ml-auto min-w-0 truncate text-right" title={frozenSummaryText(frozen)}>
        {frozenSummaryText(frozen)}
      </span>
    </div>
  );
}

/** The tab's own runs; nothing for a tab that takes the dashboard's. */
export function FrozenTabRuns({ tab, frozen }: { tab: DashboardTab; frozen: FrozenInfo }) {
  const labelOf = useFrozenLabel(frozen);
  if (tab.result === undefined && tab.comparison === undefined) return null;
  return (
    <div
      role="group"
      aria-label="This tab"
      className="mb-1 ml-auto flex shrink-0 items-center gap-2 pl-4"
    >
      <span className="text-surface-300 text-[11px] font-medium">This tab</span>
      <RunLabels
        result={tab.result ?? null}
        comparison={tab.comparison ?? null}
        labelOf={labelOf}
      />
    </div>
  );
}
