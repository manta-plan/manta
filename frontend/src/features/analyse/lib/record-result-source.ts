// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import {
  AGGREGATE_LABELS,
  followsPlaceholder,
  isPlaceholderCondition,
  PLACEHOLDER_COLUMNS,
  type Aggregate,
  type CustomQuery,
  type QueryCondition,
  type QueryResult,
} from "./custom-query";
import { dimensionDescription, dimensionPlural } from "./dimension-labels";
import {
  CARRIER_GROUPS,
  snapshotDimension,
  type FieldFilter,
  type InspectFilters,
} from "./inspect-filters";
import { sqlName, sqlString } from "../../project/lib/record-server/client";
import type { RecordHandle } from "../../project/lib/record-server/handle";
import type { SnapshotSelection } from "../../level/level-sql";
import { fieldValues, loadSnapshots, type SnapshotSpans } from "../../level/snapshots";
import {
  BUILT_IN_QUERIES,
  PERIOD_WEIGHTS,
  PERIOD_WEIGHTING_LABELS,
  SNAPSHOT_FIELDS,
  compileQuerySql,
  normalisedUnit,
  queryColumns,
  type OutputColumn,
  type ResultQuery,
  type ValueKind,
} from "./result-queries";
import type { QueryRequest, ResultSource, ResultTableInfo } from "./result-source";

// Answers the Analyse page from the record: an element's query (one aggregate
// of `value`, grouped by up to two columns, under the page filters) is
// compiled to SQL over one of the queries (resultQueries.ts) and runs on the
// server, next to the data. Only the grouped rows travel.

/** Every table elements can read: the computed ones. */
export function allQueries(): ResultQuery[] {
  return BUILT_IN_QUERIES;
}

/** A query as the element builder sees it, on a record with these snapshot fields. */
export function queryTableInfo(query: ResultQuery, fields: string[]): ResultTableInfo {
  const { name, label, description, unit, valueLabel, kind, periodWeighting } = query;
  return {
    name,
    label,
    description,
    unit,
    valueLabel,
    columns: queryColumns(query, fields),
    fields: query.columns.includes(SNAPSHOT_FIELDS) ? fields : [],
    kind,
    periodWeighting,
    builtIn: "builtIn" in query && query.builtIn === true,
    defaultAggregate: kind === "price" || kind === "power" ? "avg" : "sum",
  };
}

// ------------------------------------------------------------ Running SQL

const snapshotReads = new Map<string, SnapshotSpans>();

/** The result's snapshot fields and their combinations (see loadSnapshots); read once per result. */
async function resultSnapshots(handle: RecordHandle): Promise<SnapshotSpans> {
  const key = `${handle.project}\n${handle.revision}`;
  const known = snapshotReads.get(key);
  if (known) return known;
  await handle.register();
  const snapshots = await loadSnapshots(handle);
  snapshotReads.set(key, snapshots);
  return snapshots;
}

