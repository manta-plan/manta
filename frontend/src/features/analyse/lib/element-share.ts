// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import type { ViewState } from "../../project/store/types";
import {
  PLACEHOLDERS,
  PLACEHOLDER_COLUMNS,
  DEFAULT_QUERY,
  exceptFields,
  type Aggregate,
  type CustomQuery,
  type Placeholder,
  type PlaceholderCondition,
  type QueryCondition,
  upgradeCondition,
} from "./custom-query";
import { newCustomItem, type CustomChart, type CustomItem } from "./element-sets";

// An element travels as text: a prefix naming the format and version, then the
// base64 of UTF-8 JSON holding the element's title, kind, settings and query.
// It carries no results and no ids, so whoever imports it runs it on their own
// runs and gets an element with an id of their own.

export const ELEMENT_STRING_PREFIX = "manta-element:v1:";

export const EMPTY_IMPORT_ERROR = "Paste an element string or a SQL query first.";
export const UNREADABLE_IMPORT_ERROR =
  "This isn’t an element string or a SQL query Manta can read.";

export type ImportResult = { ok: true; item: CustomItem } | { ok: false; error: string };

const CHARTS: CustomChart[] = ["bar", "stacked-bar", "line", "area", "table", "number", "map"];
const AGGREGATES: Aggregate[] = ["sum", "avg", "max", "min"];

const DEFAULT_MAP_VIEW: ViewState = {
  longitude: 4.5,
  latitude: 50.6,
  zoom: 7.7,
  bearing: 0,
  pitch: 0,
};

interface ElementPayload {
  title: string;
  kind: "custom";
  settings: { subtitle: string; chart: CustomChart; mapViewState: ViewState };
  query: CustomQuery;
  /** The SQL as written and which tab it was written in. */
  mode: CustomItem["mode"];
  sql: string;
}

function toBase64(text: string): string {
  const bytes = new TextEncoder().encode(text);
  return btoa(Array.from(bytes, (byte) => String.fromCharCode(byte)).join(""));
}

function fromBase64(encoded: string): string {
  const binary = atob(encoded);
  const bytes = Uint8Array.from(binary, (character) => character.charCodeAt(0));
  return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
}

/** The shareable string for a custom element: its title, settings and query, no results. */
export function encodeElement(item: CustomItem): string {
  const payload: ElementPayload = {
    title: item.title,
    kind: "custom",
    settings: {
      subtitle: item.subtitle,
      chart: item.chart,
      mapViewState: item.mapViewState,
    },
    query: item.query,
    mode: item.mode,
    sql: item.sql,
  };
  return ELEMENT_STRING_PREFIX + toBase64(JSON.stringify(payload));
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const isStringArray = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((entry) => typeof entry === "string");

function readViewState(value: unknown): ViewState | null {
  if (!isRecord(value)) return null;
  const { longitude, latitude, zoom, bearing, pitch } = value;
  const numbers = [longitude, latitude, zoom, bearing, pitch];
  if (!numbers.every((entry) => typeof entry === "number" && Number.isFinite(entry))) return null;
  return { longitude, latitude, zoom, bearing, pitch } as ViewState;
}

function readCondition(value: unknown): QueryCondition | null {
  if (!isRecord(value) || typeof value.column !== "string") return null;
  if (typeof value.placeholder === "string") {
    const condition = upgradeCondition({
      column: value.column,
      placeholder: value.placeholder as Placeholder,
    }) as PlaceholderCondition;
    if (!PLACEHOLDERS.includes(condition.placeholder)) return null;
    if (value.except === undefined) return condition;
    const except = isStringArray(value.except) ? exceptFields(value.except) : null;
    const everyField =
      condition.column === PLACEHOLDER_COLUMNS.snapshot && condition.placeholder === "snapshot";
    return except && everyField ? { ...condition, except } : null;
  }
  return isStringArray(value.values) ? { column: value.column, values: value.values } : null;
}

function readQuery(value: unknown): CustomQuery | null {
  if (!isRecord(value)) return null;
  const { table, aggregate, groupBy, where, orderBy, limit } = value;
  if (typeof table !== "string" || !AGGREGATES.includes(aggregate as Aggregate)) return null;
  if (!isStringArray(groupBy) || groupBy.length > 2) return null;
  if (!Array.isArray(where)) return null;
  const conditions = where.map(readCondition);
  if (conditions.some((condition) => condition === null)) return null;

  let order: CustomQuery["orderBy"] = null;
  if (orderBy !== null) {
    if (!isRecord(orderBy)) return null;
    if (orderBy.by !== "value" && orderBy.by !== "label") return null;
    if (orderBy.direction !== "asc" && orderBy.direction !== "desc") return null;
    order = { by: orderBy.by, direction: orderBy.direction };
  }
  if (limit !== null && !(typeof limit === "number" && Number.isInteger(limit) && limit >= 0))
    return null;

  return {
    table,
    aggregate: aggregate as Aggregate,
    groupBy,
    where: conditions as QueryCondition[],
    orderBy: order,
    limit: limit as number | null,
  };
}

function readPayload(value: unknown): ElementPayload | null {
  if (!isRecord(value) || typeof value.title !== "string" || value.kind !== "custom") return null;
  const settings = value.settings;
  if (!isRecord(settings) || typeof settings.subtitle !== "string") return null;
  if (!CHARTS.includes(settings.chart as CustomChart)) return null;
  const mapViewState = readViewState(settings.mapViewState);
  const query = readQuery(value.query);
  if (!mapViewState || !query) return null;
  const { mode, sql } = value;
  if (mode !== "builder" && mode !== "sql") return null;
  if (typeof sql !== "string") return null;
  return {
    title: value.title,
    kind: "custom",
    settings: { subtitle: settings.subtitle, chart: settings.chart as CustomChart, mapViewState },
    query,
    mode,
    sql,
  };
}

function importElementString(text: string): CustomItem | null {
  let payload: ElementPayload | null = null;
  try {
    payload = readPayload(JSON.parse(fromBase64(text.slice(ELEMENT_STRING_PREFIX.length).trim())));
  } catch {
    return null;
  }
  if (!payload) return null;
  const { title, settings, query, mode, sql } = payload;
  const item = newCustomItem({ title, query, ...settings });
  return { ...item, mode, sql };
}

/** The table a plain SELECT reads from, to name the element after it. */
function sqlTableName(sql: string): string | null {
  const name = sql.match(/\bFROM\s+(?:results\.)?(\w+)/i)?.[1];
  return name ? name.toLowerCase() : null;
}

function importSql(sql: string): CustomItem | null {
  if (!/^SELECT\b[\s\S]+\bFROM\b/i.test(sql)) return null;
  const table = sqlTableName(sql);
  const item = newCustomItem({
    title: table ? `Query of ${table}` : "SQL query",
    subtitle: "",
    query: DEFAULT_QUERY,
    chart: "bar",
    mapViewState: DEFAULT_MAP_VIEW,
  });
  return { ...item, mode: "sql", sql };
}

/** What the Import dialog does with pasted text: an element string, a plain SQL query, or an error. */
export function parseImport(text: string): ImportResult {
  const trimmed = text.trim();
  if (!trimmed) return { ok: false, error: EMPTY_IMPORT_ERROR };
  const item = trimmed.startsWith(ELEMENT_STRING_PREFIX)
    ? importElementString(trimmed)
    : importSql(trimmed);
  return item ? { ok: true, item } : { ok: false, error: UNREADABLE_IMPORT_ERROR };
}
