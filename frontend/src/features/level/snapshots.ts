// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { useEffect, useMemo } from "react";
import { useShownData } from "../project/lib/record-data";
import { sqlName } from "../project/lib/record-server/client";
import type { RecordHandle } from "../project/lib/record-server/handle";
import type { Level } from "./level";
import type { LevelQueryScope, SnapshotSelection } from "./level-sql";
import { useCrossFilter, useLevelStore } from "./level-store";

// The record's snapshot fields (dimensions.snapshot's struct fields but
// timestep, in struct order: period, weather_year, …), each combination of
// their values with its span of timesteps, and the combination shown: global,
// first by default. A record whose snapshot is a plain datetime has no
// fields: it gets one span of all its snapshots, with the empty selection,
// and the page shows no field control.

export interface SnapshotSpan {
  snapshot: SnapshotSelection;
  /** First and last timestep, ISO (UTC). */
  start: string;
  end: string;
  /** Snapshots in the combination. */
  snapshots: number;
}

export interface SnapshotSpans {
  fields: string[];
  spans: SnapshotSpan[];
}

type SpanRow = Omit<SnapshotSpan, "snapshot"> & { [column: `f${number}`]: string };

export async function loadSnapshots(handle: RecordHandle): Promise<SnapshotSpans> {
  const table = handle.name("dimensions.snapshot");
  const [shape] = await handle.serverQuery<{ type: string }>(
    `SELECT typeof(snapshot)::VARCHAR AS type FROM ${table} LIMIT 1`,
  );
  if (!shape) throw new Error("dimensions.snapshot has no snapshots");
  const isStruct = shape.type.startsWith("STRUCT");
  const names = isStruct
    ? await handle.serverQuery<{ name: string }>(
        `SELECT column_name AS name FROM (DESCRIBE (SELECT unnest(snapshot) FROM ${table}))`,
      )
    : [];
  const fields = names.map((row) => row.name).filter((name) => name !== "timestep");
  if (isStruct && (fields.length === names.length || fields.length === 0))
    throw new Error(`The snapshot ${shape.type} needs a timestep and at least one other field`);
  const columns = fields.map((field) => `snapshot.${sqlName(field)}`);
  const timestep = isStruct ? "snapshot.timestep" : "snapshot";
  const order = columns.length > 0 ? `ORDER BY ${columns.map((c) => `min(${c})`).join(", ")}` : "";
  const rows = await handle.serverQuery<SpanRow>(`
    SELECT ${columns.map((column, i) => `${column}::VARCHAR AS f${i}, `).join("")}
           strftime(min(${timestep}), '%Y-%m-%dT%H:%M:00Z') AS start,
           strftime(max(${timestep}), '%Y-%m-%dT%H:%M:00Z') AS "end",
           count(*)::INTEGER AS snapshots
    FROM ${table}
    GROUP BY ALL ${order}`);
  return {
    fields,
    spans: rows.map((row) => ({
      snapshot: Object.fromEntries(fields.map((field, i) => [field, row[`f${i}`]])),
      start: row.start,
      end: row.end,
      snapshots: row.snapshots,
    })),
  };
}

const sameSelection = (a: SnapshotSelection, b: SnapshotSelection) =>
  Object.keys(a).length === Object.keys(b).length &&
  Object.entries(a).every(([field, value]) => b[field] === value);

export const fieldLabel = (field: string) =>
  field === "period"
    ? "Investment period"
    : field.charAt(0).toUpperCase() + field.slice(1).replaceAll("_", " ");

/** Every value of a field, in span order. */
export function fieldValues({ spans }: SnapshotSpans, field: string): string[] {
  return [...new Set(spans.map((span) => span.snapshot[field]))];
}

/** A field's values that exist alongside the fields before it in `snapshot`, in span order. */
export function fieldOptions(
  { fields, spans }: SnapshotSpans,
  snapshot: SnapshotSelection,
  field: string,
): string[] {
  const before = fields.slice(0, fields.indexOf(field));
  const values = spans
    .filter((span) => before.every((other) => span.snapshot[other] === snapshot[other]))
    .map((span) => span.snapshot[field]);
  return [...new Set(values)];
}

/** `snapshot` with `field` set to `value`: the other fields kept if that combination exists, else the first combination with `value`. */
export function pickSnapshot(
  spans: readonly SnapshotSpan[],
  snapshot: SnapshotSelection,
  field: string,
  value: string,
): SnapshotSelection {
  const wanted = { ...snapshot, [field]: value };
  const match =
    spans.find((span) => sameSelection(span.snapshot, wanted)) ??
    spans.find((span) => span.snapshot[field] === value);
  if (!match) throw new Error(`No snapshots have ${field} ${value}`);
  return match.snapshot;
}

/** The fields and spans (no fields for a plain datetime snapshot), and the selection shown (kept valid: the first when the shown one isn't the record's). */
export function useSnapshots(): SnapshotSpans & {
  snapshot: SnapshotSelection | null;
  span: SnapshotSpan | null;
  isLoading: boolean;
  error: string | null;
} {
  const data = useShownData("level-snapshots", [], loadSnapshots);
  const ready = data.status === "ready" ? data.data : null;
  const loaded = useMemo(() => ready ?? { fields: [], spans: [] }, [ready]);
  const stored = useLevelStore((s) => s.snapshot);
  const setSnapshot = useLevelStore((s) => s.setSnapshot);
  const span =
    (stored && loaded.spans.find((item) => sameSelection(item.snapshot, stored))) ?? null;
  const first = loaded.spans[0] ?? null;
  useEffect(() => {
    if (!span && first) setSnapshot(first.snapshot);
  }, [first, setSnapshot, span]);
  const shown = span ?? first;
  return {
    ...loaded,
    snapshot: shown?.snapshot ?? null,
    span: shown,
    isLoading: data.status === "loading",
    error: data.status === "error" ? data.error : null,
  };
}

/** What a level's queries read: the level, the snapshot selection and window, the map's selection. Null until the snapshots are read. */
export function useLevelScope(level: Level): LevelQueryScope | null {
  const { snapshot } = useSnapshots();
  const timeWindow = useLevelStore((s) => s.timeWindow);
  const locations = useLevelStore((s) => s.selectedLocations);
  const lines = useLevelStore((s) => s.selectedLines);
  const filter = useCrossFilter(level);
  if (snapshot === null) return null;
  return { level, snapshot, timeWindow, locations, lines, filter };
}
