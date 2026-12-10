// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { snapshotDimension, type FilterDimension } from "./inspect-filters";
import type { ResultTableInfo } from "./result-source";

// A custom element's query: one aggregate of `value` from one result table,
// grouped by up to two columns (the X axis, then the series). The builder
// edits it field by field; the SQL editor reads and writes it as SQL.
//
// The SQL editor only accepts the subset the builder can express, parsed
// here. The query is answered by the result source (see resultSource.ts),
// which compiles it to SQL over the record's results.

export type Aggregate = "sum" | "avg" | "max" | "min";
export type Placeholder = "snapshot" | "buses" | "carriers";

/** A condition that follows a page filter: a snapshot placeholder's column is the snapshot field it follows, or `snapshot` for every field the record has but those in `except` (written `snapshot EXCEPT (weather_year) IN {{snapshot}}`). */
export type PlaceholderCondition = { column: string; placeholder: Placeholder; except?: string[] };

export type QueryCondition = PlaceholderCondition | { column: string; values: string[] };

export type QueryOrder = { by: "value" | "label"; direction: "asc" | "desc" };

export interface CustomQuery {
  table: string;
  aggregate: Aggregate;
  /** [X axis, series], either may be absent. */
  groupBy: string[];
  where: QueryCondition[];
  orderBy: QueryOrder | null;
  /** Keeps the first N X-axis labels after ordering. */
  limit: number | null;
}

export const AGGREGATE_LABELS: Record<Aggregate, string> = {
  sum: "Sum",
  avg: "Average",
  max: "Maximum",
  min: "Minimum",
};

/** Each placeholder fills in page filters, on its column: the bus or carrier column, and for snapshot fields `snapshot`, every one of them. */
export const PLACEHOLDER_COLUMNS: Record<Placeholder, string> = {
  snapshot: "snapshot",
  buses: "bus",
  carriers: "carrier",
};
export const PLACEHOLDERS = Object.keys(PLACEHOLDER_COLUMNS) as Placeholder[];

/** The placeholder saved elements and their SQL (`period IN {{period}}`) used for the investment period, before every snapshot field had a filter: read as the snapshot placeholder. */
const LEGACY_PERIOD = "period";

export function isPlaceholderCondition(
  condition: QueryCondition,
): condition is PlaceholderCondition {
  return "placeholder" in condition;
}

/** A saved condition as this version reads it: the legacy period placeholder follows the `period` field's filter. */
export function upgradeCondition(condition: QueryCondition): QueryCondition {
  return isPlaceholderCondition(condition) && (condition.placeholder as string) === LEGACY_PERIOD
    ? { column: condition.column, placeholder: "snapshot" }
    : condition;
}

export function upgradeQuery(query: CustomQuery): CustomQuery {
  return { ...query, where: query.where.map(upgradeCondition) };
}

/** Names that no record's snapshot field has: the struct's timestep, and the columns every result table has. */
const NOT_FIELDS = ["timestep", "snapshot", "value"];

/** The fields an EXCEPT lists, lower-cased, or null if the list is empty or names something no snapshot field is called. */
export function exceptFields(names: string[]): string[] | null {
  const fields = names.map((name) => name.trim().toLowerCase());
  const isField = (field: string) => /^\w+$/.test(field) && !NOT_FIELDS.includes(field);
  return fields.length > 0 && fields.every(isField) ? fields : null;
}

/** Whether a placeholder condition on every snapshot field follows this one: it doesn't except it. */
const coversField = (condition: PlaceholderCondition, field: string) =>
  condition.column === PLACEHOLDER_COLUMNS.snapshot && !condition.except?.includes(field);

/** Whether the query follows a placeholder condition: itself, or for a snapshot field, the one following every field unless it excepts it. */
export function followsPlaceholder(query: CustomQuery, wanted: PlaceholderCondition): boolean {
  return query.where.some(
    (condition) =>
      isPlaceholderCondition(condition) &&
      condition.placeholder === wanted.placeholder &&
      (condition.column === wanted.column || coversField(condition, wanted.column)),
  );
}

