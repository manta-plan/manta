// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import type { ViewState } from "../../project/store/types";
import {
  PLACEHOLDERS,
  DEFAULT_QUERY,
  type Aggregate,
  type CustomQuery,
  type Placeholder,
  type QueryCondition,
} from "./custom-query";
import { newCustomItem, type CustomChart, type CustomItem } from "./widget-sets";

// A widget travels as text: a prefix naming the format and version, then the
// base64 of UTF-8 JSON holding the widget's title, kind, settings and query.
// It carries no results and no ids, so whoever imports it runs it on their own
// runs and gets a widget with an id of their own.

export const WIDGET_STRING_PREFIX = "manta-widget:v1:";

export const EMPTY_IMPORT_ERROR = "Paste a widget string or a SQL query first.";
export const UNREADABLE_IMPORT_ERROR = "This isn’t a widget string or a SQL query Manta can read.";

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

interface WidgetPayload {
  title: string;
  kind: "custom";
  settings: { subtitle: string; chart: CustomChart; mapViewState: ViewState };
  query: CustomQuery;
  /** The SQL as written and which tab it was written in; left out of strings made before they were kept. */
  mode?: CustomItem["mode"];
  sql?: string;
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

/** The shareable string for a custom widget: its title, settings and query, no results. */
export function encodeWidget(item: CustomItem): string {
  const payload: WidgetPayload = {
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
  return WIDGET_STRING_PREFIX + toBase64(JSON.stringify(payload));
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
    return PLACEHOLDERS.includes(value.placeholder as Placeholder)
      ? { column: value.column, placeholder: value.placeholder as Placeholder }
      : null;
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

function readPayload(value: unknown): WidgetPayload | null {
  if (!isRecord(value) || typeof value.title !== "string" || value.kind !== "custom") return null;
  const settings = value.settings;
  if (!isRecord(settings) || typeof settings.subtitle !== "string") return null;
  if (!CHARTS.includes(settings.chart as CustomChart)) return null;
  const mapViewState = readViewState(settings.mapViewState);
  const query = readQuery(value.query);
  if (!mapViewState || !query) return null;
  const { mode, sql } = value;
  if (mode !== undefined && mode !== "builder" && mode !== "sql") return null;
  if (sql !== undefined && typeof sql !== "string") return null;
  return {
    title: value.title,
    kind: "custom",
    settings: { subtitle: settings.subtitle, chart: settings.chart as CustomChart, mapViewState },
    query,
    mode,
    sql,
  };
}

function importWidgetString(text: string): CustomItem | null {
  let payload: WidgetPayload | null = null;
  try {
    payload = readPayload(JSON.parse(fromBase64(text.slice(WIDGET_STRING_PREFIX.length).trim())));
  } catch {
    return null;
  }
  if (!payload) return null;
  const { title, settings, query, mode, sql } = payload;
  const item = newCustomItem({ title, query, ...settings });
  return { ...item, mode: mode ?? item.mode, sql: sql ?? item.sql };
}

/** The table a plain SELECT reads from, to name the widget after it. */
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

/** What the Import dialog does with pasted text: a widget string, a plain SQL query, or an error. */
export function parseImport(text: string): ImportResult {
  const trimmed = text.trim();
  if (!trimmed) return { ok: false, error: EMPTY_IMPORT_ERROR };
  const item = trimmed.startsWith(WIDGET_STRING_PREFIX)
    ? importWidgetString(trimmed)
    : importSql(trimmed);
  return item ? { ok: true, item } : { ok: false, error: UNREADABLE_IMPORT_ERROR };
}
