// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import type { FilterDimension } from "./inspect-filters";
import type { ResultTableInfo } from "./result-source";

// A custom element's query: one aggregate of `value` from one result table,
// grouped by up to two columns (the X axis, then the series). The builder
// edits it field by field; the SQL editor reads and writes it as SQL.
//
// The SQL editor only accepts the subset the builder can express, parsed
// here. The query is answered by the result source (see resultSource.ts),
// which compiles it to SQL over the record's results.

export type Aggregate = "sum" | "avg" | "max" | "min";
export type Placeholder =
  | "period"
  | "buses"
  | "carriers"
  | "bus_carriers"
  | "time_range"
  | "week"
  | "month"
  | "countries";

export type QueryCondition =
  | { column: string; placeholder: Placeholder }
  | { column: string; values: string[] };

export type QueryOrder = { by: "value" | "label"; direction: "asc" | "desc" };

/** What a snapshot axis groups by: a day or a week of snapshots; absent, each snapshot. */
export type Resolution = "day" | "week";

export const RESOLUTION_LABELS: Record<Resolution | "snapshot", string> = {
  snapshot: "Hourly",
  day: "Daily",
  week: "Weekly",
};

export interface CustomQuery {
  table: string;
  aggregate: Aggregate;
  /** [X axis, series], either may be absent. */
  groupBy: string[];
  where: QueryCondition[];
  orderBy: QueryOrder | null;
  /** Keeps the first N X-axis labels after ordering. */
  limit: number | null;
  /** Groups a snapshot X axis by day or week; the SQL form has no clause for it, so it is set beside the query. */
  resolution?: Resolution;
}

export const AGGREGATE_LABELS: Record<Aggregate, string> = {
  sum: "Sum",
  avg: "Average",
  max: "Maximum",
  min: "Minimum",
};

/**
 * The value of a period condition that names the last investment period a result solved, whichever
 * year that is: a record without periods has the one empty period, which it then names too.
 */
export const LATEST_PERIOD = "latest period";

/** The period a period condition's value names, `periods` being those the result solved, in order. */
export function resolvePeriod(value: string, periods: string[]): string {
  return value === LATEST_PERIOD ? (periods[periods.length - 1] ?? "") : value;
}

/** Each placeholder fills in one page filter, and belongs to one column. */
export const PLACEHOLDER_COLUMNS: Record<Placeholder, string> = {
  period: "period",
  buses: "bus",
  carriers: "carrier",
  bus_carriers: "bus_carrier",
  time_range: "snapshot",
  week: "snapshot",
  month: "snapshot",
  countries: "country",
};
export const PLACEHOLDER_DIMENSIONS: Record<Placeholder, FilterDimension> = {
  period: "period",
  buses: "bus",
  carriers: "carrier",
  bus_carriers: "bus_carrier",
  time_range: "time",
  week: "week",
  month: "month",
  countries: "country",
};
export const PLACEHOLDERS = Object.keys(PLACEHOLDER_COLUMNS) as Placeholder[];

export function isPlaceholderCondition(
  condition: QueryCondition,
): condition is { column: string; placeholder: Placeholder } {
  return "placeholder" in condition;
}

/** The placeholders that apply to a table, one per page filter it has a column for or follows inside its SQL. */
export function tablePlaceholders(table: ResultTableInfo): Placeholder[] {
  return PLACEHOLDERS.filter(
    (placeholder) =>
      table.columns.includes(PLACEHOLDER_COLUMNS[placeholder]) ||
      (placeholder === "buses" && table.followsPlacesInside === true),
  );
}

/** What an imported SQL query holds until its SQL is read. Saved elements are recognised by it, so it stays as it is. */
export const DEFAULT_QUERY: CustomQuery = {
  table: "supply",
  aggregate: "sum",
  groupBy: ["carrier"],
  where: PLACEHOLDERS.map((placeholder) => ({
    column: PLACEHOLDER_COLUMNS[placeholder],
    placeholder,
  })),
  orderBy: null,
  limit: null,
};

