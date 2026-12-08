// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

// The table behind a widget, as the data drawer shows it. Headers carry
// units; time series are wide, one row per snapshot and a column per series.

export type WidgetDataCell = string | number | null;

export interface WidgetData {
  columns: string[];
  rows: WidgetDataCell[][];
}

/** Categories down the side, one column per series. */
export function categoryData(
  categoryHeader: string,
  categories: string[],
  series: { name: string; values: (number | null)[] }[],
  unit: string,
): WidgetData {
  return {
    columns: [categoryHeader, ...series.map((item) => `${item.name} [${unit}]`)],
    rows: categories.map((category, index) => [
      category,
      ...series.map((item) => item.values[index] ?? null),
    ]),
  };
}

export function widgetDataCsv(data: WidgetData) {
  const escape = (cell: WidgetDataCell) => `"${String(cell ?? "").replaceAll('"', '""')}"`;
  return [data.columns, ...data.rows].map((row) => row.map(escape).join(",")).join("\n");
}

/** Tab-separated text, the way a spreadsheet pastes it: tabs and line breaks inside a cell become spaces. */
export function widgetDataTsv(data: WidgetData) {
  const clean = (cell: WidgetDataCell) => String(cell ?? "").replaceAll(/[\t\r\n]+/g, " ");
  return [data.columns, ...data.rows].map((row) => row.map(clean).join("\t")).join("\n");
}

/** `Installed_capacity_by_carrier_Base_14.csv`: the widget, then the run, joined by underscores. */
export function dataFileName(widget: string, run: string) {
  const part = (text: string) => text.replaceAll(/[^\p{L}\p{N}]+/gu, "_").replaceAll(/^_|_$/g, "");
  return `${[part(widget), part(run)].filter(Boolean).join("_") || "data"}.csv`;
}

export type DataSort = { column: number; direction: "asc" | "desc" } | null;

function compareCells(a: WidgetDataCell, b: WidgetDataCell) {
  if (a === null || b === null) return a === b ? 0 : a === null ? 1 : -1;
  if (typeof a === "number" && typeof b === "number") return a - b;
  return String(a).localeCompare(String(b), undefined, { numeric: true });
}

/** Rows containing `text` in any cell (ignoring case), in the order given by `sort`; empty text keeps all. */
export function filterAndSortRows(
  rows: WidgetDataCell[][],
  text: string,
  sort: DataSort,
): WidgetDataCell[][] {
  const needle = text.trim().toLowerCase();
  const kept = needle
    ? rows.filter((row) =>
        row.some((cell) =>
          String(cell ?? "")
            .toLowerCase()
            .includes(needle),
        ),
      )
    : rows;
  if (!sort) return kept;
  const sorted = [...kept].sort((a, b) => compareCells(a[sort.column], b[sort.column]));
  return sort.direction === "asc" ? sorted : sorted.reverse();
}

export const DATA_PAGE_SIZE = 200;

/** The rows of page `page` (from 0), and how many pages there are (at least one). */
export function pageOf(rows: WidgetDataCell[][], page: number, size = DATA_PAGE_SIZE) {
  const pages = Math.max(1, Math.ceil(rows.length / size));
  const current = Math.min(Math.max(page, 0), pages - 1);
  return { rows: rows.slice(current * size, (current + 1) * size), page: current, pages };
}
