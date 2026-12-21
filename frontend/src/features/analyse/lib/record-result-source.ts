// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import {
  allQueries,
  snapshotHasPeriods,
  compileResultSql,
  runResultSql,
  runElementSql,
} from "./result-sql";
import { isTotal, elementSql, browserTotalSql, conditionsOn } from "./element-sql";
import { type ElementRow, hourlyTerms, type Answer, gathered, readHourly } from "./hourly-answer";
import type { QueryResult } from "./custom-query";
import { carrierRoles, resolveCarrierRoles } from "./carrier-roles";
import { browserQuery } from "../../project/lib/record-server/client";
import type { RecordHandle } from "../../project/lib/record-server/handle";
import { browserTable, readingTables } from "../../project/lib/record-server/browser-tables";
import {
  BROWSER_TABLES,
  followsPlacesInside,
  SOLVED_PERIODS,
  type BrowserTotal,
  type ResultQuery,
} from "./result-queries";
import type { QueryRequest, ResultSource, ResultTableInfo } from "./result-source";

// Answers the Analyse page from the record: an element's query (one aggregate
// of `value`, grouped by up to two columns, under the page filters) is
// compiled to SQL over one of the queries (resultQueries.ts) and runs on the
// server, next to the data. Only the grouped rows travel. A total over the whole year, and a
// query over time that names no place, run in the browser instead, on tables the server
// computes once.

/** A query as the element builder sees it. */
export function queryTableInfo(query: ResultQuery): ResultTableInfo {
  const { name, label, description, unit, valueLabel, columns, kind } = query;
  return {
    name,
    label,
    description,
    unit,
    valueLabel,
    columns,
    kind,
    builtIn: "builtIn" in query && query.builtIn === true,
    defaultAggregate: kind === "price" || kind === "power" ? "avg" : "sum",
    followsPlacesInside: followsPlacesInside(query),
  };
}

/** The record's investment periods, from one result (cached by the caller, through SWR). */
async function loadPeriods(handle: RecordHandle): Promise<string[]> {
  // A record without investment periods has none to list.
  await handle.register();
  if (!(await snapshotHasPeriods(handle))) return [];
  const rows = await runResultSql<{ period: string }>(
    handle,
    "SELECT DISTINCT @period_text(snapshot) AS period FROM dimensions.snapshot ORDER BY 1",
  );
  return rows.map((row) => row.period);
}

/** The periods one result solved, in order (cached by the caller, through SWR). */
async function loadSolvedPeriods(handle: RecordHandle): Promise<string[]> {
  await handle.register();
  if (!(await snapshotHasPeriods(handle))) return [];
  const rows = await runResultSql<{ period: string }>(handle, `${SOLVED_PERIODS} ORDER BY 1`);
  return rows.map((row) => row.period);
}

/** The SQL an element's query runs for one result, in full, for anyone who wants to reproduce its table. */
export async function reproducingSql(handle: RecordHandle, request: QueryRequest): Promise<string> {
  const source = allQueries().find((query) => query.name === request.query.table);
  if (!source)
    throw new Error(`There's no query named "${request.query.table}". Pick another in the editor.`);
  return compileResultSql(
    handle,
    elementSql(source, request),
    request.roles ?? carrierRoles(handle.project),
  );
}

function roundValue(value: number) {
  return Math.abs(value) >= 100 ? Math.round(value * 10) / 10 : Number(value.toPrecision(3));
}

/**
 * A guess of how long the session takes over `request`, for the queue to read the lighter first: a
 * per-period table has no snapshots, and the browser has the power at each snapshot (0) and other
 * hourly series (1) without places; a time series keeps every snapshot of its table (3); the rest add
 * the snapshots up (2). The first reads fill the browser's tables ahead of the others, the power
 * first, so that a changed filter is answered first.
 */
export function queryWeight(request: QueryRequest): number {
  const source = allQueries().find((query) => query.name === request.query.table);
  const hourly = source && hourlyTerms(source, request);
  if (hourly) return hourly.tables.length === 1 && source.kind === "power" ? 0 : 1;
  if (source?.kind === "static") return 0;
  return request.query.groupBy.includes("snapshot") ? 3 : 2;
}

/**
 * Whether one of the browser's tables answers a query of `source`: they add up the whole year, so
 * a query that shows snapshots or keeps only some of them runs in the session.
 */
function isBrowserTotal(source: ResultQuery, request: QueryRequest): boolean {
  const { aggregate, groupBy } = request.query;
  return (
    (!source.columns.includes("snapshot") || isTotal(source.kind, aggregate, groupBy)) &&
    conditionsOn(request, (name) => name === "snapshot").length === 0
  );
}

/** The rows of a total over the year, from the browser's table that `total` names. */
async function readBrowserTotal(
  handle: RecordHandle,
  source: ResultQuery,
  total: BrowserTotal,
  request: QueryRequest,
): Promise<ElementRow[]> {
  const roles = request.roles ?? carrierRoles(handle.project);
  const schema = await browserTable(
    handle,
    await compileResultSql(handle, BROWSER_TABLES[total.table], roles),
  );
  return browserQuery<ElementRow>(
    resolveCarrierRoles(browserTotalSql(source, total, request, `${schema}.rows`), roles),
  );
}

