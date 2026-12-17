// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import type { CommitLabel, SetOperation } from "./record-server/api";
import {
  applyChanges,
  type DraftAttributeChange,
  type DraftChange,
  type DraftChangeTarget,
} from "./draft-scenarios";

// A draft's changes as the operations a commit takes. The session applies only
// `set`, so `multiply` and `add` are worked out here from the values the
// draft's parent holds (ADR 699).

/**
 * The most values one operation carries: a `set` lists at most this many
 * labels in `at`, or, for a series, this many snapshots. It is far above the
 * largest series of the example project, so a change splits only when it is
 * larger than any seen so far.
 */
export const MAX_VALUES_PER_OPERATION = 20_000;

/** A run of one series' values at consecutive timesteps of one period; `period` is null for a record without periods. */
export interface SeriesBlock {
  period: string | number | null;
  timesteps: string[];
  values: number[];
}

/** What the parent stores for one entity's attribute: a constant (null where it is not a number), or a series. */
export type StoredAttribute = { constant: number | null } | { series: SeriesBlock[] };

/** What the parent holds, for the changes of a draft. */
export interface DraftBase {
  /**
   * Per filter or list change id: the entities it matches (a list, those of its names the parent
   * has; a filter, those in the periods it holds).
   */
  matches: Record<string, string[]>;
  /** Per `storedKey`: the value the parent stores; an entity that stores none has no key. */
  stored: Record<string, StoredAttribute>;
  /** The record's investment periods (see `seriesPeriods`). */
  periods: readonly string[];
}

export const storedKey = (entity: string, attribute: string) => `${entity}\n${attribute}`;

export interface Expansion {
  operations: SetOperation[];
  /** How many entities a `multiply` or `add` found no value to change on. */
  leftOut: number;
}

/**
 * The entities a change acts on: its one entity, else those the base lists for it, in that order.
 */
export function matchedEntities(
  change: Pick<DraftAttributeChange, "id" | "target">,
  base: DraftBase,
): string[] {
  const target: DraftChangeTarget = change.target;
  return target.kind === "entity" ? [target.entity] : (base.matches[change.id] ?? []);
}

/**
 * The periods whose snapshots a change rewrites in a series: those of a filter stored as active
 * in some, but not all, of the record's `periods`. Null, for every other change (a list among
 * them), rewrites the whole series: a filter stored without a scope (made before it was kept)
 * changed the whole series then. A constant always changes whole.
 */
export function seriesPeriods(
  target: DraftChangeTarget,
  periods: readonly string[],
): Set<string> | null {
  if (target.kind !== "filter" || target.scope !== "active" || !target.periods) return null;
  const chosen = new Set(target.periods);
  return periods.every((period) => chosen.has(period)) ? null : chosen;
}

function chunked<T>(items: readonly T[], size: number): T[][] {
  const parts: T[][] = [];
  for (let start = 0; start < items.length; start += size)
    parts.push(items.slice(start, start + size));
  return parts;
}

/** One `set` of `value` per run of at most MAX_VALUES_PER_OPERATION entities. */
function setEntities(attribute: string, entities: string[], value: number): SetOperation[] {
  return chunked(entities, MAX_VALUES_PER_OPERATION).map((part) => ({
    op: "set",
    name: attribute,
    at: { entity: part.length === 1 ? part[0] : part },
    value,
  }));
}

/** One `set` per run of at most MAX_VALUES_PER_OPERATION entities, with a value for each. */
function setEachEntity(attribute: string, entities: string[], values: number[]): SetOperation[] {
  return chunked(entities, MAX_VALUES_PER_OPERATION).map((part, index) => ({
    op: "set",
    name: attribute,
    at: { entity: part },
    values: values.slice(index * MAX_VALUES_PER_OPERATION, (index + 1) * MAX_VALUES_PER_OPERATION),
  }));
}

