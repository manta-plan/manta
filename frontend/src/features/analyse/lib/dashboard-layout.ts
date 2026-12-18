// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { BUILT_IN_ELEMENT_SPECS } from "./built-in-element-specs";
import type { ElementSetItem } from "./element-sets";

export const GRID_COLUMNS = 12;
export const GRID_GAP_PX = 12;
export const MIN_COLUMNS = 2;
export const MIN_HEIGHT_PX = 120;
export const HEIGHT_STEP_PX = 10;
/** The widths the width button steps through. */
export const WIDTH_STEPS = [3, 4, 6, 8, 9, 12];

const NUMBER_COLUMNS = 4;

export function itemScrollDelta(
  viewport: Pick<DOMRect, "top" | "bottom">,
  cell: Pick<DOMRect, "top" | "bottom">,
): number {
  const top = cell.top - viewport.top - GRID_GAP_PX;
  const bottom = cell.bottom - viewport.bottom + GRID_GAP_PX;
  return Math.min(top, Math.max(0, bottom));
}

/** Whether the item shows a single number: a custom element charted as one, or a built-in one. */
export function isNumberItem(item: ElementSetItem) {
  if (item.kind === "custom") return item.chart === "number";
  return item.kind === "preset" && BUILT_IN_ELEMENT_SPECS[item.elementId]?.chart === "number";
}

/** The columns an item spans: its own width, or the default for what it is. */
export function itemColumns(item: ElementSetItem): number {
  return clampColumns(item.cols ?? (isNumberItem(item) ? NUMBER_COLUMNS : GRID_COLUMNS));
}

/** The item's height in pixels, or null when it fits its content. */
export function itemHeight(item: ElementSetItem): number | null {
  return item.height == null ? null : snapHeight(item.height);
}

export function clampColumns(columns: number): number {
  return Math.min(GRID_COLUMNS, Math.max(MIN_COLUMNS, Math.round(columns)));
}

export function snapHeight(pixels: number): number {
  return Math.max(MIN_HEIGHT_PX, Math.round(pixels / HEIGHT_STEP_PX) * HEIGHT_STEP_PX);
}

/** The next width after `columns` in the width button's cycle. */
export function nextWidth(columns: number): number {
  return WIDTH_STEPS.find((step) => step > columns) ?? WIDTH_STEPS[0];
}

/** Describes a size for a screen reader, for example "6 of 12 columns × fit to content". */
export function describeSize(columns: number, height: number | null): string {
  return `${columns} of ${GRID_COLUMNS} columns × ${height === null ? "fit to content" : `${height} px`}`;
}

/** The items with `id` swapped one place earlier (-1) or later (1); the same list at either end. */
export function moveItem(items: ElementSetItem[], id: string, step: -1 | 1): ElementSetItem[] {
  const index = items.findIndex((item) => item.id === id);
  const target = index + step;
  if (index < 0 || target < 0 || target >= items.length) return items;
  const moved = [...items];
  [moved[index], moved[target]] = [moved[target], moved[index]];
  return moved;
}

/** The items with `id` placed before `beforeId`, or last when that is null; the same list when nothing changes. */
export function placeItem(
  items: ElementSetItem[],
  id: string,
  beforeId: string | null,
): ElementSetItem[] {
  const from = items.findIndex((item) => item.id === id);
  if (from < 0 || id === beforeId) return items;
  const rest = items.filter((item) => item.id !== id);
  const at = beforeId === null ? rest.length : rest.findIndex((item) => item.id === beforeId);
  if (at < 0) return items;
  const placed = [...rest.slice(0, at), items[from], ...rest.slice(at)];
  return placed.every((item, index) => item === items[index]) ? items : placed;
}
