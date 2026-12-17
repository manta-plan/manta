// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import {
  LATEST_PERIOD,
  isPlaceholderCondition,
  type Aggregate,
  type CustomQuery,
  type QueryCondition,
  type QueryResult,
  type Resolution,
} from "./custom-query";
import { readHourlyTable } from "./hourly-tables";
import { carrierRoles, resolveCarrierRoles, type CarrierRoles } from "./carrier-roles";
import { CARRIER_GROUPS, type InspectFilters } from "./inspect-filters";
import { browserColumns, browserQuery, sqlString } from "../../project/lib/record-server/client";
import { coalescer, type Coalescer } from "../../project/lib/record-server/coalesce";
import type { RecordHandle } from "../../project/lib/record-server/handle";
import {
  browserTable,
  hasBrowserTable,
  readingTables,
} from "../../project/lib/record-server/browser-tables";
import { hasPeriodsSql } from "../../level/level-sql";
import {
  BROWSER_TABLES,
  BUILT_IN_QUERIES,
  builtInQuery,
  compileQuerySql,
  followsPlacesInside,
  POWER_LABELS,
  resolveSnapshotParts,
  TIME_STEPS,
  withPlaceFilter,
  type BrowserTotal,
  type HourlyTerms,
  type OutputColumn,
  type ResultQuery,
  type ValueKind,
} from "./result-queries";
import type { QueryRequest, ResultSource, ResultTableInfo } from "./result-source";

// Answers the Analyse page from the record: an element's query (one aggregate
// of `value`, grouped by up to two columns, under the page filters) is
// compiled to SQL over one of the queries (resultQueries.ts) and runs on the
// server, next to the data. Only the grouped rows travel. A total over the whole year, and a
// query over time that names no place, run in the browser instead, on tables the server
// computes once.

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

/** The CTE `series` that the terms of a query read (see HourlyTerms), from the browser's tables `series`. */
const seriesCte = (series: string[]) => `series AS (
    ${series.map((name) => `FROM ${name}`).join(" UNION ALL ")}
)`;

/**
 * The SQL of rows with the labels that `column` has in a query that only adds power up, which the
 * session has without reading the power; undefined for other queries and for a column of time.
 */
function powerLabelsSql({ kind, total, hourly }: ResultQuery, column: string): string | undefined {
  if (isTime(column)) return undefined;
  if (kind === "energy" && total?.table === "energy")
    return `WITH energy AS (${POWER_LABELS}) ${total.sql}`;
  return kind === "power" && hourly?.tables.length === 1 && hourly.labels.includes(column)
    ? `WITH series AS (${POWER_LABELS}) ${hourly.terms}`
    : undefined;
}

/**
 * The SQL of rows with the labels that `column` has in a query, from tables that the browser has or
 * is loading; undefined without them. Its caller reads it inside `readingTables`. A list starts no
 * load, as filling a table takes the session longer than its own answer.
 */
async function browserLabelsSql(
  handle: RecordHandle,
  { total, hourly }: ResultQuery,
  column: string,
  roles: CarrierRoles,
): Promise<string | undefined> {
  const held = async (sqls: string[]) => {
    const compiled = await Promise.all(sqls.map((sql) => compileResultSql(handle, sql, roles)));
    return compiled.every((sql) => hasBrowserTable(handle, sql)) ? compiled : [];
  };
  if (hourly?.labels.includes(column)) {
    const sqls = await held(hourly.tables);
    const tables = await Promise.all(sqls.map((sql) => readHourlyTable(handle, sql)));
    const series = tables.map((table) => table.series);
    return series.length > 0 ? `WITH ${seriesCte(series)} ${hourly.terms}` : undefined;
  }
  if (total?.table !== "energy" || column === "snapshot") return undefined;
  const [sql] = await held([BROWSER_TABLES.energy]);
  return sql
    ? `WITH energy AS (FROM ${await browserTable(handle, sql)}.rows) FROM (${withPlaceFilter(total.sql, [])})`
    : undefined;
}

