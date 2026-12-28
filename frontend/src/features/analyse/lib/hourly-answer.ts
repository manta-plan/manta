// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { allQueries, snapshotHasPeriods, compileResultSql } from "./result-sql";
import {
  timedAggregates,
  TIME_STEP_LOOKUPS,
  effectiveAggregate,
  labelSql,
  perPeriodSql,
  resolutionOf,
  orderSql,
  isTime,
  conditionsOn,
  solvedConditions,
} from "./element-sql";
import { readHourlyTable } from "./hourly-tables";
import { carrierRoles, resolveCarrierRoles } from "./carrier-roles";
import { browserColumns, browserQuery } from "../../project/lib/record-server/client";
import type { RecordHandle } from "../../project/lib/record-server/handle";
import { browserTable } from "../../project/lib/record-server/browser-tables";
import {
  resolveSnapshotParts,
  TIME_STEPS,
  type HourlyTerms,
  type ResultQuery,
  type ValueKind,
} from "./result-queries";
import type { QueryRequest } from "./result-source";

// Answers an element's query from the browser's hourly tables (hourly-tables.ts): its series are
// looked up by their labels, then added up at each time step, and thinned for a chart.

/** The CTE `series` that the terms of a query read (see HourlyTerms), from the browser's tables `series`. */
export const seriesCte = (series: string[]) => `series AS (
    ${series.map((name) => `FROM ${name}`).join(" UNION ALL ")}
)`;

export interface ElementRow {
  x?: string | null;
  s?: string | null;
  value: number | null;
  o: number | null;
}

/**
 * How the browser's hourly series answer a query of `source`, or undefined where the session has to.
 * The series are added up over places, so they have no answer for a query that groups or filters by
 * one; nor do they have the highest or lowest of the places' prices or shares.
 */
export function hourlyTerms(source: ResultQuery, request: QueryRequest): HourlyTerms | undefined {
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
export interface Answer {
  xLabels: string[];
  orders: (number | null)[];
  columns: Map<string, ArrayLike<number | null>>;
}

/** The answer whose values are `rows`, each at its x and in its series. */
export function gathered(rows: Iterable<ElementRow>): Answer {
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
  const where = [
    ...solvedConditions(source, TIME_STEP_LOOKUPS),
    ...conditionsOn(request, isTime, TIME_STEP_LOOKUPS),
  ];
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
export async function readHourly(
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
