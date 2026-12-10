// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { BUILT_IN_ELEMENT_SPECS } from "./built-in-element-specs";
import { queryFilteredBy, type CustomQuery } from "./custom-query";
import {
  combineFilters,
  type DimensionFilter,
  type FieldTotal,
  type FilterDimension,
  type FilterSelection,
  type InspectFilters,
} from "./inspect-filters";
import { builtInQuery, normalisedUnit } from "./result-queries";
import type { FilterItem, ElementSetItem } from "./element-sets";

/** What visitors have picked on the open dashboard, by filter element; never saved with it. */
export type FilterPicks = Record<string, FilterSelection>;

/** An element's query, for the elements that have one. */
function itemQuery(item: ElementSetItem): CustomQuery | null {
  if (item.kind === "custom") return item.query;
  if (item.kind === "preset") return BUILT_IN_ELEMENT_SPECS[item.elementId]?.query ?? null;
  return null;
}

/** The dimensions of an element's query that the filters of its tab narrow, on a record with these snapshot fields. */
export function itemFilteredBy(item: ElementSetItem, fields: string[]): FilterDimension[] {
  const query = itemQuery(item);
  return query ? queryFilteredBy(query, fields) : [];
}

const narrowed = (items: ElementSetItem[], dimension: FilterDimension, fields: string[]) =>
  items.filter((item) => itemFilteredBy(item, fields).includes(dimension));

/** How many elements of a tab a filter on this dimension narrows. */
export function elementsUsing(
  items: ElementSetItem[],
  dimension: FilterDimension,
  fields: string[],
): number {
  return narrowed(items, dimension, fields).length;
}

/** The totals a snapshot field filter offers: no sum when an element it narrows is in a unit per something (see normalisedUnit). */
export function fieldTotals(
  items: ElementSetItem[],
  dimension: FilterDimension,
  fields: string[],
): FieldTotal[] {
  const units = narrowed(items, dimension, fields).map(
    (item) => builtInQuery(itemQuery(item)!.table)?.unit ?? "",
  );
  return units.some(normalisedUnit) ? ["average"] : ["sum", "average"];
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
