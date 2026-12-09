// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { BUILT_IN_ELEMENT_SPECS } from "./built-in-element-specs";
import { queryFilteredBy } from "./custom-query";
import {
  combineFilters,
  type DimensionFilter,
  type FilterDimension,
  type FilterSelection,
  type InspectFilters,
} from "./inspect-filters";
import type { FilterItem, ElementSetItem } from "./element-sets";

/** What visitors have picked on the open dashboard, by filter element; never saved with it. */
export type FilterPicks = Record<string, FilterSelection>;

/** The dimensions of an element's query that the filters of its tab narrow. */
export function itemFilteredBy(item: ElementSetItem): FilterDimension[] {
  if (item.kind === "custom") return queryFilteredBy(item.query);
  if (item.kind === "preset") {
    const spec = BUILT_IN_ELEMENT_SPECS[item.elementId];
    return spec ? queryFilteredBy(spec.query) : [];
  }
  return [];
}

/** How many elements of a tab a filter on this dimension narrows. */
export function elementsUsing(items: ElementSetItem[], dimension: FilterDimension): number {
  return items.filter((item) => itemFilteredBy(item).includes(dimension)).length;
}

/** A filter element's selection: the visitor's pick, else where the author left it. */
export function selectionOf(item: FilterItem, picks: FilterPicks): FilterSelection {
  return item.id in picks ? picks[item.id] : item.selection;
}

export function filterItems(items: ElementSetItem[]): FilterItem[] {
  return items.filter((item): item is FilterItem => item.kind === "filter");
}

/** The filters a tab's elements run under: every filter element of the tab, together. */
export function tabFilters(items: ElementSetItem[], picks: FilterPicks): InspectFilters {
  const filters: DimensionFilter[] = filterItems(items).map((item) => ({
    dimension: item.dimension,
    selection: selectionOf(item, picks),
  }));
  return combineFilters(filters);
}
