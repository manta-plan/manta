// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { carrierRoles, type CarrierRoles } from "./carrier-roles";
import { getResultSelection } from "../../project/lib/record-server/api";
import { coalescer, type Coalescer } from "../../project/lib/record-server/coalesce";
import type { RecordHandle } from "../../project/lib/record-server/handle";
import { hasPeriodsSql } from "../../level/level-sql";
import {
  BUILT_IN_QUERIES,
  compileQuerySql,
  readsStepPeriod,
  type OutputColumn,
  type ResultQuery,
} from "./result-queries";

// Runs SQL over the queries of Analyse (result-queries.ts) in the session of a result.

/** Every table elements can read: the computed ones. */
export function allQueries(): ResultQuery[] {
  return BUILT_IN_QUERIES;
}

const periodShapes = new Map<string, Promise<boolean>>();

/** Whether the record's snapshot is over an investment period; read once per result, however many ask at once. */
export function snapshotHasPeriods(handle: RecordHandle): Promise<boolean> {
  const key = `${handle.project}\n${handle.revision}`;
  const known = periodShapes.get(key);
  if (known !== undefined) return known;
  const shape = handle
    .serverQuery<{ periods: boolean }>(
      compileQuerySql(hasPeriodsSql("dimensions.snapshot"), handle.prefix, new Set()),
    )
    .then(([row]) => row === undefined || row.periods);
  periodShapes.set(key, shape);
  shape.catch(() => periodShapes.delete(key));
  return shape;
}

const stepPeriods = new Map<string, Promise<string | null>>();

/**
 * The one period that the step which wrote the result selected, or null when it selected none or
 * the result has no recorded run. Such a step solved that period alone, though its revision keeps
 * the `p` of the periods that earlier steps solved. Read once per result, however many ask at once.
 */
export function stepPeriod(handle: RecordHandle): Promise<string | null> {
  const key = `${handle.project}\n${handle.store}\n${handle.revision}`;
  const known = stepPeriods.get(key);
  if (known !== undefined) return known;
  const period = getResultSelection(handle.project, handle.store, handle.revision).then(
    ({ selection }) => (selection?.period === undefined ? null : String(selection.period)),
  );
  stepPeriods.set(key, period);
  period.catch(() => stepPeriods.delete(key));
  return period;
}

/** `sql` ready to run on one result, its markers written out for what that result declares. */
export async function compileResultSql(
  handle: RecordHandle,
  sql: string,
  roles: CarrierRoles,
): Promise<string> {
  await handle.register();
  const [hasPeriods, declared] = await Promise.all([
    snapshotHasPeriods(handle),
    handle.declaredAttributes(),
  ]);
  const selected = hasPeriods && readsStepPeriod(sql) ? await stepPeriod(handle) : null;
  return compileQuerySql(sql, handle.prefix, declared, hasPeriods, roles, selected);
}

/** Rows of `sql` (plain record names; computed tables by name) for one result. */
export async function runResultSql<T>(
  handle: RecordHandle,
  sql: string,
  roles: CarrierRoles = carrierRoles(handle.project),
): Promise<T[]> {
  return handle.serverQuery<T>(await compileResultSql(handle, sql, roles));
}

const elementQueries = new Map<string, Coalescer>();

const identities = new WeakMap<object, number>();

let identityCount = 0;

function identityOf(value: object | undefined): number {
  if (value === undefined) return 0;
  if (!identities.has(value)) identities.set(value, ++identityCount);
  return identities.get(value)!;
}

/** Which element queries can share a request: those of one revision, with the same diffs registered and the same stop signal. */
function requestGroup(handle: RecordHandle): string {
  return `${handle.project}\n${handle.revision}\n${identityOf(handle.diffs)}\n${identityOf(handle.signal)}`;
}

/** Like runResultSql, in a request shared with the element queries of the same result asked in the same turn. */
export async function runElementSql<T>(
  handle: RecordHandle,
  sql: string,
  roles: CarrierRoles = carrierRoles(handle.project),
): Promise<T[]> {
  const group = requestGroup(handle);
  let queries = elementQueries.get(group);
  if (!queries) {
    queries = coalescer(
      (sqls) => handle.serverQueries(sqls),
      (one) => handle.serverQuery(one),
      () => elementQueries.delete(group),
    );
    elementQueries.set(group, queries);
  }
  return (await queries.ask(await compileResultSql(handle, sql, roles))) as T[];
}

/** The columns `sql` returns, and their types, without reading its rows. */
export function describeResultSql(handle: RecordHandle, sql: string): Promise<OutputColumn[]> {
  return runResultSql<OutputColumn>(
    handle,
    `SELECT column_name AS name, column_type AS type FROM (DESCRIBE (\n${sql.trim().replace(/;\s*$/, "")}\n))`,
  );
}

/** Which component types each attribute belongs to, for grouping the raw tables. */
export async function loadAttributeTypes(handle: RecordHandle): Promise<Map<string, string[]>> {
  const rows = await runResultSql<{ attribute: string; ctypes: string[] }>(
    handle,
    "SELECT attribute, list(DISTINCT ctype ORDER BY ctype) AS ctypes FROM manta.ctype_attributes GROUP BY attribute",
  );
  return new Map(rows.map((row) => [row.attribute, Array.from(row.ctypes ?? [])]));
}
