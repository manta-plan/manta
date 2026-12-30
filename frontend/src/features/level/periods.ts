// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { useEffect, useMemo } from "react";
import { useParams, useSearch } from "wouter";
import { useShownData, useShownHandle } from "../project/lib/record-data";
import { useRecordPageTab } from "../project/lib/use-record-page";
import { sqlString } from "../project/lib/record-server/client";
import type { RecordHandle } from "../project/lib/record-server/handle";
import type { Level } from "./level";
import { HOUR_MS, MIN_HOURS, iso } from "./seasons";
import { hasPeriodsSql, spanSql, NO_PERIOD, type LevelQueryScope } from "./level-sql";
import { useCrossFilter, useLevelStore } from "./level-store";
import { readSelectedPeriod, readSolvedPeriods } from "./solved-periods";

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

export async function loadSnapshotWindows(handle: RecordHandle, span: PeriodSpan) {
  const count = Math.min(4, Math.floor(span.snapshots / 2));
  if (count < 2) return [];
  const groups = await handle.serverQuery<{ first_ms: number; last_ms: number; size: number }>(`
    WITH points AS (
      SELECT snapshot.timestep AS t, ntile(${count}) OVER (ORDER BY snapshot.timestep) AS part
      FROM (${spanSql(handle, span.period, null)})
    )
    SELECT epoch_ms(min(t))::DOUBLE AS first_ms, epoch_ms(max(t))::DOUBLE AS last_ms,
           count(*)::INTEGER AS size
    FROM points GROUP BY part ORDER BY part`);
  let offset = 0;
  return groups.flatMap(({ first_ms, last_ms, size }, index) => {
    const first = offset + 1;
    offset += size;
    const next = groups[index + 1];
    const end = next ? Math.min(last_ms + HOUR_MS, next.first_ms) : last_ms + HOUR_MS;
    if (end - first_ms < MIN_HOURS * HOUR_MS) return [];
    return [{ start: iso(first_ms), end: iso(end), label: `Snapshots ${first}–${offset}` }];
  });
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
  const readSelected = periods.length > 1 ? readSelectedPeriod : async () => null;
  const solved = mode === "result" ? await readSolvedPeriods(handle, true, readSelected) : [];
  return periods.map((span) => ({ ...span, disabled: !solved.includes(span.period) }));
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
