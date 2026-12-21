// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { useEffect, useMemo } from "react";
import { useParams, useSearch } from "wouter";
import { useShownData, useShownHandle } from "../project/lib/record-data";
import { useRecordPageTab } from "../project/lib/use-record-page";
import { getResultSelection } from "../project/lib/record-server/api";
import { sqlString } from "../project/lib/record-server/client";
import type { RecordHandle } from "../project/lib/record-server/handle";
import type { Level } from "./level";
import { hasPeriodsSql, NO_PERIOD, type LevelQueryScope } from "./level-sql";
import { useCrossFilter, useLevelStore } from "./level-store";

// The record's investment periods (dimensions.snapshot's periods), each with its
// span of timesteps, and the one shown: global, first by default. A record
// whose snapshot is over no period gets one span of all its snapshots, with
// the period NO_PERIOD, and the page shows no period control.

export interface PeriodSpan {
  period: string;
  /** First and last timestep, ISO (UTC). */
  start: string;
  end: string;
  /** Snapshots in the period. */
  snapshots: number;
}

type PeriodOption = PeriodSpan & { disabled?: boolean };

export async function loadPeriods(
  handle: RecordHandle,
  mode: "build" | "result" | "unselected",
): Promise<PeriodOption[]> {
  const snapshots = handle.name("dimensions.snapshot");
  const [shape] = await handle.serverQuery<{ periods: boolean }>(hasPeriodsSql(snapshots));
  if (shape && !shape.periods && mode === "unselected") return [];
  if (shape && !shape.periods)
    return handle.serverQuery<PeriodSpan>(`
      SELECT ${sqlString(NO_PERIOD)} AS period,
             strftime(min(snapshot.timestep), '%Y-%m-%dT%H:%M:00Z') AS start,
             strftime(max(snapshot.timestep), '%Y-%m-%dT%H:%M:00Z') AS "end",
             count(*)::INTEGER AS snapshots
      FROM ${snapshots}`);
  const periods = await handle.serverQuery<PeriodSpan>(`
    SELECT snapshot.period::VARCHAR AS period,
           strftime(min(snapshot.timestep), '%Y-%m-%dT%H:%M:00Z') AS start,
           strftime(max(snapshot.timestep), '%Y-%m-%dT%H:%M:00Z') AS "end",
           count(*)::INTEGER AS snapshots
    FROM ${snapshots}
    GROUP BY ALL ORDER BY min(snapshot.period)`);
  if (mode === "build") return periods;
  const solved = new Set<string>();
  if (mode === "result" && (await handle.register()).views.attributes?.includes("p")) {
    const rows = await handle.serverQuery<{ period: string }>(`
      SELECT DISTINCT snapshot.period::VARCHAR AS period
      FROM ${handle.name("attributes.p")}
      WHERE snapshot.timestep IS NOT NULL`);
    const selected =
      rows.length > 0 && periods.length > 1
        ? (await getResultSelection(handle.project, handle.store, handle.revision)).selection
            ?.period
        : undefined;
    for (const row of rows) {
      if (selected === undefined || String(selected) === row.period) solved.add(row.period);
    }
  }
  return periods.map((span) => ({ ...span, disabled: !solved.has(span.period) }));
}

export function selectedSpan(periods: PeriodOption[], period: string | null) {
  return (
    periods.find((item) => item.period === period && !item.disabled) ??
    periods.find((item) => !item.disabled) ??
    null
  );
}

export function writeBuildPeriodToUrl(period: string) {
  const url = new URL(window.location.href);
  if (period === NO_PERIOD) url.searchParams.delete("period");
  else url.searchParams.set("period", period);
  if (url.href !== window.location.href) window.history.replaceState(window.history.state, "", url);
}

export function usePeriods(): {
  periods: PeriodOption[];
  /** The periods' names, in the record's order. */
  names: string[];
  requestedPeriod: string | null;
  period: string | null;
  span: PeriodSpan | null;
  awaitingRun: boolean;
  isLoading: boolean;
  error: string | null;
} {
  const { handle, isResult } = useShownHandle();
  const { projectId } = useParams<{ projectId: string }>();
  const search = useSearch();
  const mode = useRecordPageTab() === "build" ? "build" : isResult ? "result" : "unselected";
  const data = useShownData("level-periods", handle && [mode, handle.revision], (shown) =>
    loadPeriods(shown, mode),
  );
  const ready = data.status === "ready" && handle?.project === projectId ? data.data : null;
  const periods = useMemo(() => ready ?? [], [ready]);
  const names = useMemo(() => periods.map((span) => span.period), [periods]);
  const period = useLevelStore((s) => s.period);
  const setPeriod = useLevelStore((s) => s.setPeriod);
  const requestedPeriod = mode === "build" ? new URLSearchParams(search).get("period") : null;
  const span = selectedSpan(periods, requestedPeriod ?? period);
  const shown = span?.period ?? null;
  useEffect(() => {
    if (shown !== null && shown !== period) setPeriod(shown);
  }, [period, setPeriod, shown]);
  return {
    periods,
    names,
    requestedPeriod,
    period: shown,
    span,
    awaitingRun: mode === "unselected" && handle !== null,
    isLoading: data.status === "loading",
    error: data.status === "error" ? data.error : null,
  };
}

/** What a level's queries read: the level, the period and window, the map's selection. Null until the periods are read. */
export function useLevelScope(level: Level): LevelQueryScope | null {
  const { period } = usePeriods();
  const timeWindow = useLevelStore((s) => (s.period === period ? s.timeWindow : null));
  const locations = useLevelStore((s) => s.selectedLocations);
  const lines = useLevelStore((s) => s.selectedLines);
  const filter = useCrossFilter(level);
  if (period === null) return null;
  return { level, period, timeWindow, locations, lines, filter };
}
