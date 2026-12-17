// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import {
  matchedEntities,
  seriesPeriods,
  storedKey,
  type DraftBase,
  type SeriesBlock,
  type StoredAttribute,
} from "../../project/lib/draft-expansion";
import type { DraftAttributeChange, DraftChange } from "../../project/lib/draft-scenarios";
import { sqlName, sqlString } from "../../project/lib/record-server/client";
import type { RecordHandle } from "../../project/lib/record-server/handle";
import { NO_PERIOD } from "../level-sql";
import { matchesSql } from "./change-sql";

// What a draft's changes read from its parent when it is saved: the entities
// each filter change matches (the ones the change dialog counted, built in or
// active in the periods it applies to) or each list change names (those the
// parent has), and the values to multiply or add to. Read in the handle of the
// draft's parent.

/**
 * The periods whose series values the changes to one attribute read: the union of what each
 * rewrites (see `seriesPeriods`), or null, all of them, when any change rewrites whole series.
 * A later change starts from the values the earlier ones left, so the union is what a draft
 * needs, and a period outside it is neither read nor written.
 */
export function periodsRead(
  changes: DraftAttributeChange[],
  periods: readonly string[],
): ReadonlySet<string> | null {
  const read = new Set<string>();
  for (const change of changes) {
    const chosen = seriesPeriods(change.target, periods);
    if (chosen === null) return null;
    for (const period of chosen) read.add(period);
  }
  return read;
}

const attributeChanges = (changes: DraftChange[]): DraftAttributeChange[] =>
  changes.filter((change) => change.kind === "attribute");

/** The entities each filter or list change matches, by change id, in the order of their names. */
async function loadMatches(
  handle: RecordHandle,
  changes: DraftAttributeChange[],
  periods: readonly string[],
  shown: string,
): Promise<Record<string, string[]>> {
  const groups = changes.flatMap((change) =>
    change.target.kind === "entity" ? [] : [{ id: change.id, target: change.target }],
  );
  const matches: Record<string, string[]> = Object.fromEntries(groups.map(({ id }) => [id, []]));
  if (groups.length === 0) return matches;
  const rows = await handle.serverQuery<{ id: string; entity: string }>(
    matchesSql(handle, groups, periods, shown),
  );
  for (const row of rows) matches[row.id].push(row.entity);
  return matches;
}

/** An entity's stored constants, or how many rows of series it holds, for the attributes of `multiply` and `add` changes. */
async function loadSummaries(
  handle: RecordHandle,
  attributes: string[],
): Promise<Map<string, { constant: number | null; isSeries: boolean }>> {
  const rows = await handle.serverQuery<{
    entity: string;
    attribute: string;
    constant: number | null;
    isSeries: boolean;
  }>(`
    SELECT s.label AS entity, s.attribute, TRY_CAST(s.constant AS DOUBLE) AS constant, s.is_series AS "isSeries"
    FROM ${handle.name("manta.attribute_summary")} s
    WHERE s.dim = 'entity' AND s.bus IS NULL AND s.attribute IN (${attributes.map(sqlString).join(", ")})`);
  return new Map(
    rows.map((row) => [
      storedKey(row.entity, row.attribute),
      { constant: row.constant, isSeries: row.isSeries },
    ]),
  );
}

/**
 * The most entities whose series one read asks for. A year of hourly values is 8,760 rows per
 * entity and period, and the session sorts what one read returns in its memory: 433 entities in
 * one read filled the 1.5 GiB of a session, which was killed.
 */
export const SERIES_READ_ENTITIES = 25;

/**
 * The series of the entities in the attribute's view, as runs per entity and
 * period, read SERIES_READ_ENTITIES entities at a time, and only the periods
 * of `only` unless it is null. Timesteps are ISO text without an offset, as a
 * commit takes them.
 */
