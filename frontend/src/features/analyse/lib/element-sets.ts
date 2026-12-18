// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import type { ViewState } from "../../project/store/types";
import type { ChartOptions } from "./chart-options";
import { querySql, type CustomQuery } from "./custom-query";
import type { MapScale } from "./map-lines";
import type { FilterControl, FilterDimension, FilterSelection } from "./inspect-filters";
import type { RunRefs } from "./run-source";

// The elements on a dashboard tab: each item is one element and where it sits on the tab's grid.

export type CustomChart =
  | "bar"
  | "stacked-bar"
  | "line"
  | "area"
  | "table"
  | "number"
  | "map"
  | "heatmap"
  | "duration"
  | "merit-order"
  | "violin"
  | "sankey";

/** An element the user builds: a query of a result table and how to draw it. */
export interface CustomElementState {
  title: string;
  subtitle: string;
  /** Which editor the user last worked in. */
  mode: "builder" | "sql";
  /** The SQL as the user wrote it; the builder rewrites it on every change. */
  sql: string;
  /** What the element shows: the builder's query, or the last SQL that ran. */
  query: CustomQuery;
  chart: CustomChart;
  /** What the chart draws on top of its query; see chart-options.ts. */
  options?: ChartOptions;
  mapViewState: ViewState;
  /** A map's second query, drawn as lines between locations over the first's shapes. */
  overlay?: CustomQuery;
  /** How a map colours its values. */
  mapScale?: MapScale;
}

/** What the author sets on a filter element; the visitor's choice is not part of it. */
export interface FilterSettings {
  dimension: FilterDimension;
  control: FilterControl;
  /** Empty: the dimension's name. */
  label: string;
  /** What the filter starts on: null for all values. */
  selection: FilterSelection;
  /** A dropdown with no "All" choice: the tab always runs under one value. */
  required?: boolean;
}

/** Where an item sits on its tab's grid. */
export interface ItemLayout {
  startRow?: boolean;
  /** Width in grid columns; the tab's full width when left out. */
  cols?: number;
  /** Height in pixels, or null to fit the content. */
  height?: number | null;
}

export type ElementSetItem = (
  | { id: string; kind: "preset"; elementId: string }
  | ({ id: string; kind: "custom" } & CustomElementState)
  // Markdown text the user writes onto the page.
  | { id: string; kind: "note"; text: string }
  // A control that filters its tab: visitors pick values of `dimension`; `selection` is where it starts.
  | ({ id: string; kind: "filter" } & FilterSettings)
) &
  ItemLayout &
  RunRefs;
export type CustomItem = Extract<ElementSetItem, { kind: "custom" }>;
export type NoteItem = Extract<ElementSetItem, { kind: "note" }>;
export type FilterItem = Extract<ElementSetItem, { kind: "filter" }>;

/** A copy of the item with its own id, for adding it somewhere else. */
export function copyElementItem(item: ElementSetItem): ElementSetItem {
  return { ...item, id: crypto.randomUUID() };
}

export function presetItem(elementId: string): ElementSetItem {
  return { id: crypto.randomUUID(), kind: "preset", elementId };
}

export function builtInItems(elementIds: string[]): ElementSetItem[] {
  return elementIds.map(presetItem);
}

export function newCustomItem(
  state: Pick<CustomElementState, "title" | "subtitle" | "query" | "chart" | "mapViewState"> &
    Partial<Pick<CustomElementState, "options" | "overlay" | "mapScale">>,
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