/** The placeholder conditions that apply to a table: one per snapshot field, and the bus and carrier filters it has a column for. */
export function tablePlaceholders(table: ResultTableInfo): PlaceholderCondition[] {
  return [
    ...table.fields.map((column): PlaceholderCondition => ({
      column,
      placeholder: "snapshot",
    })),
    ...(["buses", "carriers"] as const)
      .filter((placeholder) => table.columns.includes(PLACEHOLDER_COLUMNS[placeholder]))
      .map((placeholder) => ({ column: PLACEHOLDER_COLUMNS[placeholder], placeholder })),
  ];
}

const EVERY_FIELD: PlaceholderCondition = {
  column: PLACEHOLDER_COLUMNS.snapshot,
  placeholder: "snapshot",
};

const isSnapshotCondition = (condition: QueryCondition) =>
  isPlaceholderCondition(condition) && condition.placeholder === "snapshot";

/**
 * The conditions after (un)ticking one placeholder condition of the table.
 * Snapshot fields end up in one condition on every field but the unticked
 * ones, so the query runs on records with other fields; fields of other
 * records it already excepted stay excepted, and so do all the table's
 * once every one is unticked.
 */
export function togglePlaceholderCondition(
  query: CustomQuery,
  fields: string[],
  wanted: PlaceholderCondition,
  on: boolean,
): QueryCondition[] {
  if (wanted.placeholder !== "snapshot")
    return on
      ? [...query.where, wanted]
      : query.where.filter(
          (condition) =>
            !isPlaceholderCondition(condition) ||
            condition.placeholder !== wanted.placeholder ||
            condition.column !== wanted.column,
        );
  const followed = (field: string) =>
    field === wanted.column
      ? on
      : followsPlaceholder(query, { column: field, placeholder: "snapshot" });
  const rest = query.where.filter((condition) => !isSnapshotCondition(condition));
  const every = query.where.find(
    (condition) => isSnapshotCondition(condition) && condition.column === EVERY_FIELD.column,
  ) as PlaceholderCondition | undefined;
  const except = [
    ...(every?.except ?? []).filter((field) => !fields.includes(field)),
    ...fields.filter((field) => !followed(field)),
  ];
  return [except.length > 0 ? { ...EVERY_FIELD, except } : EVERY_FIELD, ...rest];
}

/** What a new custom element starts with: supply by carrier, following every page filter. */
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

/** A query of one table that follows every page filter it can take: every snapshot field through one condition, so it also runs on records with other fields. */
export function defaultQuery(table: ResultTableInfo): CustomQuery {
  const xColumn =
    table.columns.find(
      (column) => column !== "snapshot" && column !== "bus" && !table.fields.includes(column),
    ) ?? table.columns[0];
  return {
    table: table.name,
    aggregate: table.defaultAggregate,
    groupBy: [xColumn],
    where: [
      EVERY_FIELD,
      ...tablePlaceholders(table).filter((condition) => condition.placeholder !== "snapshot"),
      // Prices of different bus carriers (AC, H2) don't average together: start on AC.
      ...(table.kind === "price" && table.columns.includes("carrier")
        ? [{ column: "carrier", values: ["AC"] }]
        : []),
    ],
    orderBy: null,
    limit: null,
  };
}

