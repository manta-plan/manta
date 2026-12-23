// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { carrierRoles, type CarrierRoles } from "./carrier-roles";
import { ApiError } from "../../../api/manta";
import { coalescer, type Coalescer } from "../../project/lib/record-server/coalesce";
import type { RecordHandle } from "../../project/lib/record-server/handle";
import { hasPeriodsSql } from "../../level/level-sql";
import { readSelectedPeriod, readSolvedPeriods } from "../../level/solved-periods";
import {
  BUILT_IN_QUERIES,
  compileQuerySql,
  readsSolvedPeriods,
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

/** Whether the backend answered that it knows no selection of a result (its run is gone, say), which asking again won't change. */
const isUnknownSelection = (error: unknown) =>
  error instanceof ApiError && (error.status === 404 || error.status === 409);

const solvedPeriodLists = new Map<string, Promise<string[]>>();

/**
 * The periods the result solved, in order (see readSolvedPeriods); read once per result, however
 * many ask at once. When the period its step selected can't be read, the result counts every period
 * with dispatch rather than failing each element; the periods are read again next time, unless the
 * backend knows no selection.
 */
export function solvedPeriods(handle: RecordHandle): Promise<string[]> {
  const key = `${handle.project}\n${handle.store}\n${handle.revision}`;
  const known = solvedPeriodLists.get(key);
  if (known !== undefined) return known;
  let isFinal = true;
  const readSelected = (one: RecordHandle) =>
    readSelectedPeriod(one).catch((error: unknown) => {
      isFinal = isUnknownSelection(error);
      return null;
    });
  const read = async () => {
    const periods = await readSolvedPeriods(handle, await snapshotHasPeriods(handle), readSelected);
    if (!isFinal) solvedPeriodLists.delete(key);
    return periods;
  };
  const periods = read();
  solvedPeriodLists.set(key, periods);
  periods.catch(() => solvedPeriodLists.delete(key));
  return periods;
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
  const solved = readsSolvedPeriods(sql) ? await solvedPeriods(handle) : [];
  return compileQuerySql(sql, handle.prefix, declared, hasPeriods, roles, solved);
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