/** A query of one table that follows every page filter it can take. */
export function defaultQuery(table: ResultTableInfo): CustomQuery {
  const xColumn =
    table.columns.find(
      (column) => column !== "snapshot" && column !== "bus" && column !== "period",
    ) ?? table.columns[0];
  return {
    table: table.name,
    aggregate: table.defaultAggregate,
    groupBy: [xColumn],
    where: [
      ...tablePlaceholders(table).map((placeholder) => ({
        column: PLACEHOLDER_COLUMNS[placeholder],
        placeholder,
      })),
      // Prices of different bus carriers (AC, H2) don't average together: start on AC.
      ...(table.kind === "price" && table.columns.includes("carrier")
        ? [{ column: "carrier", values: ["AC"] }]
        : []),
    ],
    orderBy: null,
    limit: null,
  };
}

/** The dimensions a query follows: a query that follows the buses follows their country too. */
export function queryFilteredBy(query: CustomQuery): FilterDimension[] {
  return query.where
    .filter(isPlaceholderCondition)
    .flatMap((condition): FilterDimension[] =>
      condition.placeholder === "buses"
        ? ["bus", "country"]
        : [PLACEHOLDER_DIMENSIONS[condition.placeholder]],
    );
}

// ---------------------------------------------------------------- SQL text

const sqlString = (value: string) => `'${value.replaceAll("'", "''")}'`;

export function querySql(query: CustomQuery): string {
  const aggregate = `${query.aggregate.toUpperCase()}(value) AS value`;
  const lines = [`SELECT ${[...query.groupBy, aggregate].join(", ")}`, `FROM ${query.table}`];
  // A condition with nothing picked yet keeps everything, so it isn't written.
  query.where
    .filter((condition) => isPlaceholderCondition(condition) || condition.values.length > 0)
    .forEach((condition, index) => {
      const clause = isPlaceholderCondition(condition)
        ? `${condition.column} IN {{${condition.placeholder}}}`
        : condition.values.length === 1
          ? `${condition.column} = ${sqlString(condition.values[0])}`
          : `${condition.column} IN (${condition.values.map(sqlString).join(", ")})`;
      lines.push(`${index === 0 ? "WHERE" : "  AND"} ${clause}`);
    });
  if (query.groupBy.length > 0) lines.push(`GROUP BY ${query.groupBy.join(", ")}`);
  if (query.orderBy)
    lines.push(
      `ORDER BY ${query.orderBy.by === "value" ? "value" : (query.groupBy[0] ?? "value")} ${query.orderBy.direction.toUpperCase()}`,
    );
  if (query.limit !== null) lines.push(`LIMIT ${query.limit}`);
  return lines.join("\n");
}

export type ParseResult = { ok: true; query: CustomQuery } | { ok: false; error: string };

const AGGREGATE_NAMES: Record<string, Aggregate> = {
  sum: "sum",
  avg: "avg",
  mean: "avg",
  max: "max",
  min: "min",
};

function splitTopLevel(text: string, separator: RegExp) {
  const parts: string[] = [];
  let depth = 0;
  let quoted = false;
  let current = "";
  for (let index = 0; index < text.length; index++) {
    const character = text[index];
    if (character === "'") quoted = !quoted;
    if (!quoted && character === "(") depth++;
    if (!quoted && character === ")") depth--;
    if (!quoted && depth === 0) {
      const match = text.slice(index).match(separator);
      if (match?.index === 0) {
        parts.push(current);
        current = "";
        index += match[0].length - 1;
        continue;
      }
    }
    current += character;
  }
  parts.push(current);
  return parts.map((part) => part.trim()).filter(Boolean);
}

function parseStrings(list: string): string[] | null {
  const values = splitTopLevel(list, /^,/).map((item) =>
    item.match(/^'((?:[^']|'')*)'$/)?.[1]?.replaceAll("''", "'"),
  );
  return values.every((value) => value !== undefined) ? (values as string[]) : null;
}

