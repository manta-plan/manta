// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import type { ViewState } from "../../project/store/types";
import { querySql, type CustomQuery } from "./custom-query";
import type { FilterControl, FilterDimension, FilterSelection } from "./inspect-filters";
import type { RunRefs } from "./run-source";

// The widgets on a dashboard tab: each item is one widget and where it sits on the tab's grid.

export type CustomChart = "bar" | "stacked-bar" | "line" | "area" | "table" | "number" | "map";

/** A widget the user builds: a query of a result table and how to draw it. */
export interface CustomWidgetState {
  title: string;
  subtitle: string;
  /** Which editor the user last worked in. */
  mode: "builder" | "sql";
  /** The SQL as the user wrote it; the builder rewrites it on every change. */
  sql: string;
  /** What the widget shows: the builder's query, or the last SQL that ran. */
  query: CustomQuery;
  chart: CustomChart;
  mapViewState: ViewState;
}

/** What the author sets on a filter widget; the visitor's choice is not part of it. */
export interface FilterSettings {
  dimension: FilterDimension;
  control: FilterControl;
  /** Empty: the dimension's name. */
  label: string;
  /** What the filter starts on: null for all values. */
  selection: FilterSelection;
}

/** Where an item sits on its tab's grid. */
export interface ItemLayout {
  /** Width in grid columns; the tab's full width when left out. */
  cols?: number;
  /** Height in pixels, or null to fit the content. */
  height?: number | null;
}

export type WidgetSetItem = (
  | { id: string; kind: "preset"; widgetId: string }
  | ({ id: string; kind: "custom" } & CustomWidgetState)
  // Markdown text the user writes onto the page.
  | { id: string; kind: "note"; text: string }
  // A control that filters its tab: visitors pick values of `dimension`; `selection` is where it starts.
  | ({ id: string; kind: "filter" } & FilterSettings)
) &
  ItemLayout &
  RunRefs;
export type CustomItem = Extract<WidgetSetItem, { kind: "custom" }>;
export type NoteItem = Extract<WidgetSetItem, { kind: "note" }>;
export type FilterItem = Extract<WidgetSetItem, { kind: "filter" }>;

/** A copy of the item with its own id, for adding it somewhere else. */
export function copyWidgetItem(item: WidgetSetItem): WidgetSetItem {
  return { ...item, id: crypto.randomUUID() };
}

export function presetItem(widgetId: string): WidgetSetItem {
  return { id: crypto.randomUUID(), kind: "preset", widgetId };
}

export function builtInItems(widgetIds: string[]): WidgetSetItem[] {
  return widgetIds.map(presetItem);
}

export function newCustomItem(
  state: Pick<CustomWidgetState, "title" | "subtitle" | "query" | "chart" | "mapViewState">,
): CustomItem {
  return {
    id: crypto.randomUUID(),
    kind: "custom",
    mode: "builder",
    sql: querySql(state.query),
    ...state,
  };
}

export function newNoteItem(): NoteItem {
  return { id: crypto.randomUUID(), kind: "note", text: "" };
}

export function newFilterItem(): FilterItem {
  return {
    id: crypto.randomUUID(),
    kind: "filter",
    dimension: "carrier",
    control: "multi",
    label: "",
    selection: null,
  };
}