/** A row of listedSql: the labels of all series, or the values of one. */
interface ListedRow {
  s: string | null;
  labels: string[] | null;
  positions: number[] | null;
  listed: (number | null)[] | null;
}

/**
 * The answer of `sql`, an element's query over snapshots, as lists: its x labels in time order, then
 * a row per series with its values in that order, and their `positions` where it misses some. A row
 * per value is five times as much to send, and takes the browser seconds to read.
 */
const listedSql = (sql: string, hasSeries: boolean) => `WITH answer AS MATERIALIZED (
${sql}
), label AS MATERIALIZED (
    SELECT x, (row_number() OVER (ORDER BY min(o), x) - 1)::INTEGER AS position FROM answer GROUP BY x
)
SELECT NULL AS s, list(x ORDER BY position) AS labels, NULL AS positions, NULL AS listed FROM label
UNION ALL
SELECT ${hasSeries ? "s" : "''"}, NULL,
    CASE WHEN count(*) < (SELECT count(*) FROM label) THEN list(position ORDER BY position) END,
    list(value ORDER BY position)
FROM answer JOIN label USING (x)
GROUP BY ALL`;

/** The answer to a query over snapshots from the session, in a request of its own: sharing one would turn its lists into text. */
async function readListed(
  handle: RecordHandle,
  source: ResultQuery,
  request: QueryRequest,
): Promise<Answer> {
  const roles = request.roles ?? carrierRoles(handle.project);
  const sql = await compileResultSql(handle, elementSql(source, request), roles);
  const rows = await handle.serverQuery<ListedRow>(
    listedSql(sql, request.query.groupBy.length > 1),
  );
  const xLabels = rows.find(({ labels }) => labels !== null)?.labels ?? [];
  const spread = (values: (number | null)[], positions: number[]) => {
    const column = Array<number | null>(xLabels.length).fill(null);
    positions.forEach((position, index) => (column[position] = values[index]));
    return column;
  };
  return {
    xLabels,
    orders: xLabels.map((_, position) => position),
    columns: new Map(
      rows.flatMap(({ s, positions, listed }) =>
        listed === null ? [] : [[s ?? "", positions ? spread(listed, positions) : listed] as const],
      ),
    ),
  };
}

/** The answer to a query, from wherever it is cheapest to read. */
async function readAnswer(
  handle: RecordHandle,
  source: ResultQuery,
  request: QueryRequest,
): Promise<Answer> {
  const hourly = hourlyTerms(source, request);
  if (hourly) return readHourly(handle, source, request, hourly);
  if (request.query.groupBy[0] === "snapshot") return readListed(handle, source, request);
  const { total } = source;
  return gathered(
    total !== undefined && isBrowserTotal(source, request)
      ? await readBrowserTotal(handle, source, total, request)
      : await runElementSql<ElementRow>(handle, elementSql(source, request), request.roles),
  );
}

async function runQuery(handle: RecordHandle, request: QueryRequest): Promise<QueryResult> {
  const source = allQueries().find((query) => query.name === request.query.table);
  if (!source)
    throw new Error(`There's no query named "${request.query.table}". Pick another in the editor.`);
  const { xLabels, orders, columns } = await readingTables(handle, () =>
    readAnswer(handle, source, request),
  );
  const { query } = request;
  const [xColumn = null, seriesColumn = null] = query.groupBy;

  // X labels in time order for snapshots, else by name; series by name.
  const byName = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true });
  let shown = xLabels
    .map((_, index) => index)
    .sort(
      xColumn === "snapshot"
        ? (a, b) => orders[a]! - orders[b]!
        : (a, b) => byName(xLabels[a], xLabels[b]),
    );
  const names = seriesColumn ? [...columns.keys()].sort(byName) : [""];

  // Ordering and the limit pick X-axis labels; with series, by their total.
  if (query.orderBy) {
    const { by, direction } = query.orderBy;
    const sign = direction === "asc" ? 1 : -1;
    const totals = xLabels.map((_, index) =>
      names.reduce((sum, name) => sum + (columns.get(name)?.[index] ?? 0), 0),
    );
    shown = shown.toSorted(
      (a, b) => sign * (by === "value" ? totals[a] - totals[b] : byName(xLabels[a], xLabels[b])),
    );
  }
  if (query.limit !== null) shown = shown.slice(0, query.limit);
  // Rounded last, so ordering and the limit don't tie values that only differ past the rounding.
  const rounded = (value: number | null | undefined) =>
    value === null || value === undefined ? null : roundValue(Number(value));
  const series = names
    .map((name) => ({
      name: seriesColumn ? name : source.valueLabel,
      values: shown.map((index) => rounded(columns.get(name)?.[index])),
    }))
    .filter((item) => item.values.some((value) => value !== null));
  return {
    table: queryTableInfo(source),
    xColumn,
    seriesColumn,
    xLabels: xColumn ? shown.map((index) => xLabels[index]) : [""],
    series,
    isThinned: request.thinnedFor !== undefined,
  };
}

export const recordResultSource: ResultSource = { loadPeriods, loadSolvedPeriods, runQuery };
