// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import {
  matchedEntities,
  storedKey,
  type DraftBase,
  type SeriesBlock,
  type StoredAttribute,
} from "../../project/lib/draft-expansion";
import {
  groupByPeriod,
  type DraftAttributeChange,
  type DraftChange,
} from "../../project/lib/draft-scenarios";
import { sqlName, sqlString } from "../../project/lib/record-server/client";
import type { RecordHandle } from "../../project/lib/record-server/handle";
import { entitiesSql, NO_PERIOD, timestepSql } from "../level-sql";

// What a draft's changes read from its parent when it is saved: the entities
// each filter change matches (the ones the change dialog counted, each in the
// period it was counted in) and the values to multiply or add to. Read in the handle of
// the draft's parent.

const literal = (value: string | null) => (value === null ? "NULL::VARCHAR" : sqlString(value));

const attributeChanges = (changes: DraftChange[]): DraftAttributeChange[] =>
  changes.filter((change) => change.kind === "attribute");

/** The entities each filter change matches, by change id, in the order of their names. */
async function loadMatches(
  handle: RecordHandle,
  changes: DraftAttributeChange[],
  shown: string,
): Promise<Record<string, string[]>> {
  const filters = changes.flatMap((change) =>
    change.target.kind === "filter" ? [{ id: change.id, target: change.target }] : [],
  );
  const matches: Record<string, string[]> = Object.fromEntries(filters.map(({ id }) => [id, []]));
  const found = await Promise.all(
    groupByPeriod(filters, shown).map(([period, group]) =>
      handle.serverQuery<{ id: string; entity: string }>(`
        WITH entities AS (${entitiesSql(handle, period)}),
        t(id, ctype, carrier, location) AS (VALUES ${group.map(({ id, target }) => `(${sqlString(id)}, ${sqlString(target.ctype)}, ${literal(target.carrier)}, ${literal(target.location)})`).join(", ")})
        SELECT t.id, e.entity
        FROM t JOIN entities e
          ON e.in_period AND e.ctype = t.ctype
         AND (t.carrier IS NULL OR e.carrier = t.carrier)
         AND (t.location IS NULL OR list_contains(e.locations, t.location))
        ORDER BY t.id, e.entity`),
    ),
  );
  for (const row of found.flat()) matches[row.id].push(row.entity);
  return matches;
}

/** An entity's stored constants, or how many rows of series it holds, for the attributes of `multiply` and `add` changes. */
async function loadSummaries(
  handle: RecordHandle,
  attributes: string[],
): Promise<Map<string, { constant: number | null; seriesRows: number }>> {
  const rows = await handle.serverQuery<{
    entity: string;
    attribute: string;
    constant: number | null;
    seriesRows: number;
  }>(`
    SELECT s.label AS entity, s.attribute, TRY_CAST(s.constant AS DOUBLE) AS constant, s.series_rows::INTEGER AS "seriesRows"
    FROM ${handle.name("manta.attribute_summary")} s
    WHERE s.dim = 'entity' AND s.bus IS NULL AND s.attribute IN (${attributes.map(sqlString).join(", ")})`);
  return new Map(
    rows.map((row) => [
      storedKey(row.entity, row.attribute),
      { constant: row.constant, seriesRows: row.seriesRows },
    ]),
  );
}

/**
 * The series of the entities in the attribute's view, as runs per entity and
 * period. Timesteps are ISO text without an offset, as a commit takes them.
 */
async function loadSeries(
  handle: RecordHandle,
  period: string,
  attribute: string,
  entities: string[],
): Promise<Map<string, SeriesBlock[]>> {
  const view = handle.name(`attributes.${sqlName(attribute)}`);
  const rows = await handle.serverQuery<{
    entity: string;
    period: string | number | null;
    timestep: string;
    value: number;
  }>(`
    SELECT a.entity, ${period === NO_PERIOD ? "NULL" : "a.snapshot.period"} AS period,
           strftime(${timestepSql("a.snapshot", period)}, '%Y-%m-%dT%H:%M:%S') AS timestep, a.value
    FROM ${view} a
    WHERE a.snapshot IS NOT NULL AND a.entity IN (${entities.map(sqlString).join(", ")})
    ORDER BY a.entity, a.snapshot`);
  const series = new Map<string, SeriesBlock[]>();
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
  return series;
}

/**
 * What the parent holds for the draft: the matched entities of each filter
 * change, and for each `multiply` or `add` the stored constant or series of
 * those entities. A `set` reads no value.
 */
export async function loadDraftBase(
  handle: RecordHandle,
  draftChanges: DraftChange[],
  period: string,
): Promise<DraftBase> {
  const changes = attributeChanges(draftChanges);
  const matches = await loadMatches(handle, changes, period);
  const base: DraftBase = { matches, stored: {} };
  const reading = changes.filter((change) => change.op !== "set");
  if (reading.length === 0) return base;

  const entitiesOf = new Map<string, Set<string>>();
  for (const change of reading) {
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
        if (summary.seriesRows > 0) withSeries.push(entity);
        else if (summary.constant !== null)
          base.stored[key] = { constant: summary.constant } satisfies StoredAttribute;
      }
      if (withSeries.length === 0) return;
      const series = await loadSeries(handle, period, attribute, withSeries);
      for (const [entity, blocks] of series)
        base.stored[storedKey(entity, attribute)] = { series: blocks };
    }),
  );
  return base;
}
