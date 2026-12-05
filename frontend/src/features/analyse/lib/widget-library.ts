// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { BUILT_IN_WIDGET_SPECS } from "./built-in-widget-specs";
import { DIFFERENCE_WIDGET_ID } from "./difference-options";
import { presetItem, type CustomItem, type WidgetSetItem } from "./widget-sets";

export interface LibraryEntry {
  id: string;
  title: string;
  hint: string;
  /** The built-in widget this entry adds; absent while the widget is still to be built. */
  widgetId?: string;
}

export interface LibraryFolder {
  id: string;
  name: string;
  entries: LibraryEntry[];
}

export const LIBRARY_FOLDERS: LibraryFolder[] = [
  {
    id: "capacity-and-energy",
    name: "Capacity and energy",
    entries: [
      {
        id: "installed-capacity",
        title: "Installed capacity by carrier",
        hint: "Stacked bars, per period",
        widgetId: "installed-capacity",
      },
      {
        id: "generator-supply",
        title: "Generator supply by carrier",
        hint: "Energy supplied, per period",
        widgetId: "generator-supply",
      },
      {
        id: "energy-capacity",
        title: "Storage energy capacity",
        hint: "Energy storage, per period",
        widgetId: "energy-capacity",
      },
    ],
  },
  {
    id: "operation",
    name: "Operation",
    entries: [
      {
        id: "dispatch-stack",
        title: "Dispatch, one week",
        hint: "Hourly dispatch stack",
        widgetId: "dispatch-stack",
      },
    ],
  },
  {
    id: "costs-and-emissions",
    name: "Costs and emissions",
    entries: [
      {
        id: "total-cost",
        title: "Headline figures",
        hint: "Total cost as one number",
        widgetId: "total-cost",
      },
      {
        id: "cost-by-component",
        title: "System cost breakdown",
        hint: "Capex and opex",
        widgetId: "cost-by-component",
      },
    ],
  },
  {
    id: "comparison",
    name: "Comparison",
    entries: [
      {
        id: "run-difference",
        title: "Difference between runs",
        hint: "Bars, time series or map",
        widgetId: DIFFERENCE_WIDGET_ID,
      },
    ],
  },
];

/** A widget the user saved from a dashboard: its query, chart and title, not its results. */
export interface SavedWidget {
  id: string;
  title: string;
  item: Exclude<WidgetSetItem, { kind: "note" | "filter" }>;
}

export function libraryItem(entry: LibraryEntry): WidgetSetItem | null {
  return entry.widgetId ? presetItem(entry.widgetId) : null;
}

export function savedWidgetOf(item: WidgetSetItem, title: string): SavedWidget | null {
  if (item.kind === "note" || item.kind === "filter") return null;
  const { id: _id, cols: _cols, height: _height, ...rest } = item;
  return {
    id: `saved-${crypto.randomUUID()}`,
    title: title.trim() || "Untitled widget",
    item: { ...rest, id: "" } as SavedWidget["item"],
  };
}

/** A fresh item from a saved widget, ready to add to a tab. */
export function itemOfSaved(saved: SavedWidget): WidgetSetItem {
  return { ...saved.item, id: crypto.randomUUID() } as WidgetSetItem | CustomItem;
}

/** What an item is called: a widget's title, or its kind. */
export function itemLabel(item: WidgetSetItem): string {
  if (item.kind === "preset")
    return item.widgetId === DIFFERENCE_WIDGET_ID
      ? "Difference between runs"
      : (BUILT_IN_WIDGET_SPECS[item.widgetId]?.label ?? "Widget");
  if (item.kind === "custom") return item.title.trim() || "Custom widget";
  return item.kind === "note" ? "Note" : item.label.trim() || "Filter";
}