/** A column's labels in one query, for the builder's value pickers (at most 500). */
export async function loadColumnValues(
  handle: RecordHandle,
  queryName: string,
  name: string,
  roles: CarrierRoles = carrierRoles(handle.project),
): Promise<string[]> {
  const source = builtInQuery(queryName);
  if (!source)
    throw new Error(`There's no query named "${queryName}". Pick another in the editor.`);
  const listSql = (from: string) =>
    `SELECT DISTINCT CAST(${column(name)} AS VARCHAR) AS v FROM ${from} WHERE ${column(name)} IS NOT NULL ORDER BY 1 LIMIT 500`;
  const inSession = (from: string) => runResultSql<{ v: string }>(handle, listSql(from), roles);
  const powerSql = powerLabelsSql(source, name);
  const rows = powerSql
    ? await inSession(`(${powerSql})`)
    : await readingTables(handle, async () => {
        const sql = await browserLabelsSql(handle, source, name, roles);
        return sql
          ? browserQuery<{ v: string }>(resolveCarrierRoles(listSql(`(${sql})`), roles))
          : inSession(source.name);
      });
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

/** The SQL of an average of `value` by `weight`. A row without a value has no weight either, such as the capacity factor of a carrier before its first plant is built. */
const weightedAverage = (value: string, weight: string) =>
  `sum(${value} * ${weight}) / nullif(sum(${weight}) FILTER (WHERE ${value} IS NOT NULL), 0)`;

/** How a timed query's values combine over places and labels at one snapshot, then over snapshots. */
function timedAggregates(
  kind: ValueKind,
  aggregate: Aggregate,
  v = "v",
  weight = "weight",
): { space: string; time: string } {
  const space = kind === "price" ? AGGREGATES[aggregate] : "sum";
  if (aggregate === "avg")
    return {
      space,
      time: kind === "energy" ? `avg(${v})` : weightedAverage(v, weight),
    };
  if (aggregate === "sum")
    return { space, time: kind === "energy" ? `sum(${v})` : `sum(${v} * ${weight})` };
  return { space, time: `${AGGREGATES[aggregate]}(${v})` };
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

/** The lookups in TIME_STEPS, which has the periods without a result too. A query about places does not read it. */
const TIME_STEP_LOOKUPS: RecordLookups = {
  latestPeriod: "(SELECT max(period) FROM time_step)",
  periodCount: "(SELECT count(DISTINCT period) FROM time_step)",
  isInCountries: () => {
    throw new Error("The hourly series have no places.");
  },
};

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

/** The element's query as SQL over `table`, the browser's table that `total` reads. */
function browserTotalSql(
  source: ResultQuery,
  total: BrowserTotal,
  request: QueryRequest,
  table: string,
): string {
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

/** What turns a sum over several periods into an average period's (a year's): how many periods it is divided by. */
function perPeriodSql(source: ResultQuery, request: QueryRequest, lookups: RecordLookups): string {
  const { query } = request;
  const groups = query.groupBy;
  const periods = periodsKept(query, request);
  const isDivided =
    effectiveAggregate(source.kind, query.aggregate) === "sum" &&
    source.columns.includes("period") &&
    !groups.includes("period") &&
    // A snapshot belongs to one period, so its group is already a period's.
    !groups.includes("snapshot") &&
    periods !== 1;
  return isDivided ? ` / ${periods ?? lookups.periodCount}` : "";
}

/** The resolution of the time labels, which only a query over snapshots has. */
const resolutionOf = ({ groupBy, resolution }: CustomQuery) =>
  groupBy[0] === "snapshot" ? resolution : undefined;

/** What a group of snapshots sorts by; NULL for other groups, which sort by name. */
function orderSql({ groupBy, resolution }: CustomQuery): string {
  return groupBy[0] === "snapshot"
    ? `epoch(${resolution ? "min" : "any_value"}(@timestep(snapshot))) + 1e10 * coalesce(any_value(@period_num(snapshot)), 0)`
    : "NULL::DOUBLE";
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
  const perPeriod = perPeriodSql(source, request, lookups);
  const resolution = resolutionOf(query);
  const order = orderSql(query);
  if (source.kind === "static" || !timed || isTotal(source.kind, aggregate, groups)) {
    const selects = groups.map((name, index) => `${labelSql(name, true)} AS ${keys[index]}`);
    const combined =
      source.weighting && aggregate === "avg"
        ? weightedAverage("value", source.weighting)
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

interface ElementRow {
  x?: string | null;
  s?: string | null;
  value: number | null;
  o: number | null;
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

/** Whether a column of a query says when, not what. */
const isTime = (name: string) => ["period", "snapshot", "day", "hour"].includes(name);

/**
 * How the browser's hourly series answer a query of `source`, or undefined where the session has to.
 * The series are added up over places, so they have no answer for a query that groups or filters by
 * one; nor do they have the highest or lowest of the places' prices or shares.
 */
function hourlyTerms(source: ResultQuery, request: QueryRequest): HourlyTerms | undefined {
  const { aggregate, groupBy } = request.query;
  const { hourly, kind } = source;
  if (!hourly) return undefined;
  const isKnown = (name: string) => isTime(name) || hourly.labels.includes(name);
  return (kind === "power" || kind === "energy" || effectiveAggregate(kind, aggregate) === "avg") &&
    groupBy.every(isKnown) &&
    conditionsOn(request, (name) => !isKnown(name)).length === 0
    ? hourly
    : undefined;
}

/** The conditions of the query on the columns that `isOne` picks, under the page filters. */
function conditionsOn(
  request: QueryRequest,
  isOne: (column: string) => boolean,
  lookups?: RecordLookups,
): string[] {
  const where = request.query.where.filter((condition) => isOne(condition.column));
  return conditions({ ...request, query: { ...request.query, where } }, lookups);
}

/**
 * Whether a chart of the query can show fewer hours than it has: the browser has its hourly series,
 * and it shows them at each hour and in time order.
 */
export function canThin(request: QueryRequest): boolean {
  const { table, groupBy, resolution, orderBy, limit } = request.query;
  const source = allQueries().find((query) => query.name === table);
  return (
    source !== undefined &&
    hourlyTerms(source, request) !== undefined &&
    groupBy[0] === "snapshot" &&
    resolution === undefined &&
    orderBy === null &&
    limit === null
  );
}

/** A query's answer by column: the values of each series at each of the x labels, with what those sort by if they are times. */
interface Answer {
  xLabels: string[];
  orders: (number | null)[];
  columns: Map<string, ArrayLike<number | null>>;
}

/** The answer whose values are `rows`, each at its x and in its series. */
function gathered(rows: Iterable<ElementRow>): Answer {
  const positions = new Map<string, number>();
  const orders: (number | null)[] = [];
  const found = new Map<string, Map<number, number | null>>();
  for (const row of rows) {
    const [x, s] = [row.x ?? "", row.s ?? ""];
    if (!positions.has(x)) {
      positions.set(x, positions.size);
      orders.push(row.o);
    }
    if (!found.has(s)) found.set(s, new Map());
    found.get(s)!.set(positions.get(x)!, row.value);
  }
  const column = (values: Map<number, number | null>) =>
    orders.map((_, position) => values.get(position) ?? null);
  return {
    xLabels: [...positions.keys()],
    orders,
    columns: new Map([...found].map(([name, values]) => [name, column(values)])),
  };
}

/** One term of a query (see HourlyTerms) that its filters keep, with the labels of the group it counts in. */
interface Term {
  x: string | null;
  s: string | null;
  name: string;
  factor: string;
  weight: string | null;
  has_gaps: boolean;
  is_empty: boolean;
}

/** The SQL that lists the query's terms from the browser's tables `series`. */
function termsSql(
  source: ResultQuery,
  request: QueryRequest,
  { labels, terms }: HourlyTerms,
  series: string[],
): string {
  const where = conditionsOn(request, (name) => labels.includes(name));
  const label = (name: string | undefined) =>
    name !== undefined && labels.includes(name) ? labelSql(name, false) : "NULL::VARCHAR";
  const [x, s] = request.query.groupBy;
  const weight = source.kind === "power" || source.kind === "energy" ? "NULL" : "weight";
  return `WITH ${seriesCte(series)}
SELECT ${label(x)} AS x, ${label(s)} AS s, name, factor, ${weight} AS weight, has_gaps, is_empty
FROM (${terms}) terms JOIN (SELECT name, has_gaps, is_empty FROM series) USING (name)${where.length > 0 ? ` WHERE ${where.join(" AND ")}` : ""}`;
}

/**
 * The SQL of a group's value `v` at a time step, and of its `weight` in an average over time, from
 * the group's terms. Where no term has a value both are NULL, which only terms with gaps need to
 * look for.
 */
function atStepSql(kind: ValueKind, terms: Term[], hasGaps: boolean) {
  const added = (values: string[]) =>
    (hasGaps ? values.map((value) => `coalesce(${value}, 0)`) : values).join(" + ");
  const guarded = (sql: string) =>
    hasGaps
      ? `CASE WHEN coalesce(${terms.map(({ name }) => name).join(", ")}) IS NOT NULL THEN ${sql} END`
      : sql;
  const sum = added(
    terms.map(({ name, factor }) => `${factor === "1" ? "" : `${factor} * `}${name}::DOUBLE`),
  );
  if (kind === "power" || kind === "energy")
    return { v: guarded(sum), weight: guarded("duration") };
  const rows = added(
    terms.map(({ name, weight }) =>
      hasGaps ? `CASE WHEN ${name} IS NOT NULL THEN ${weight} END` : `${weight}::DOUBLE`,
    ),
  );
  return {
    v: guarded(`(${sum}) / nullif(${rows}, 0)`),
    weight: guarded(kind === "static" ? `(${rows}) * duration` : "duration"),
  };
}

/**
 * The SQL that adds up each of `groups`, the query's terms by the labels they count in, from the
 * browser's tables: a row per group of time steps, with the value of the i-th group as `v<i>`.
 */
function sumsSql(
  source: ResultQuery,
  request: QueryRequest,
  groups: Term[][],
  timeSteps: string,
  tables: string[],
): string {
  const { query, filters } = request;
  const { kind } = source;
  const isJoined = tables.length > 1;
  const steps = groups.map((terms) =>
    atStepSql(kind, terms, isJoined || terms.some((term) => term.has_gaps)),
  );
  const where = conditionsOn(request, isTime, TIME_STEP_LOOKUPS);
  const labels = query.groupBy.flatMap((name, index) =>
    isTime(name)
      ? `${labelSql(name, kind === "static" || filters.period === null, resolutionOf(query))} AS ${["x", "s"][index]}`
      : [],
  );
  const perPeriod = perPeriodSql(source, request, TIME_STEP_LOOKUPS);
  const aggregate = effectiveAggregate(kind, query.aggregate);
  const values = steps.map(({ weight }, index) => {
    const named = weight === "duration" ? weight : `w${index}`;
    const { time } = timedAggregates(kind, aggregate, `v${index}`, named);
    return `${time}${perPeriod} AS v${index}`;
  });
  const columns = steps.flatMap(({ v, weight }, index) => [
    `${v} AS v${index}`,
    ...(weight === "duration" ? [] : [`${weight} AS w${index}`]),
  ]);
  const [table, ...others] = tables;
  const select = `SELECT ${[...labels, ...values, `${orderSql(query)} AS o`].join(", ")} FROM at_step${labels.length > 0 ? " GROUP BY ALL" : ""}`;
  return `WITH time_step AS (
    SELECT *, strftime(@timestep(snapshot), '%m-%d') AS day, strftime(@timestep(snapshot), '%H') AS hour
    FROM ${timeSteps}
), at_step AS (
    SELECT snapshot, period, day, hour, duration, ${columns.join(", ")}
    FROM ${[table, ...others.map((name) => `FULL JOIN ${name} USING (id)`)].join(" ")}
    JOIN time_step USING (id)${where.length > 0 ? ` WHERE ${where.join(" AND ")}` : ""}
)${request.thinnedFor ? thinnedSql(select, groups.length, request.thinnedFor) : select}`;
}

/** How many of its time labels a thinned chart keeps, about: lines need more than the outline of a stack. */
export const THINNED_LABELS = { area: 1000, line: 2000 };

/** What decides which time labels a thinned chart keeps, as SQL over the values at one label. */
interface Shape {
  /** The one curve whose shape is kept. */
  height: string;
  /** The values whose highest and lowest labels are kept too, as lttb can miss them. */
  ends: string[];
}

/** The shape of a stack: its height above and below zero, added up, as supply and demand cancel in a balance. */
function stackShape(values: string[]): Shape {
  const side = (sign: "<" | ">") =>
    `coalesce(list_sum(list_filter([${values.join(", ")}], lambda v: v ${sign} 0)), 0)`;
  const height = `${side(">")} - ${side("<")}`;
  return { height, ends: [height, side(">"), side("<")] };
}

/**
 * The shape of several lines: their sum, each scaled by its range so that a small line counts too.
 * A line counts up to twice as much as the first, so that one that falls as another rises does not
 * cancel it.
 */
function linesShape(values: string[]): Shape {
  const scaled = values.map(
    (v, index) =>
      `${1 + index / values.length} * coalesce((${v} - avg(${v}) OVER ()) / nullif(max(${v}) OVER () - min(${v}) OVER (), 0), 0)`,
  );
  return { height: scaled.join(" + "), ends: values };
}

/**
 * The rows of `select`, which adds up `count` groups, at the time labels that keep the shape of
 * their chart, as DuckDB's lttb picks them. All series keep the same labels: a stack needs that, and
 * a tooltip lists only the lines that have a value at its label. Without its ORDER BY, lttb reads
 * the labels in the order they come.
 */
function thinnedSql(select: string, count: number, chart: "area" | "line"): string {
  const values = Array.from({ length: count }, (_, index) => `v${index}`);
  const { height, ends } = chart === "area" ? stackShape(values) : linesShape(values);
  const extremes = ends.flatMap((_, index) => [
    `arg_max(moment, end${index})`,
    `arg_min(moment, end${index})`,
  ]);
  return `, shown AS MATERIALIZED (
${select}
), label AS (
    SELECT o AS moment, ${height} AS height, ${ends.map((end, index) => `${end} AS end${index}`).join(", ")}
    FROM shown WHERE coalesce(${values.join(", ")}) IS NOT NULL
), kept AS (
    SELECT unnest(lttb(moment, height, ${THINNED_LABELS[chart]} ORDER BY moment)).x AS moment FROM label
    UNION ALL
    SELECT unnest([${extremes.join(", ")}]) FROM label
)
FROM shown WHERE o IN (FROM kept)`;
}

/**
 * The answer to a query that the browser's hourly series have. A group that never has a value, such
 * as a share of no capacity, keeps its label.
 */
async function readHourly(
  handle: RecordHandle,
  source: ResultQuery,
  request: QueryRequest,
  hourly: HourlyTerms,
): Promise<Answer> {
  const roles = request.roles ?? carrierRoles(handle.project);
  const compiled = (sql: string) => compileResultSql(handle, sql, roles);
  const [hasPeriods, timeSteps, tables] = await Promise.all([
    snapshotHasPeriods(handle),
    compiled(TIME_STEPS).then(async (sql) => `${await browserTable(handle, sql)}.rows`),
    Promise.all(hourly.tables.map(async (sql) => readHourlyTable(handle, await compiled(sql)))),
  ]);
  const local = (sql: string) => resolveCarrierRoles(resolveSnapshotParts(sql, hasPeriods), roles);
  const terms = await browserQuery<Term>(
    local(
      termsSql(
        source,
        request,
        hourly,
        tables.map(({ series }) => series),
      ),
    ),
  );
  const groups = new Map<string, Term[]>();
  for (const term of terms) {
    const key = JSON.stringify([term.x, term.s]);
    groups.set(key, [...(groups.get(key) ?? []), term]);
  }
  if (groups.size === 0) return gathered([]);
  const rows = await browserColumns(
    local(
      sumsSql(
        source,
        request,
        [...groups.values()],
        timeSteps,
        tables.map(({ steps }) => steps),
      ),
    ),
  );
  const times = rows.get("x") as ArrayLike<string> | undefined;
  const others = rows.get("s") as ArrayLike<string> | undefined;
  const orders = rows.get("o") as ArrayLike<number | null>;
  const summed = [...groups.values()].map((group, index) => ({
    x: group[0].x,
    s: group[0].s,
    isEmpty: group.every((term) => term.is_empty),
    values: rows.get(`v${index}`) as ArrayLike<number | null>,
  }));
  const steps = Array.from(orders, (_, row) => row);
  if (times && !others) {
    const kept = steps.filter((row) =>
      summed.some(({ isEmpty, values }) => isEmpty || values[row] !== null),
    );
    return {
      xLabels: kept.map((row) => times[row]),
      orders: kept.map((row) => orders[row]),
      columns: new Map(
        summed.map(({ s, values }) => [s ?? "", kept.map((row) => values[row])] as const),
      ),
    };
  }
  return gathered(
    summed.flatMap(({ x, s, isEmpty, values }) =>
      steps
        .filter((row) => isEmpty || values[row] !== null)
        .map((row) => ({
          x: times?.[row] ?? x,
          s: others?.[row] ?? s,
          value: values[row],
          o: orders[row],
        })),
    ),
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

export const recordResultSource: ResultSource = { loadPeriods, runQuery };
