// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { BUILT_IN_WIDGET_SPECS } from "./built-in-widget-specs";
import { queryFilteredBy } from "./custom-query";
import {
  combineFilters,
  type DimensionFilter,
  type FilterDimension,
  type FilterSelection,
  type InspectFilters,
} from "./inspect-filters";
import type { FilterItem, WidgetSetItem } from "./widget-sets";

/** What visitors have picked on the open dashboard, by filter widget; never saved with it. */
export type FilterPicks = Record<string, FilterSelection>;

/** The dimensions of a widget's query that the filters of its tab narrow. */
export function itemFilteredBy(item: WidgetSetItem): FilterDimension[] {
  if (item.kind === "custom") return queryFilteredBy(item.query);
  if (item.kind === "preset") {
    const spec = BUILT_IN_WIDGET_SPECS[item.widgetId];
    return spec ? queryFilteredBy(spec.query) : [];
  }
  return [];
}

/** How many widgets of a tab a filter on this dimension narrows. */
export function widgetsUsing(items: WidgetSetItem[], dimension: FilterDimension): number {
  return items.filter((item) => itemFilteredBy(item).includes(dimension)).length;
}

/** A filter widget's selection: the visitor's pick, else where the author left it. */
export function selectionOf(item: FilterItem, picks: FilterPicks): FilterSelection {
  return item.id in picks ? picks[item.id] : item.selection;
}

export function filterItems(items: WidgetSetItem[]): FilterItem[] {
  return items.filter((item): item is FilterItem => item.kind === "filter");
}

/** The filters a tab's widgets run under: every filter widget of the tab, together. */
export function tabFilters(items: WidgetSetItem[], picks: FilterPicks): InspectFilters {
  const filters: DimensionFilter[] = filterItems(items).map((item) => ({
    dimension: item.dimension,
    selection: selectionOf(item, picks),
  }));
  return combineFilters(filters);
}