async function loadSeries(
  handle: RecordHandle,
  period: string,
  attribute: string,
  entities: string[],
  only: ReadonlySet<string> | null,
): Promise<Map<string, SeriesBlock[]>> {
  const series = new Map<string, SeriesBlock[]>();
  for (let start = 0; start < entities.length; start += SERIES_READ_ENTITIES)
    await loadSeriesOf(
      handle,
      period,
      attribute,
      entities.slice(start, start + SERIES_READ_ENTITIES),
      only,
      series,
    );
  return series;
}

async function loadSeriesOf(
  handle: RecordHandle,
  period: string,
  attribute: string,
  entities: string[],
  only: ReadonlySet<string> | null,
  series: Map<string, SeriesBlock[]>,
): Promise<void> {
  const view = handle.name(`attributes.${sqlName(attribute)}`);
  const rows = await handle.serverQuery<{
    entity: string;
    period: string | number | null;
    timestep: string;
    value: number;
  }>(`
    SELECT a.entity, ${period === NO_PERIOD ? "NULL" : "a.snapshot.period"} AS period,
           strftime(a.snapshot.timestep, '%Y-%m-%dT%H:%M:%S') AS timestep, a.value
    FROM ${view} a
    WHERE a.snapshot.timestep IS NOT NULL AND a.entity IN (${entities.map(sqlString).join(", ")})${
      only
        ? ` AND CAST(a.snapshot.period AS VARCHAR) IN (${[...only].map(sqlString).join(", ")})`
        : ""
    }
    ORDER BY a.entity, a.snapshot`);
  for (const row of rows) {
    const blocks = series.get(row.entity) ?? [];
    let block = blocks.at(-1);
    if (!block || block.period !== row.period) {
      block = { period: row.period, timesteps: [], values: [] };
      blocks.push(block);
    }
    block.timesteps.push(row.timestep);
    block.values.push(row.value);
    series.set(row.entity, blocks);
  }
}

/**
 * What the parent holds for the draft: the matched entities of each filter or list change, and
 * for each `multiply` or `add` the stored constant or series of those entities. A `set` reads no
 * value, unless it rewrites only some periods of a series (see `seriesPeriods`). `periods` are
 * the record's investment periods, kept on the base, and `shown` the one shown.
 */
export async function loadDraftBase(
  handle: RecordHandle,
  draftChanges: DraftChange[],
  periods: readonly string[],
  shown: string,
): Promise<DraftBase> {
  const changes = attributeChanges(draftChanges);
  const matches = await loadMatches(handle, changes, periods, shown);
  const base: DraftBase = { matches, stored: {}, periods };
  const reading = changes.filter(
    (change) => change.op !== "set" || seriesPeriods(change.target, periods) !== null,
  );
  if (reading.length === 0) return base;

  const readBy = new Map<string, DraftAttributeChange[]>();
  const entitiesOf = new Map<string, Set<string>>();
  for (const change of reading) {
    readBy.set(change.attribute, [...(readBy.get(change.attribute) ?? []), change]);
    const entities = entitiesOf.get(change.attribute) ?? new Set<string>();
    for (const entity of matchedEntities(change, base)) entities.add(entity);
    entitiesOf.set(change.attribute, entities);
  }
  const summaries = await loadSummaries(handle, [...entitiesOf.keys()]);
  await Promise.all(
    [...entitiesOf].map(async ([attribute, entities]) => {
      const withSeries: string[] = [];
      for (const entity of entities) {
        const key = storedKey(entity, attribute);
        const summary = summaries.get(key);
        if (!summary) continue;
        if (summary.isSeries) withSeries.push(entity);
        else if (summary.constant !== null)
          base.stored[key] = { constant: summary.constant } satisfies StoredAttribute;
      }
      if (withSeries.length === 0) return;
      const series = await loadSeries(
        handle,
        shown,
        attribute,
        withSeries,
        periodsRead(readBy.get(attribute) ?? [], periods),
      );
      for (const [entity, blocks] of series)
        base.stored[storedKey(entity, attribute)] = { series: blocks };
    }),
  );
  return base;
}
