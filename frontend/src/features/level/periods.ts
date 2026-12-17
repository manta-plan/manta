// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { useEffect, useMemo } from "react";
import { validatePlaybookConfig } from "../playbooks/api";
import { useShownData, useShownHandle } from "../project/lib/record-data";
import { useRecordPageTab } from "../project/lib/use-record-page";
import { sqlString } from "../project/lib/record-server/client";
import type { RecordHandle } from "../project/lib/record-server/handle";
import { forkPoint } from "../project/lib/record-server/record-info";
import type { RecordInfo } from "../project/lib/record-server/types";
import { useProjectStore } from "../project/store/project-store";
import { getRunSteps, listAllRuns } from "../runs/api";
import type { GetRunResponse } from "../runs/types";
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

function couldHaveWritten(run: GetRunResponse, revision: string, lineage: RecordInfo["lineage"]) {
  const last = run.result_revision_uuid;
  if (last !== null) return forkPoint(lineage, last, revision) === revision;
  const input = run.data_record.revision_uuid;
  return run.status === "COMPLETED" && forkPoint(lineage, revision, input) === input;
}

async function selectedStepPeriod(handle: RecordHandle, lineage: RecordInfo["lineage"]) {
  const { project, store, revision } = handle;
  const runs = (await listAllRuns(project)).filter((run) =>
    run.data_record.store_url.endsWith(`/${store}`),
  );
  const published = runs.find((run) => run.result_revision_uuid === revision);
  for (const run of published ? [published] : runs) {
    if (!couldHaveWritten(run, revision, lineage)) continue;
    const { steps } = await getRunSteps(run.uuid);
    const step = steps.find((item) => item.output?.revision_uuid === revision);
    if (!step) {
      if (published) throw new Error("No run step matches this result revision.");
      continue;
    }
    const plan = await validatePlaybookConfig(run.playbook, {
      inputs: run.inputs,
      settings: run.settings,
    });
    if (!plan.valid || plan.resolved_select === null)
      throw new Error(`Could not determine the investment period for step ${step.name}.`);
    const period = plan.resolved_select[step.name]?.period;
    return period === undefined ? null : String(period);
  }
  return null;
}

export async function loadPeriods(
  handle: RecordHandle,
  mode: "build" | "unselected" | Pick<RecordInfo, "lineage">,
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
  if (mode !== "unselected" && (await handle.register()).views.attributes?.includes("p")) {
    const rows = await handle.serverQuery<{ period: string }>(`
      SELECT DISTINCT snapshot.period::VARCHAR AS period
      FROM ${handle.name("attributes.p")}
      WHERE snapshot.timestep IS NOT NULL`);
    const selected =
      rows.length > 0 && periods.length > 1 ? await selectedStepPeriod(handle, mode.lineage) : null;
    for (const row of rows) {
      if (selected === null || selected === row.period) solved.add(row.period);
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

export function usePeriods(): {
  periods: PeriodOption[];
  /** The periods' names, in the record's order. */
  names: string[];
  period: string | null;
  span: PeriodSpan | null;
  awaitingRun: boolean;
  isLoading: boolean;
  error: string | null;
} {
  const { handle, isResult } = useShownHandle();
  const info = useProjectStore((s) => s.record?.info);
  const mode = useRecordPageTab() === "build" ? "build" : isResult && info ? info : "unselected";
  const key = typeof mode === "string" ? mode : "result";
  const data = useShownData("level-periods", handle && [key, handle.revision], (shown) =>
    loadPeriods(shown, mode),
  );
  const ready = data.status === "ready" ? data.data : null;
  const periods = useMemo(() => ready ?? [], [ready]);
  const names = useMemo(() => periods.map((span) => span.period), [periods]);
  const period = useLevelStore((s) => s.period);
  const setPeriod = useLevelStore((s) => s.setPeriod);
  const span = selectedSpan(periods, period);
  const shown = span?.period ?? null;
  useEffect(() => {
    if (shown !== null && shown !== period) setPeriod(shown);
  }, [period, setPeriod, shown]);
  return {
    periods,
    names,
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
