// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import {
  LATEST_PERIOD,
  isPlaceholderCondition,
  type Aggregate,
  type CustomQuery,
  type QueryCondition,
  type Resolution,
} from "./custom-query";
import { CARRIER_GROUPS, type InspectFilters } from "./inspect-filters";
import { sqlString } from "../../project/lib/record-server/client";
import {
  followsPlacesInside,
  SOLVED_PERIODS,
  withPlaceFilter,
  type BrowserTotal,
  type ResultQuery,
  type ValueKind,
} from "./result-queries";
import type { QueryRequest } from "./result-source";

// The SQL of an element's query: one aggregate of `value`, grouped by up to two columns, under the
// page filters. It runs in the session, or over a yearly table of the browser.

const AGGREGATES: Record<Aggregate, string> = { sum: "sum", avg: "avg", max: "max", min: "min" };

/** The SQL of an average of `value` by `weight`. A row without a value has no weight either, such as the capacity factor of a carrier before its first plant is built. */
const weightedAverage = (value: string, weight: string) =>
  `sum(${value} * ${weight}) / nullif(sum(${weight}) FILTER (WHERE ${value} IS NOT NULL), 0)`;

/** How a timed query's values combine over places and labels at one snapshot, then over snapshots. */
export function timedAggregates(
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
export function isTotal(kind: ValueKind, aggregate: Aggregate, groups: readonly string[]): boolean {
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
  /** The periods the result solved, as a subquery of one `period` column (see SOLVED_PERIODS). */
  solvedPeriods: string;
  /** Whether a row's location has a bus in one of `countries`, by the buses' own country property. */
  isInCountries: (countries: string[]) => string;
}

const SESSION_LOOKUPS: RecordLookups = {
  solvedPeriods: `(${SOLVED_PERIODS})`,
  isInCountries: (countries) =>
    `bus IN (SELECT bl.location FROM manta.bus_location bl JOIN properties.bus b ON b.bus = bl.bus WHERE b.country IN (${sqlStrings(countries)}))`,
};

/** The lookups in the columns that each of BROWSER_TABLES has for them. */
const tableLookups = (table: string): RecordLookups => ({
  solvedPeriods: `(SELECT unnest(solved_periods) AS period FROM (SELECT solved_periods FROM ${table} LIMIT 1))`,
  isInCountries: (countries) =>
    `bus IN (SELECT bus FROM ${table} WHERE list_has_any(countries, [${sqlStrings(countries)}]))`,
});

/** The lookups in TIME_STEPS, which has the periods without a result too. A query about places does not read it. */
export const TIME_STEP_LOOKUPS: RecordLookups = {
  solvedPeriods: "(SELECT DISTINCT period FROM time_step WHERE solved)",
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

export const column = (name: string) => `"${name.replaceAll('"', '""')}"`;

/** A value a condition picks, as SQL: the latest period is the last that the result solved. */
const literalSql = (value: string, lookups: RecordLookups) =>
  value === LATEST_PERIOD ? `(SELECT max(period) FROM ${lookups.solvedPeriods})` : sqlString(value);

/** What keeps the rows of a query with periods to those the result solved; none for a query without. */
export const solvedConditions = (source: ResultQuery, lookups: RecordLookups): string[] =>
  source.columns.includes("period") ? [`period IN ${lookups.solvedPeriods}`] : [];

export function conditions(
  request: QueryRequest,
  lookups: RecordLookups = SESSION_LOOKUPS,
): string[] {
  const { query, filters } = request;
  return query.where.flatMap((condition): string[] => {
    // A condition with nothing picked yet keeps everything.
    if (!isPlaceholderCondition(condition))
      return condition.values.length === 0
        ? []
        : [
            `CAST(${column(condition.column)} AS VARCHAR) IN (${condition.values.map((value) => literalSql(value, lookups)).join(", ")})`,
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

/** The periods the rows keep: the one of the period filter, those every period condition picks, else null (all of them). */
function periodsKept(query: QueryRequest["query"], request: QueryRequest): string[] | null {
  if (
    request.filters.period !== null &&
    query.where.some(
      (condition) => isPlaceholderCondition(condition) && condition.placeholder === "period",
    )
  )
    return [request.filters.period];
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
  return [...kept];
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
export function labelSql(name: string, withPeriod: boolean, resolution?: Resolution): string {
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
export function browserTotalSql(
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

/** What turns a sum over several periods into an average period's (a year's): how many of the periods it keeps the result solved. */
export function perPeriodSql(
  source: ResultQuery,
  request: QueryRequest,
  lookups: RecordLookups,
): string {
  const { query } = request;
  const groups = query.groupBy;
  const periods = periodsKept(query, request);
  const isDivided =
    effectiveAggregate(source.kind, query.aggregate) === "sum" &&
    source.columns.includes("period") &&
    !groups.includes("period") &&
    // A snapshot belongs to one period, so its group is already a period's.
    !groups.includes("snapshot") &&
    (periods === null || periods.length > 1);
  if (!isDivided) return "";
  const kept = periods
    ? ` WHERE period IN (${periods.map((value) => literalSql(value, lookups)).join(", ")})`
    : "";
  return ` / (SELECT count(*) FROM ${lookups.solvedPeriods}${kept})`;
}

/** The resolution of the time labels, which only a query over snapshots has. */
export const resolutionOf = ({ groupBy, resolution }: CustomQuery) =>
  groupBy[0] === "snapshot" ? resolution : undefined;

/** What a group of snapshots sorts by; NULL for other groups, which sort by name. */
export function orderSql({ groupBy, resolution }: CustomQuery): string {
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
  const where = [...solvedConditions(source, lookups), ...conditions(outside, lookups)];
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

/** Whether a column of a query says when, not what. */
export const isTime = (name: string) => ["period", "snapshot", "day", "hour"].includes(name);

/** The conditions of the query on the columns that `isOne` picks, under the page filters. */
export function conditionsOn(
  request: QueryRequest,
  isOne: (column: string) => boolean,
  lookups?: RecordLookups,
): string[] {
  const where = request.query.where.filter((condition) => isOne(condition.column));
  return conditions({ ...request, query: { ...request.query, where } }, lookups);
}