/** The dimensions a query follows, for a record with these snapshot fields: a query that follows the buses follows their country too. */
export function queryFilteredBy(query: CustomQuery, fields: string[]): FilterDimension[] {
  return query.where.filter(isPlaceholderCondition).flatMap((condition): FilterDimension[] => {
    if (condition.placeholder === "buses") return ["bus", "country"];
    if (condition.placeholder === "carriers") return ["carrier"];
    return condition.column === PLACEHOLDER_COLUMNS.snapshot
      ? fields.filter((field) => coversField(condition, field)).map(snapshotDimension)
      : [snapshotDimension(condition.column)];
  });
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
        ? `${condition.column}${condition.except ? ` EXCEPT (${condition.except.join(", ")})` : ""} IN {{${condition.placeholder}}}`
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

/**
 * Where SQL comes from. Loaded SQL (a saved element, tab, dashboard or share,
 * or the SQL an element last ran) may except fields the record lacks, as it was
 * made on another record. Typed SQL may only except the record's fields, or
 * the `carried` ones the element's query already excepts.
 */
export type SqlSource = { typed: false } | { typed: true; carried: string[] };

export const LOADED_SQL: SqlSource = { typed: false };

/** The fields the query's placeholder conditions except, which its typed SQL may carry over. */
export function exceptedFields(query: CustomQuery): string[] {
  return query.where.flatMap((condition) =>
    isPlaceholderCondition(condition) ? (condition.except ?? []) : [],
  );
}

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
export function parseQuerySql(
  sql: string,
  tables: ResultTableInfo[],
  source: SqlSource,
): ParseResult {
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
  const fields = table.fields.length > 0 ? table.fields.join(", ") : "none";
  const checkColumn = (column: string) =>
    table.columns.includes(column)
      ? null
      : `"${column}" is not a column of ${table.name}. Columns: ${table.columns.join(", ")}, value. Snapshot fields: ${fields}.`;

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
    const placeholderMatch = clause.match(
      /^(\w+)(?: EXCEPT\s*\(([^()]*)\))? IN \{\{\s*(\w+)\s*\}\}$/i,
    );
    const listMatch = clause.match(/^(\w+) IN \((.+)\)$/i);
    const equalsMatch = clause.match(/^(\w+) = ('(?:[^']|'')*')$/);
    const column = (placeholderMatch ?? listMatch ?? equalsMatch)?.[1]?.toLowerCase();
    if (!column)
      return {
        ok: false,
        error: `Can't read the condition "${clause}". Use column IN {{placeholder}}, column IN ('a', 'b') or column = 'a'.`,
      };
    if (placeholderMatch) {
      const listed = placeholderMatch[2];
      const except = listed === undefined ? undefined : exceptFields(listed.split(","));
      if (except === null)
        return {
          ok: false,
          error: `EXCEPT (${listed}) doesn't list snapshot fields such as weather_year. Snapshot fields: ${fields}.`,
        };
      const condition = upgradeCondition({
        column,
        placeholder: placeholderMatch[3].toLowerCase() as Placeholder,
        ...(except ? { except } : {}),
      }) as PlaceholderCondition;
      const { placeholder } = condition;
      if (!PLACEHOLDERS.includes(placeholder))
        return {
          ok: false,
          error: `Unknown placeholder {{${placeholderMatch[3]}}}. Use ${PLACEHOLDERS.map((name) => `{{${name}}}`).join(", ")}.`,
        };
      if (except && (placeholder !== "snapshot" || column !== PLACEHOLDER_COLUMNS.snapshot))
        return {
          ok: false,
          error: `EXCEPT only lists the fields snapshot IN {{snapshot}} leaves out, not ${column} IN {{${placeholder}}}.`,
        };
      const notField = except?.find(
        (name) => table.columns.includes(name) && !table.fields.includes(name),
      );
      if (notField !== undefined)
        return {
          ok: false,
          error: `"${notField}" is a column of ${table.name}, not a snapshot field, so EXCEPT can't leave it out. Snapshot fields: ${fields}.`,
        };
      const typo = source.typed
        ? except?.find((name) => !table.fields.includes(name) && !source.carried.includes(name))
        : undefined;
      if (typo !== undefined)
        return {
          ok: false,
          error: `"${typo}" is not a snapshot field of this record, so EXCEPT can't leave it out. Snapshot fields: ${fields}.`,
        };
      if (placeholder === "snapshot") {
        if (column !== PLACEHOLDER_COLUMNS.snapshot && !table.fields.includes(column))
          return {
            ok: false,
            error: `{{snapshot}} filters a snapshot field (${[...table.fields, PLACEHOLDER_COLUMNS.snapshot].join(", ")}), not ${column}.`,
          };
      } else {
        const error = checkColumn(column);
        if (error) return { ok: false, error };
        if (PLACEHOLDER_COLUMNS[placeholder] !== column)
          return {
            ok: false,
            error: `{{${placeholder}}} filters the ${PLACEHOLDER_COLUMNS[placeholder]} column, not ${column}.`,
          };
      }
      where.push(condition);
      continue;
    }
    const error = checkColumn(column);
    if (error) return { ok: false, error };
    if (column === "snapshot")
      return {
        ok: false,
        error:
          "Snapshots can't be filtered by value; follow the snapshot field filters with snapshot IN {{snapshot}}, or pick values of a field such as period = '2030'.",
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

// ---------------------------------------------------------------- Results

export interface QueryResult {
  table: ResultTableInfo;
  xColumn: string | null;
  seriesColumn: string | null;
  xLabels: string[];
  series: { name: string; values: (number | null)[] }[];
}