/** Rows of `sql` (plain record names; computed tables by name) for one result. */
export async function runResultSql<T>(handle: RecordHandle, sql: string): Promise<T[]> {
  await handle.register();
  const { fields } = await resultSnapshots(handle);
  return handle.serverQuery<T>(compileQuerySql(sql, handle.prefix, fields));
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

/** A column's labels in one query, for the builder's value pickers (at most 500). */
export async function loadColumnValues(
  handle: RecordHandle,
  queryName: string,
  column: string,
): Promise<string[]> {
  const name = sqlName(column);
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

// ------------------------------------------------------------ Element queries

const AGGREGATES: Record<Aggregate, string> = { sum: "sum", avg: "avg", max: "max", min: "min" };

/** How a timed query's values combine over places and labels at one snapshot, then over snapshots. */
function timedAggregates(kind: ValueKind, aggregate: Aggregate): { space: string; time: string } {
  const space = kind === "price" ? AGGREGATES[aggregate] : "sum";
  if (aggregate === "avg")
    return { space, time: kind === "energy" ? "avg(v)" : "sum(v * w) / nullif(sum(w), 0)" };
  if (aggregate === "sum") return { space, time: kind === "energy" ? "sum(v)" : "sum(v * w)" };
  return { space, time: `${AGGREGATES[aggregate]}(v)` };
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

/** The locations of the buses in these countries, from the buses' own country property. */
function countryCondition(countries: string[]): string {
  return `bus IN (SELECT bl.location FROM manta.bus_location bl JOIN properties.bus b ON b.bus = bl.bus WHERE b.country IN (${countries.map(sqlString).join(", ")}))`;
}

/** What the bus and country filters keep: both hold when both are set. */
export function busConditions(filters: Pick<InspectFilters, "buses" | "countries">): string[] {
  return [
    ...(filters.buses.length > 0 ? [`bus IN (${filters.buses.map(sqlString).join(", ")})`] : []),
    ...(filters.countries.length > 0 ? [countryCondition(filters.countries)] : []),
  ];
}

/** The columns of the computed tables that are not snapshot fields, on any record. */
const FIXED_COLUMNS = new Set(BUILT_IN_QUERIES.flatMap((query) => queryColumns(query, [])));

/** The column every computed table had before snapshot fields: elements saved then group by and follow it on any record. */
const LEGACY_PERIOD = "period";

/** A placeholder condition on its placeholder's own column (`snapshot IN {{snapshot}}`, `bus IN {{buses}}`): it names no column of the table. */
function isGenericPlaceholder(condition: QueryCondition): boolean {
  return (
    isPlaceholderCondition(condition) &&
    condition.column === PLACEHOLDER_COLUMNS[condition.placeholder]
  );
}

function missingColumn(name: string, table: ResultTableInfo): string {
  return FIXED_COLUMNS.has(name)
    ? `"${name}" is not a column of ${table.name}. Columns: ${table.columns.join(", ")}.`
    : `"${name}" is not a snapshot field of this record. Snapshot fields: ${table.fields.join(", ") || "none"}.`;
}

/**
 * The query on this table: without the legacy period column when the record
 * has no period field; an error for any other column the table lacks, such as
 * a snapshot field of another record or a misspelt one.
 */
export function fitQuery(query: CustomQuery, table: ResultTableInfo): CustomQuery {
  const named = query.where.filter((condition) => !isGenericPlaceholder(condition));
  const columns = [...query.groupBy, ...named.map((condition) => condition.column)];
  const unknown = columns.find((name) => !table.columns.includes(name) && name !== LEGACY_PERIOD);
  if (unknown !== undefined) throw new Error(missingColumn(unknown, table));
  const kept = (name: string) => name !== LEGACY_PERIOD || table.columns.includes(name);
  return {
    ...query,
    groupBy: query.groupBy.filter(kept),
    where: query.where.filter((condition) => kept(condition.column)),
  };
}

function conditions({ query, filters }: QueryRequest): string[] {
  return query.where.flatMap((condition): string[] => {
    // A condition with nothing picked yet keeps everything.
    if (!isPlaceholderCondition(condition))
      return condition.values.length === 0
        ? []
        : [
            `CAST(${sqlName(condition.column)} AS VARCHAR) IN (${condition.values.map(sqlString).join(", ")})`,
          ];
    if (condition.placeholder === "buses") return busConditions(filters);
    if (condition.placeholder === "carriers")
      return filters.carriers.length > 0 ? [carrierCondition(filters.carriers)] : [];
    return [];
  });
}

/** How an element takes one snapshot field, and the values it keeps (in span order): each group its own, one value, or their sum or average. */
export type FieldUse = { field: string; values: string[] } & ({ mode: "group" } | FieldFilter);

/** How an element takes each snapshot field of its table, and the field combinations that remain under its picks and conditions. */
export interface FieldUses {
  uses: FieldUse[];
  combinations: SnapshotSelection[];
}

/**
 * How an element takes each snapshot field of its table: a field it groups by
 * shows every value, whatever its filter; one it follows the filter of takes
 * the filter's pick; any other, and one without a filter, takes its first
 * value that exists alongside the other fields' picks.
 */
export function fieldUses(
  query: CustomQuery,
  picked: InspectFilters["snapshot"],
  table: ResultTableInfo,
  snapshots: SnapshotSpans,
): FieldUses {
  const keeps = (field: string, value: string) =>
    query.where.every(
      (condition) =>
        isPlaceholderCondition(condition) ||
        condition.column !== field ||
        condition.values.length === 0 ||
        condition.values.includes(value),
    );
  const picks = table.fields.map((field): { mode: "group" } | FieldFilter | undefined => {
    if (query.groupBy.includes(field)) return { mode: "group" };
    return followsPlaceholder(query, { column: field, placeholder: "snapshot" })
      ? picked[field]
      : undefined;
  });
  let combinations = snapshots.spans
    .map((span) => span.snapshot)
    .filter((snapshot) => table.fields.every((field) => keeps(field, snapshot[field])));
  const narrow = (field: string, value: string) => {
    combinations = combinations.filter((snapshot) => snapshot[field] === value);
  };
  table.fields.forEach((field, index) => {
    const pick = picks[index];
    if (pick?.mode === "value") narrow(field, pick.value);
  });
  const filters = table.fields.map((field, index) => {
    const pick = picks[index];
    if (pick) return pick;
    const value = combinations[0]?.[field] ?? fieldValues(snapshots, field)[0];
    narrow(field, value);
    return { mode: "value" as const, value };
  });
  const uses = table.fields.map((field, index): FieldUse => ({
    field,
    values: [...new Set(combinations.map((snapshot) => snapshot[field]))],
    ...filters[index],
  }));
  return { uses, combinations };
}

/** Each period's weight in `table`, joined as `_pw` on the period in `period`: 1 for every period when the record has none, an error for a period it lacks. */
function periodWeight(period: string, table: string): { join: string; weight: string } {
  return {
    join: `LEFT JOIN (SELECT CAST(period AS VARCHAR) AS period, value FROM ${table}) _pw ON _pw.period = ${period}`,
    weight: `coalesce(_pw.value, CASE WHEN (SELECT count(*) FROM ${table}) = 0 THEN 1 ELSE error('${table} has no weight for period ' || ${period}) END)`,
  };
}

/** The weight of each row of `alias` over `fields`: its period's weight when `period` is one of them and the query weights periods, else 1. */
function rowWeight(
  alias: string,
  fields: FieldUse[],
  source: ResultQuery,
): { join: string; weight: string } {
  return source.periodWeighting !== "none" && fields.some((use) => use.field === "period")
    ? periodWeight(`${alias}.${sqlName("period")}`, PERIOD_WEIGHTS[source.periodWeighting])
    : { join: "", weight: "1" };
}

/**
 * What an average over `fields` divides by, per values of the fields `by`:
 * the summed weights of the field combinations that remain, so a value
 * without rows counts as zero; a price's, those of the rows it has.
 */
function averageDivisor(
  fields: FieldUse[],
  by: string[],
  combinations: SnapshotSelection[],
  source: ResultQuery,
): { join: string; value: string } {
  if (source.kind === "price")
    return { join: "", value: `sum(${rowWeight("_r", fields, source).weight})` };
  const columns = [...by, ...fields.map((use) => use.field)];
  const names = columns.map(sqlName);
  const rows = new Set(
    combinations.map(
      (snapshot) => `(${columns.map((field) => sqlString(snapshot[field])).join(", ")})`,
    ),
  );
  const kept =
    rows.size > 0
      ? `(VALUES ${[...rows].join(", ")}) _k(${names.join(", ")})`
      : `(SELECT ${names.map((name) => `NULL AS ${name}`).join(", ")} WHERE false) _k`;
  const { join, weight } = rowWeight("_k", fields, source);
  const keys = by.map((field) => `_k.${sqlName(field)}`);
  const divisors = `SELECT ${[...keys, `sum(${weight}) AS d`].join(", ")} FROM ${kept}${join ? ` ${join}` : ""}${keys.length > 0 ? " GROUP BY ALL" : ""}`;
  const on = by.map((field) => `_d.${sqlName(field)} = _r.${sqlName(field)}`).join(" AND ");
  return {
    join: by.length > 0 ? `JOIN (${divisors}) _d ON ${on}` : `CROSS JOIN (${divisors}) _d`,
    value: "any_value(_d.d)",
  };
}

/** `rows` summed over the values of `fields`, per `keys`, each row weighted (see rowWeight), and divided by `divisor` for an average. */
function totalSql(
  rows: string,
  keys: string[],
  fields: FieldUse[],
  source: ResultQuery,
  divisor: { join: string; value: string } | null,
): string {
  const { join, weight } = rowWeight("_r", fields, source);
  const sum = `sum(_r.value * ${weight})`;
  const value = divisor ? `${sum} / nullif(${divisor.value}, 0)` : sum;
  const joins = [join, divisor?.join ?? ""].filter((part) => part !== "");
  const selects = [...keys.map((key) => `_r.${key}`), `${value} AS value`];
  return `SELECT ${selects.join(", ")} FROM (${rows}) _r${joins.map((part) => ` ${part}`).join("")}${keys.length > 0 ? " GROUP BY ALL" : ""}`;
}

/**
 * The snapshot field values an element's values are, over the fields it doesn't
 * group by, for its subtitle: "2030", "sum of 2030–2050, weighted by years",
 * "average of wy2010–wy2020" (by snapshot, just the values); null when it
 * groups by every field.
 */
export function snapshotContext(
  query: CustomQuery,
  table: ResultTableInfo,
  picked: InspectFilters["snapshot"],
  snapshots: SnapshotSpans,
): string | null {
  const aggregate = effectiveAggregate(table.kind, query.aggregate);
  const parts = fieldUses(query, picked, table, snapshots).uses.flatMap((use): string[] => {
    if (use.mode === "group") return [];
    if (use.mode === "value") return [use.value];
    const all = fieldValues(snapshots, use.field);
    const span =
      use.values.length > 1 && use.values.length === all.length
        ? `${use.values[0]}–${use.values[use.values.length - 1]}`
        : use.values.join(", ");
    if (query.groupBy.includes("snapshot")) return [span];
    if (aggregate === "max" || aggregate === "min")
      return [`${AGGREGATE_LABELS[aggregate].toLowerCase()} over ${span}`];
    const weighting =
      use.field === "period" ? `, ${PERIOD_WEIGHTING_LABELS[table.periodWeighting]}` : "";
    return [`${use.mode} of ${span}${weighting}`];
  });
  return parts.length > 0 ? parts.join(" · ") : null;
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

/** Why a query in a unit per something can't take the sum of a field's values. */
function unsummable(source: ResultQuery, field: string): string {
  const dimension = snapshotDimension(field);
  return `${source.label} is in ${source.unit}, which doesn't add up over ${dimensionPlural(dimension)}: pick one ${dimensionDescription(dimension)} or "Average of all ${dimensionPlural(dimension)}".`;
}

/** A grouped column as a label: a snapshot as its time (after its field values, unless every field has one value). */
function labelSql(name: string, withFields: boolean): string {
  if (name !== "snapshot") return `coalesce(CAST(${sqlName(name)} AS VARCHAR), '(none)')`;
  const time = "strftime(@timestep(snapshot), '%-d %b %H:%M')";
  return withFields ? `@fields_label(snapshot) || ${time}` : time;
}

/**
 * The element's query as SQL over its source query (which reads plain record
 * names), as `table` on the result: its aggregate per group and snapshot
 * field combination, then summed or averaged over the combinations of the
 * fields whose filters ask for that (see fieldUses).
 */
function elementSql(
  source: ResultQuery,
  table: ResultTableInfo,
  snapshots: SnapshotSpans,
  request: QueryRequest,
): string {
  const { query } = request;
  // A sum over time of a rate or a price isn't a quantity: they average instead (see effectiveAggregate).
  const aggregate = effectiveAggregate(source.kind, query.aggregate);
  const { uses, combinations } = fieldUses(query, request.filters.snapshot, table, snapshots);
  const where = [
    ...conditions(request),
    ...uses.flatMap((use) =>
      use.mode === "value" ? [`${sqlName(use.field)} = ${sqlString(use.value)}`] : [],
    ),
  ];
  const from = `${source.name}${where.length > 0 ? ` WHERE ${where.join(" AND ")}` : ""}`;
  const groups = query.groupBy;
  const byTime = groups.includes("snapshot");
  // A snapshot is in one combination: grouped by snapshot, there is nothing to add up over.
  const totals = byTime ? [] : uses.filter((use) => use.mode === "sum" || use.mode === "average");
  const labels = groups.filter((name) => name !== "snapshot").map(sqlName);
  const keys = [...labels, ...totals.map((use) => sqlName(use.field))];
  const timed = source.kind !== "static" && table.columns.includes("snapshot");
  let rows: string;
  if (timed) {
    // Per snapshot first (summing or averaging over places), then over snapshots.
    const { space, time } = timedAggregates(source.kind, aggregate);
    const hours = source.weighted ? "any_value(w)" : "1";
    const inner = `SELECT ${[...keys, "snapshot", `${space}(value) AS v`, `${hours} AS w`].join(", ")} FROM ${from} GROUP BY ALL`;
    const outer = [...keys, ...(byTime ? ["snapshot"] : [])];
    rows = `SELECT ${[...outer, `${time} AS value`].join(", ")} FROM (${inner})${outer.length > 0 ? " GROUP BY ALL" : ""}`;
  } else
    rows = `SELECT ${[...keys, `${AGGREGATES[aggregate]}(value) AS value`].join(", ")} FROM ${from}${keys.length > 0 ? " GROUP BY ALL" : ""}`;
  if (totals.length > 0 && (aggregate === "max" || aggregate === "min"))
    rows = `SELECT ${[...labels, `${AGGREGATES[aggregate]}(value) AS value`].join(", ")} FROM (${rows})${labels.length > 0 ? " GROUP BY ALL" : ""}`;
  else {
    const averaged = totals.filter((use) => use.mode === "average");
    const summed = totals.filter((use) => use.mode === "sum");
    const sumKeys = summed.map((use) => sqlName(use.field));
    const by = [...uses.filter((use) => use.mode === "group"), ...summed].map((use) => use.field);
    if (averaged.length > 0) {
      const divisor = averageDivisor(averaged, by, combinations, source);
      rows = totalSql(rows, [...labels, ...sumKeys], averaged, source, divisor);
    }
    if (summed.length > 0) {
      if (normalisedUnit(source.unit)) throw new Error(unsummable(source, summed[0].field));
      rows = totalSql(rows, labels, summed, source, null);
    }
  }
  const withFields = !uses.every((use) => use.mode === "value");
  const selects = groups.map(
    (name, index) => `${labelSql(name, withFields)} AS ${["x", "s"][index]}`,
  );
  const order = groups[0] === "snapshot" ? "dense_rank() OVER (ORDER BY snapshot)" : "NULL";
  return `SELECT ${[...selects, "value", `${order} AS o`].join(", ")} FROM (${rows})`;
}

/** What an element's query runs on one result: its source query, the table as this result has it, the snapshot fields, and the request fitted to them. */
async function prepareQuery(handle: RecordHandle, request: QueryRequest) {
  const source = allQueries().find((query) => query.name === request.query.table);
  if (!source)
    throw new Error(`There's no query named "${request.query.table}". Pick another in the editor.`);
  await handle.register();
  const snapshots = await resultSnapshots(handle);
  const table = queryTableInfo(source, snapshots.fields);
  const fitted: QueryRequest = { ...request, query: fitQuery(request.query, table) };
  return {
    source,
    table,
    fields: snapshots.fields,
    request: fitted,
    sql: elementSql(source, table, snapshots, fitted),
  };
}

/** The SQL an element's query runs for one result, in full, for anyone who wants to reproduce its table. */
export async function reproducingSql(handle: RecordHandle, request: QueryRequest): Promise<string> {
  const { fields, sql } = await prepareQuery(handle, request);
  return compileQuerySql(sql, handle.prefix, fields);
}

function roundValue(value: number) {
  return Math.abs(value) >= 100 ? Math.round(value * 10) / 10 : Number(value.toPrecision(3));
}

async function runQuery(handle: RecordHandle, request: QueryRequest): Promise<QueryResult> {
  const prepared = await prepareQuery(handle, request);
  const { source, table, sql } = prepared;
  const rows = await runResultSql<{
    x?: string;
    s?: string;
    value: number | null;
    o: number | null;
  }>(handle, sql);
  const { query } = prepared.request;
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
    table,
    xColumn,
    seriesColumn,
    xLabels: xColumn ? xLabels : [""],
    series,
  };
}

export const recordResultSource: ResultSource = { loadSnapshots: resultSnapshots, runQuery };
