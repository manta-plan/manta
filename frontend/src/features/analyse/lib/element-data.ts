// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { formatAmount } from "./format-amount";

// The table behind an element, as the data drawer shows it. Headers carry
// units; time series are wide, one row per snapshot and a column per series.

export type ElementDataCell = string | number | null;

export interface ElementData {
  columns: string[];
  rows: ElementDataCell[][];
}

/** Categories down the side, one column per series. */
export function categoryData(
  categoryHeader: string,
  categories: string[],
  series: { name: string; values: (number | null)[] }[],
  unit: string,
): ElementData {
  return {
    columns: [categoryHeader, ...series.map((item) => `${item.name} [${unit}]`)],
    rows: categories.map((category, index) => [
      category,
      ...series.map((item) => item.values[index] ?? null),
    ]),
  };
}

/** A cell as the data drawer shows it: numbers through formatAmount, a missing value as a dash. */
export function formatDataCell(cell: ElementDataCell): string {
  if (cell === null) return "—";
  if (typeof cell === "number") return formatAmount(cell);
  return cell;
}

/**
 * Whether a cell holds `needle` (already lowercase) in its stored or its shown text.
 * The stored text is tested first, so a cell that matches it is never formatted.
 */
function cellMatches(cell: ElementDataCell, needle: string) {
  const holds = (text: string) => text.toLowerCase().includes(needle);
  return holds(String(cell ?? "")) || holds(formatDataCell(cell));
}

export function elementDataCsv(data: ElementData) {
  const escape = (cell: ElementDataCell) => `"${String(cell ?? "").replaceAll('"', '""')}"`;
  return [data.columns, ...data.rows].map((row) => row.map(escape).join(",")).join("\n");
}

/** Tab-separated text, the way a spreadsheet pastes it: tabs and line breaks inside a cell become spaces. */
export function elementDataTsv(data: ElementData) {
  const clean = (cell: ElementDataCell) => String(cell ?? "").replaceAll(/[\t\r\n]+/g, " ");
  return [data.columns, ...data.rows].map((row) => row.map(clean).join("\t")).join("\n");
}

/** `Installed_capacity_by_carrier_Base_14.csv`: the element, then the run, joined by underscores. */
export function dataFileName(element: string, run: string, extension = "csv") {
  const part = (text: string) => text.replaceAll(/[^\p{L}\p{N}]+/gu, "_").replaceAll(/^_|_$/g, "");
  return `${[part(element), part(run)].filter(Boolean).join("_") || "data"}.${extension}`;
}

export type DataSort = { column: number; direction: "asc" | "desc" } | null;

function compareCells(a: ElementDataCell, b: ElementDataCell) {
  if (a === null || b === null) return a === b ? 0 : a === null ? 1 : -1;
  if (typeof a === "number" && typeof b === "number") return a - b;
  return String(a).localeCompare(String(b), undefined, { numeric: true });
}

/** Rows containing `text` in any cell, as stored or as shown (ignoring case), in the order given by `sort`; empty text keeps all. */
export function filterAndSortRows(
  rows: ElementDataCell[][],
  text: string,
  sort: DataSort,
): ElementDataCell[][] {
  const needle = text.trim().toLowerCase();
  const kept = needle ? rows.filter((row) => row.some((cell) => cellMatches(cell, needle))) : rows;
  if (!sort) return kept;
  const sorted = [...kept].sort((a, b) => compareCells(a[sort.column], b[sort.column]));
  return sort.direction === "asc" ? sorted : sorted.reverse();
}

export const DATA_PAGE_SIZE = 200;

/** The rows of page `page` (from 0), and how many pages there are (at least one). */
export function pageOf(rows: ElementDataCell[][], page: number, size = DATA_PAGE_SIZE) {
  const pages = Math.max(1, Math.ceil(rows.length / size));
  const current = Math.min(Math.max(page, 0), pages - 1);
  return { rows: rows.slice(current * size, (current + 1) * size), page: current, pages };
}
