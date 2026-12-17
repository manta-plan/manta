// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import {
  LATEST_PERIOD,
  isPlaceholderCondition,
  type Aggregate,
  type QueryCondition,
  type QueryResult,
  type Resolution,
} from "./custom-query";
import { carrierRoles, resolveCarrierRoles, type CarrierRoles } from "./carrier-roles";
import { CARRIER_GROUPS, type InspectFilters } from "./inspect-filters";
import { sqlString } from "../../project/lib/record-server/client";
import { coalescer, type Coalescer } from "../../project/lib/record-server/coalesce";
import type { RecordHandle } from "../../project/lib/record-server/handle";
import { readBrowserTable } from "../../project/lib/record-server/browser-tables";
import { hasPeriodsSql } from "../../level/level-sql";
import {
  BROWSER_TABLES,
  BUILT_IN_QUERIES,
  compileQuerySql,
  followsPlacesInside,
  withPlaceFilter,
  type BrowserTotal,
  type OutputColumn,
  type ResultQuery,
  type ValueKind,
} from "./result-queries";
import type { QueryRequest, ResultSource, ResultTableInfo } from "./result-source";

// Answers the Analyse page from the record: an element's query (one aggregate
// of `value`, grouped by up to two columns, under the page filters) is
// compiled to SQL over one of the queries (resultQueries.ts) and runs on the
// server, next to the data. Only the grouped rows travel. A total over the whole year
// runs in the browser instead, on a small table the server computes once.

/** Every table elements can read: the computed ones. */
export function allQueries(): ResultQuery[] {
  return BUILT_IN_QUERIES;
}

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

// ------------------------------------------------------------ Running SQL

const periodShapes = new Map<string, Promise<boolean>>();