/** Drops comments and collapses whitespace, leaving quoted values as they are. */
function normalizeSql(sql: string): string {
  let out = "";
  let inQuote = false;
  for (let i = 0; i < sql.length; i++) {
    const character = sql[i];
    if (inQuote) {
      out += character;
      // A doubled quote is an escaped one and leaves the string open.
      if (character === "'") {
        if (sql[i + 1] === "'") out += sql[++i];
        else inQuote = false;
      }
    } else if (character === "'") {
      inQuote = true;
      out += character;
    } else if (character === "-" && sql[i + 1] === "-") {
      while (i < sql.length && sql[i] !== "\n") i++;
      if (!out.endsWith(" ")) out += " ";
    } else if (/\s/.test(character)) {
      if (!out.endsWith(" ")) out += " ";
    } else {
      out += character;
    }
  }
  return out.trim();
}

/** Reads the SQL the builder writes back into a query, or says what it can't read. */
export function parseQuerySql(sql: string, tables: ResultTableInfo[]): ParseResult {
  const text = normalizeSql(sql).replace(/;$/, "").trim();
  const match = text.match(
    /^SELECT (.+?) FROM ([\w.]+)(?: WHERE (.+?))?(?: GROUP BY (.+?))?(?: ORDER BY (.+?))?(?: LIMIT (\d+))?$/i,
  );
  if (!match)
    return {
      ok: false,
      error: "Expected SELECT … FROM <table> [WHERE …] [GROUP BY …] [ORDER BY …] [LIMIT n].",
    };
  const [, selectList, tableName, whereText, groupText, orderText, limitText] = match;

  const name = tableName.replace(/^results\./i, "").toLowerCase();
  const table = tables.find((item) => item.name === name);
  if (!table)
    return {
      ok: false,
      error: `Unknown table "${tableName}". Tables: ${tables.map((item) => item.name).join(", ")}.`,
    };
  const checkColumn = (column: string) =>
    table.columns.includes(column)
      ? null
      : `"${column}" is not a column of ${table.name}. Columns: ${table.columns.join(", ")}, value.`;

  let aggregate: Aggregate | null = null;
  let valueAlias = "value";
  const selected: string[] = [];
  for (const item of splitTopLevel(selectList, /^,/)) {
    const aggregateMatch = item.match(/^(\w+)\s*\(\s*value\s*\)(?:\s+AS\s+(\w+))?$/i);
    if (aggregateMatch) {
      const name = AGGREGATE_NAMES[aggregateMatch[1].toLowerCase()];
      if (!name)
        return {
          ok: false,
          error: `Unsupported aggregate ${aggregateMatch[1].toUpperCase()}. Use SUM, AVG, MAX or MIN.`,
        };
      if (aggregate) return { ok: false, error: "Select one aggregate of value." };
      aggregate = name;
      valueAlias = aggregateMatch[2] ?? "value";
      continue;
    }
    if (!/^\w+$/.test(item))
      return {
        ok: false,
        error: `Can't read "${item}". Select columns and one aggregate such as SUM(value).`,
      };
    const error = checkColumn(item.toLowerCase());
    if (error) return { ok: false, error };
    selected.push(item.toLowerCase());
  }
  if (!aggregate) return { ok: false, error: "Select an aggregate of value, such as SUM(value)." };
  if (selected.length > 2)
    return { ok: false, error: "Group by at most two columns: the X axis and the series." };

  const grouped = groupText
    ? splitTopLevel(groupText, /^,/).map((column) => column.toLowerCase())
    : [];
  if (grouped.length !== selected.length || grouped.some((column) => !selected.includes(column))) {
    return {
      ok: false,
      error: `GROUP BY must list the selected columns${selected.length ? `: ${selected.join(", ")}` : ""}.`,
    };
  }

  const where: QueryCondition[] = [];
  for (const clause of whereText ? splitTopLevel(whereText, /^ AND /i) : []) {
    const placeholderMatch = clause.match(/^(\w+) IN \{\{\s*(\w+)\s*\}\}$/i);
    const listMatch = clause.match(/^(\w+) IN \((.+)\)$/i);
    const equalsMatch = clause.match(/^(\w+) = ('(?:[^']|'')*')$/);
    const column = (placeholderMatch ?? listMatch ?? equalsMatch)?.[1]?.toLowerCase();
    if (!column)
      return {
        ok: false,
        error: `Can't read the condition "${clause}". Use column IN {{placeholder}}, column IN ('a', 'b') or column = 'a'.`,
      };
    const isFollowed = tablePlaceholders(table).some(
      (placeholder) =>
        placeholder === placeholderMatch?.[2].toLowerCase() &&
        PLACEHOLDER_COLUMNS[placeholder] === column,
    );
    const error = isFollowed ? null : checkColumn(column);
    if (error) return { ok: false, error };
    if (placeholderMatch) {
      const placeholder = placeholderMatch[2].toLowerCase() as Placeholder;
      if (!PLACEHOLDERS.includes(placeholder))
        return {
          ok: false,
          error: `Unknown placeholder {{${placeholderMatch[2]}}}. Use ${PLACEHOLDERS.map((name) => `{{${name}}}`).join(", ")}.`,
        };
      if (PLACEHOLDER_COLUMNS[placeholder] !== column)
        return {
          ok: false,
          error: `{{${placeholder}}} filters the ${PLACEHOLDER_COLUMNS[placeholder]} column, not ${column}.`,
        };
      where.push({ column, placeholder });
      continue;
    }
    if (column === "snapshot")
      return {
        ok: false,
        error:
          "Snapshots can't be filtered by value; use snapshot IN {{time_range}}, which follows the page's time filter, or period IN {{period}}.",
      };
    const values = parseStrings(listMatch ? listMatch[2] : equalsMatch![2]);
    if (!values || values.length === 0)
      return { ok: false, error: `List quoted values in "${clause}".` };
    where.push({ column, values });
  }

  let orderBy: QueryOrder | null = null;
  if (orderText) {
    const orderMatch = orderText.match(/^(\w+)(?: (ASC|DESC))?$/i);
    const by = orderMatch?.[1]?.toLowerCase();
    if (!orderMatch || !by) return { ok: false, error: `Can't read ORDER BY ${orderText}.` };
    const direction = (orderMatch[2]?.toLowerCase() ?? "asc") as QueryOrder["direction"];
    if (by === valueAlias.toLowerCase() || by === "value") orderBy = { by: "value", direction };
    else if (by === selected[0]) orderBy = { by: "label", direction };
    else
      return {
        ok: false,
        error: `Order by ${valueAlias} or the X axis column${selected[0] ? ` (${selected[0]})` : ""}.`,
      };
  }

  return {
    ok: true,
    query: {
      table: table.name,
      aggregate,
      groupBy: selected,
      where,
      orderBy,
      limit: limitText ? Number(limitText) : null,
    },
  };
}

/** A query read from SQL, with the resolution of the one it replaces, which SQL has no way to say. */
function keepResolution(query: CustomQuery, previous: CustomQuery): CustomQuery {
  return previous.resolution && query.groupBy[0] === "snapshot"
    ? { ...query, resolution: previous.resolution }
    : query;
}

/**
 * The query an element has once its SQL is `sql`. SQL that is still what `query` writes is `query`,
 * without reading it: the builder can hold a query that the reader refuses, such as one over a
 * column its table lacks.
 */
export function readElementSql(
  sql: string,
  query: CustomQuery,
  tables: ResultTableInfo[],
): ParseResult {
  if (sql.trim() === querySql(query).trim()) return { ok: true, query };
  const parsed = parseQuerySql(sql, tables);
  return parsed.ok ? { ok: true, query: keepResolution(parsed.query, query) } : parsed;
}

// ---------------------------------------------------------------- Results

export interface QueryResult {
  table: ResultTableInfo;
  xColumn: string | null;
  seriesColumn: string | null;
  xLabels: string[];
  series: { name: string; values: (number | null)[] }[];
  /** The rows are only the hours that keep the shape of a chart (see QueryRequest): not for a table. */
  isThinned?: boolean;
}