/** The operations that set one entity's series: one per period, split when a period is longer than the limit. */
function setSeries(attribute: string, entity: string, blocks: SeriesBlock[]): SetOperation[] {
  return blocks.flatMap((block) =>
    chunked(block.timesteps, MAX_VALUES_PER_OPERATION).map((steps, index): SetOperation => {
      const at: Record<string, CommitLabel | CommitLabel[]> =
        block.period === null
          ? { entity, timestep: steps }
          : { entity, period: block.period, timestep: steps };
      const start = index * MAX_VALUES_PER_OPERATION;
      return {
        op: "set",
        name: attribute,
        at,
        values: block.values.slice(start, start + steps.length),
      };
    }),
  );
}

const finite = (value: number | null): value is number => value !== null && Number.isFinite(value);

/**
 * The series after the change, value by value, and the blocks it changed: those of `periods`, or
 * every block when that is null or the record has no periods. Null when a value comes out as no
 * finite number, which the session refuses.
 */
function changedSeries(
  blocks: SeriesBlock[],
  change: Pick<DraftAttributeChange, "op" | "value">,
  periods: Set<string> | null,
): { blocks: SeriesBlock[]; changed: SeriesBlock[] } | null {
  const changing = (period: SeriesBlock["period"]) =>
    periods === null || period === null || periods.has(String(period));
  const after = blocks.map((block) =>
    changing(block.period)
      ? { ...block, values: block.values.map((value) => applyChanges(value, [change])) }
      : block,
  );
  const changed = after.filter((block) => changing(block.period));
  return changed.every((block) => block.values.every(finite))
    ? { blocks: after as SeriesBlock[], changed: changed as SeriesBlock[] }
    : null;
}

/**
 * The operations of the draft's attribute changes, in the draft's order. A
 * later change on an entity's attribute starts from what the earlier ones
 * left, so a `multiply` after a `set` multiplies the set value. Within one
 * `multiply` or `add`, the constants come first, as one operation, then each
 * series. A list change rewrites each entity's whole series. A filter change
 * active in some, but not all, of the record's periods rewrites only their
 * snapshots of a series, so even its `set` reads the series first (see
 * `seriesPeriods`). New-entity changes are not expanded: a draft that has one
 * cannot be saved.
 */
export function expandChanges(changes: DraftChange[], base: DraftBase): Expansion {
  const current = new Map<string, StoredAttribute | undefined>();
  const stored = (entity: string, attribute: string) => {
    const key = storedKey(entity, attribute);
    return current.has(key) ? current.get(key) : base.stored[key];
  };
  const operations: SetOperation[] = [];
  const leftOut = new Set<string>();

  for (const change of changes) {
    if (change.kind !== "attribute") continue;
    const { attribute, op, value } = change;
    const entities = matchedEntities(change, base);
    const periods = seriesPeriods(change.target, base.periods);

    if (op === "set" && periods === null) {
      for (const entity of entities) current.set(storedKey(entity, attribute), { constant: value });
      operations.push(...setEntities(attribute, entities, value));
      continue;
    }

    const constants: { entity: string; value: number }[] = [];
    const series: { entity: string; blocks: SeriesBlock[] }[] = [];
    for (const entity of entities) {
      const before = stored(entity, attribute);
      if (before && "series" in before) {
        const after = changedSeries(before.series, change, periods);
        if (after) {
          current.set(storedKey(entity, attribute), { series: after.blocks });
          series.push({ entity, blocks: after.changed });
        } else leftOut.add(entity);
      } else {
        const after = applyChanges(before?.constant ?? null, [change]);
        if (finite(after)) {
          current.set(storedKey(entity, attribute), { constant: after });
          constants.push({ entity, value: after });
        } else leftOut.add(entity);
      }
    }
    operations.push(
      ...setEachEntity(
        attribute,
        constants.map((item) => item.entity),
        constants.map((item) => item.value),
      ),
      ...series.flatMap((item) => setSeries(attribute, item.entity, item.blocks)),
    );
  }
  return { operations, leftOut: leftOut.size };
}