/** Whether the record's snapshot is over an investment period; read once per result, however many ask at once. */
function snapshotHasPeriods(handle: RecordHandle): Promise<boolean> {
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

/** `sql` ready to run on one result, its markers written out for what that result declares. */
async function compileResultSql(
  handle: RecordHandle,
  sql: string,
  roles: CarrierRoles,
): Promise<string> {
  await handle.register();
  const [hasPeriods, declared] = await Promise.all([
    snapshotHasPeriods(handle),
    handle.declaredAttributes(),
  ]);
  return compileQuerySql(sql, handle.prefix, declared, hasPeriods, roles);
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
async function runElementSql<T>(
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

/** A column's labels in one query, for the builder's value pickers (at most 500). */
export async function loadColumnValues(
  handle: RecordHandle,
  queryName: string,
  column: string,
): Promise<string[]> {
  const name = `"${column.replaceAll('"', '""')}"`;
  const rows = await runResultSql<{ v: string }>(
    handle,
    `SELECT DISTINCT CAST(${name} AS VARCHAR) AS v FROM ${queryName} WHERE ${name} IS NOT NULL ORDER BY 1 LIMIT 500`,
  );
  return rows.map((row) => row.v);
}

/** The countries the record's buses are in, for the country filter's values. */
export async function loadCountries(handle: RecordHandle): Promise<string[]> {
  const rows = await runResultSql<{ country: string }>(
    handle,
    "SELECT DISTINCT country FROM properties.bus WHERE country IS NOT NULL AND country <> '' ORDER BY 1",
  );
  return rows.map((row) => row.country);
}

/** The carriers of the record's buses (AC, H2, heat, …), for the sector filter's values. */
export async function loadBusCarriers(handle: RecordHandle): Promise<string[]> {
  const rows = await runResultSql<{ carrier: string }>(
    handle,
    "SELECT DISTINCT carrier FROM manta.bus_location WHERE carrier IS NOT NULL AND carrier <> '' ORDER BY 1",
  );
  return rows.map((row) => row.carrier);
}

// ------------------------------------------------------------ Element queries

const AGGREGATES: Record<Aggregate, string> = { sum: "sum", avg: "avg", max: "max", min: "min" };

/** How a timed query's values combine over places and labels at one snapshot, then over snapshots. */
function timedAggregates(kind: ValueKind, aggregate: Aggregate): { space: string; time: string } {
  const space = kind === "price" ? AGGREGATES[aggregate] : "sum";
  if (aggregate === "avg")
    return {
      space,
      time: kind === "energy" ? "avg(v)" : "sum(v * weight) / nullif(sum(weight), 0)",
    };
  if (aggregate === "sum") return { space, time: kind === "energy" ? "sum(v)" : "sum(v * weight)" };
  return { space, time: `${AGGREGATES[aggregate]}(v)` };
}

/** Whether a query only adds energies up, hours included, so that adding them per snapshot first changes nothing but the cost. */
function isTotal(kind: ValueKind, aggregate: Aggregate, groups: readonly string[]): boolean {
  return kind === "energy" && aggregate === "sum" && !groups.includes("snapshot");
}

/** Whether a carrier label belongs to one of the groups the filter keeps: carrierGroupOf's matching, in SQL. */
function carrierCondition(groups: string[]): string {
  const matches = CARRIER_GROUPS.filter((group) => groups.includes(group.id)).flatMap((group) =>
    group.match.map((match) => match.toLowerCase()),
  );
  return matches.length === 0
    ? "false"
    : `(${matches.map((match) => `starts_with(lower(carrier), ${sqlString(match)})`).join(" OR ")})`;
}

const sqlStrings = (values: string[]) => values.map(sqlString).join(", ");

/** SQL for what an element's query looks up about the record, beyond the rows of its table. */
interface RecordLookups {
  /** The last of all the record's periods. */
  latestPeriod: string;
  /** How many periods the record has, in a query that aggregates. */
  periodCount: string;
  /** Whether a row's location has a bus in one of `countries`, by the buses' own country property. */
  isInCountries: (countries: string[]) => string;
}

const SESSION_LOOKUPS: RecordLookups = {
  latestPeriod: "(SELECT max(@period_text(snapshot)) FROM dimensions.snapshot)",
  periodCount: "(SELECT count(DISTINCT @period_text(snapshot)) FROM dimensions.snapshot)",
  isInCountries: (countries) =>
    `bus IN (SELECT bl.location FROM manta.bus_location bl JOIN properties.bus b ON b.bus = bl.bus WHERE b.country IN (${sqlStrings(countries)}))`,
};

/** The lookups in the columns that each of BROWSER_TABLES has for them. */
const tableLookups = (table: string): RecordLookups => ({
  latestPeriod: `(SELECT any_value(latest_period) FROM ${table})`,
  periodCount: `(SELECT any_value(period_count) FROM ${table})`,
  isInCountries: (countries) =>
    `bus IN (SELECT bus FROM ${table} WHERE list_has_any(countries, [${sqlStrings(countries)}]))`,
});

/** What the bus and country filters keep: both hold when both are set. */
export function busConditions(
  filters: Pick<InspectFilters, "buses" | "countries">,
  lookups: RecordLookups = SESSION_LOOKUPS,
): string[] {
  return [
    ...(filters.buses.length > 0 ? [`bus IN (${sqlStrings(filters.buses)})`] : []),
    ...(filters.countries.length > 0 ? [lookups.isInCountries(filters.countries)] : []),
  ];
}

/**
 * The day of the year of a snapshot in the 366-day calendar the time and week
 * filters are labelled in (the leap year 2000), whatever year the snapshot is in.
 */
const DAY_OF_YEAR =
  "dayofyear(make_date(2000, month(@timestep(snapshot)), day(@timestep(snapshot))))";

const column = (name: string) => `"${name.replaceAll('"', '""')}"`;

export function conditions(
  request: QueryRequest,
  lookups: RecordLookups = SESSION_LOOKUPS,
): string[] {
  const literalSql = (value: string) =>
    value === LATEST_PERIOD ? lookups.latestPeriod : sqlString(value);
  const { query, filters } = request;
  return query.where.flatMap((condition): string[] => {
    // A condition with nothing picked yet keeps everything.
    if (!isPlaceholderCondition(condition))
      return condition.values.length === 0
        ? []
        : [
            `CAST(${column(condition.column)} AS VARCHAR) IN (${condition.values.map(literalSql).join(", ")})`,
          ];
    if (condition.placeholder === "buses") return busConditions(filters, lookups);
    if (condition.placeholder === "bus_carriers")
      return filters.busCarriers.length > 0
        ? [`${column(condition.column)} IN (${filters.busCarriers.map(sqlString).join(", ")})`]
        : [];
    if (condition.placeholder === "time_range")
      return filters.timeRange !== null
        ? [
            `${DAY_OF_YEAR} BETWEEN ${Math.trunc(filters.timeRange[0])} AND ${Math.trunc(filters.timeRange[1])}`,
          ]
        : [];
    if (condition.placeholder === "week")
      return filters.week !== null
        ? [`(${DAY_OF_YEAR} - 1) // 7 + 1 = ${Math.trunc(filters.week)}`]
        : [];
    if (condition.placeholder === "month")
      return filters.month !== null
        ? [`month(@timestep(snapshot)) = ${Math.trunc(filters.month)}`]
        : [];
    if (condition.placeholder === "countries")
      return filters.countries.length > 0
        ? [`${column(condition.column)} IN (${filters.countries.map(sqlString).join(", ")})`]
        : [];
    if (condition.placeholder === "period")
      return filters.period !== null ? [`period = ${sqlString(filters.period)}`] : [];
    return filters.carriers.length > 0 ? [carrierCondition(filters.carriers)] : [];
  });
}

/** How many periods the rows keep: 1 under the period filter, the values a period condition picks, else null (all of them). */
function periodsKept(query: QueryRequest["query"], request: QueryRequest): number | null {
  if (
    request.filters.period !== null &&
    query.where.some(
      (condition) => isPlaceholderCondition(condition) && condition.placeholder === "period",
    )
  )
    return 1;
  const picked = query.where.filter(
    (condition): condition is { column: string; values: string[] } =>
      !isPlaceholderCondition(condition) &&
      condition.column === "period" &&
      condition.values.length > 0,
  );
  if (picked.length === 0) return null;
  // The conditions are ANDed, so only the periods every one of them names are kept.
  const kept = picked
    .map((condition) => new Set(condition.values))
    .reduce((common, values) => new Set([...common].filter((value) => values.has(value))));
  return Math.max(kept.size, 1);
}

/**
 * The aggregate a query of a timed rate or price really runs: summing power
 * or prices over time gives no meaningful unit, so a sum averages there (a
 * rate still adds up over places at each snapshot). Amounts and per-period
 * values sum as asked.
 */
export function effectiveAggregate(kind: ValueKind, aggregate: Aggregate): Aggregate {
  return aggregate === "sum" && (kind === "power" || kind === "price") ? "avg" : aggregate;
}

/** The label of a snapshot's group: its own time, or the day or the Monday of the week it falls in. */
function timeLabelSql(resolution: Resolution | undefined): string {
  if (resolution === "day") return "strftime(@timestep(snapshot), '%-d %b')";
  if (resolution === "week")
    return "'week of ' || strftime(date_trunc('week', @timestep(snapshot)), '%-d %b')";
  return "strftime(@timestep(snapshot), '%-d %b %H:%M')";
}

/** A grouped column as a label: a snapshot as its time (with the period when more than one is shown). */
function labelSql(name: string, withPeriod: boolean, resolution?: Resolution): string {
  if (name !== "snapshot") return `coalesce(CAST(${column(name)} AS VARCHAR), '(none)')`;
  const time = timeLabelSql(resolution);
  return withPeriod ? `@period_prefix(snapshot) || ${time}` : time;
}

/** The element's query as SQL over its source query, which reads plain record names. */
export function elementSql(source: ResultQuery, request: QueryRequest): string {
  if (!followsPlacesInside(source)) return selectSql(source, request, SESSION_LOOKUPS);
  return `WITH ${source.name} AS NOT MATERIALIZED (
${atPlaces(source.sql, request, SESSION_LOOKUPS)}
)
${selectSql(source, request, SESSION_LOOKUPS)}`;
}

/** The element's query as SQL over `table`, the browser's table that the source's total reads. */
function browserTotalSql(source: TotalQuery, request: QueryRequest, table: string): string {
  const { total } = source;
  const lookups = tableLookups(total.table);
  return `WITH ${total.table} AS (
    FROM ${table}
), ${source.name} AS (
${atPlaces(total.sql, request, lookups)}
)
${selectSql(source, request, lookups)}`;
}

const followsBuses = (condition: QueryCondition) =>
  isPlaceholderCondition(condition) && condition.placeholder === "buses";

/** A query's `sql` with its place filter written out, for a request that follows the buses. */
function atPlaces(sql: string, request: QueryRequest, lookups: RecordLookups): string {
  const isFollowing = request.query.where.some(followsBuses);
  return withPlaceFilter(sql, isFollowing ? busConditions(request.filters, lookups) : []);
}

/** The select of the element's query from its source query, `lookups` saying where it finds the rest. */
function selectSql(source: ResultQuery, request: QueryRequest, lookups: RecordLookups): string {
  const { query } = request;
  // A sum over time of a rate or a price isn't a quantity: they average instead (see effectiveAggregate).
  const aggregate = effectiveAggregate(source.kind, query.aggregate);
  const outside = followsPlacesInside(source)
    ? { ...request, query: { ...query, where: query.where.filter((one) => !followsBuses(one)) } }
    : request;
  const where = conditions(outside, lookups);
  const from = `${source.name}${where.length > 0 ? ` WHERE ${where.join(" AND ")}` : ""}`;
  const groups = query.groupBy;
  const keys = ["x", "s"].slice(0, groups.length);
  const timed = source.columns.includes("snapshot");
  // A sum over several periods is an average period's (a year's), not the periods added up.
  const periods = periodsKept(query, request);
  const perPeriod =
    aggregate === "sum" &&
    source.columns.includes("period") &&
    !groups.includes("period") &&
    // A snapshot belongs to one period, so its group is already a period's.
    !groups.includes("snapshot") &&
    periods !== 1
      ? periods === null
        ? ` / ${lookups.periodCount}`
        : ` / ${periods}`
      : "";
  const resolution = groups[0] === "snapshot" ? query.resolution : undefined;
  const order =
    groups[0] === "snapshot"
      ? `epoch(${resolution ? "min" : "any_value"}(@timestep(snapshot))) + 1e10 * coalesce(any_value(@period_num(snapshot)), 0)`
      : "NULL::DOUBLE";
  if (source.kind === "static" || !timed || isTotal(source.kind, aggregate, groups)) {
    const selects = groups.map((name, index) => `${labelSql(name, true)} AS ${keys[index]}`);
    const combined =
      source.weighting && aggregate === "avg"
        ? `sum(value * ${source.weighting}) / nullif(sum(${source.weighting}), 0)`
        : `${AGGREGATES[aggregate]}(value)${perPeriod}`;
    return `SELECT ${[...selects, `${combined} AS value`, `${order} AS o`].join(", ")} FROM ${from}${groups.length ? " GROUP BY ALL" : ""}`;
  }
  // Per snapshot first (summing or averaging over places), then over snapshots.
  const { space, time } = timedAggregates(source.kind, aggregate);
  const weight = source.weighting ? `any_value(${source.weighting})` : "1";
  const inner = `SELECT ${[...groups.filter((name) => name !== "snapshot").map(column), "snapshot", `${space}(value) AS v`, `${weight} AS weight`].join(", ")} FROM ${from} GROUP BY ALL`;
  const selects = groups.map(
    (name, index) =>
      `${labelSql(name, request.filters.period === null, resolution)} AS ${keys[index]}`,
  );
  return `SELECT ${[...selects, `${time}${perPeriod} AS value`, `${order} AS o`].join(", ")} FROM (${inner})${groups.length ? " GROUP BY ALL" : ""}`;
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
 * per-period table has no snapshots (0); a time series keeps every snapshot of its table (2); the
 * rest add the snapshots up (1).
 */
export function queryWeight(request: QueryRequest): number {
  const source = allQueries().find((query) => query.name === request.query.table);
  if (source?.kind === "static") return 0;
  return request.query.groupBy.includes("snapshot") ? 2 : 1;
}

interface ElementRow {
  x?: string;
  s?: string;
  value: number | null;
  o: number | null;
}

type TotalQuery = ResultQuery & { total: BrowserTotal };

/**
 * Whether one of the browser's tables answers a query of `source`: they add up the whole year, so
 * a query that shows snapshots or keeps only some of them runs in the session.
 */
function isBrowserTotal(source: ResultQuery, request: QueryRequest): source is TotalQuery {
  const { query } = request;
  const onTime = query.where.filter((condition) => condition.column === "snapshot");
  return (
    source.total !== undefined &&
    (!source.columns.includes("snapshot") ||
      isTotal(source.kind, query.aggregate, query.groupBy)) &&
    conditions({ ...request, query: { ...query, where: onTime } }).length === 0
  );
}

/** The rows of a total over the year, from the browser's table that its source names. */
async function runBrowserTotal(
  handle: RecordHandle,
  source: TotalQuery,
  request: QueryRequest,
): Promise<ElementRow[]> {
  const roles = request.roles ?? carrierRoles(handle.project);
  return readBrowserTable<ElementRow>(
    handle,
    await compileResultSql(handle, BROWSER_TABLES[source.total.table], roles),
    (table) => resolveCarrierRoles(browserTotalSql(source, request, table), roles),
  );
}

async function runQuery(handle: RecordHandle, request: QueryRequest): Promise<QueryResult> {
  const source = allQueries().find((query) => query.name === request.query.table);
  if (!source)
    throw new Error(`There's no query named "${request.query.table}". Pick another in the editor.`);
  const rows = isBrowserTotal(source, request)
    ? await runBrowserTotal(handle, source, request)
    : await runElementSql<ElementRow>(handle, elementSql(source, request), request.roles);
  const { query } = request;
  const [xColumn = null, seriesColumn = null] = query.groupBy;

  // X labels in time order for snapshots, else by name; series by name.
  const firstOrder = new Map<string, number>();
  for (const row of rows)
    if (row.o !== null && !firstOrder.has(row.x ?? "")) firstOrder.set(row.x ?? "", Number(row.o));
  const byName = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true });
  let xLabels = [...new Set(rows.map((row) => row.x ?? ""))].sort(
    xColumn === "snapshot" ? (a, b) => firstOrder.get(a)! - firstOrder.get(b)! : byName,
  );
  const seriesLabels = seriesColumn
    ? [...new Set(rows.map((row) => row.s ?? ""))].sort(byName)
    : [null];
  // Labels can hold any character, so cells are keyed by x then series, not by a joined string.
  const cells = new Map<string, Map<string, number | null>>();
  for (const row of rows) {
    const x = row.x ?? "";
    if (!cells.has(x)) cells.set(x, new Map());
    cells.get(x)!.set(row.s ?? "", row.value === null ? null : Number(row.value));
  }
  // Unrounded, so ordering and the limit don't tie values that only differ past the rounding.
  let matrix = xLabels.map((x) => seriesLabels.map((s) => cells.get(x)?.get(s ?? "") ?? null));

  // Ordering and the limit pick X-axis labels; with series, by their total.
  if (query.orderBy) {
    const sign = query.orderBy.direction === "asc" ? 1 : -1;
    const ordered = xLabels.map((label, index) => ({
      label,
      index,
      total: matrix[index].reduce<number>((sum, value) => sum + (value ?? 0), 0),
    }));
    ordered.sort(
      (a, b) =>
        sign * (query.orderBy!.by === "value" ? a.total - b.total : byName(a.label, b.label)),
    );
    xLabels = ordered.map((item) => item.label);
    matrix = ordered.map((item) => matrix[item.index]);
  }
  if (query.limit !== null) {
    xLabels = xLabels.slice(0, query.limit);
    matrix = matrix.slice(0, query.limit);
  }
  const series = seriesLabels
    .map((label, index) => ({
      name: label ?? source.valueLabel,
      values: matrix.map((row) => (row[index] === null ? null : roundValue(row[index]))),
    }))
    .filter((item) => item.values.some((value) => value !== null));
  return {
    table: queryTableInfo(source),
    xColumn,
    seriesColumn,
    xLabels: xColumn ? xLabels : [""],
    series,
  };
}

export const recordResultSource: ResultSource = { loadPeriods, runQuery };
