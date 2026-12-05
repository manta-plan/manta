// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import type { WidgetSetItem } from "./widget-sets";

export const GRID_COLUMNS = 12;
export const GRID_GAP_PX = 12;
export const MIN_COLUMNS = 2;
export const MIN_HEIGHT_PX = 120;
export const HEIGHT_STEP_PX = 10;
/** The widths the width button steps through. */
export const WIDTH_STEPS = [3, 4, 6, 8, 9, 12];

const NUMBER_COLUMNS = 4;

export function isNumberItem(item: WidgetSetItem) {
  return item.kind === "custom" && item.chart === "number";
}

/** The columns an item spans: its own width, or the default for what it is. */
export function itemColumns(item: WidgetSetItem): number {
  return clampColumns(item.cols ?? (isNumberItem(item) ? NUMBER_COLUMNS : GRID_COLUMNS));
}

/** The item's height in pixels, or null when it fits its content. */
export function itemHeight(item: WidgetSetItem): number | null {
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
