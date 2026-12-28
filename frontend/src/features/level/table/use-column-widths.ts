// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { useState, type CSSProperties, type RefObject } from "react";
import { flushSync } from "react-dom";
import type { TableColumn } from "./columns";

// Column widths the user set, in pixels, remembered by header across levels in
// this browser. A width reaches the header and the cells through a CSS variable
// on the table, so a drag moves a column without rendering a row.

const STORAGE_KEY = "level-table-column-widths";

/** The narrowest header: its padding, a few letters of its name, and the sort and filter buttons. */
export const MIN_WIDTH = 96;
export const MAX_WIDTH = 800;

/** Room for what a header may hold beyond that, each with its gap. */
const RESULT_BADGE = 48;
const HELP_ICON = 20;
const PENCIL = 24;
const CHART_ALL = 100;

export type ColumnWidths = ReadonlyMap<string, number>;

type SizedColumn = Pick<TableColumn<never>, "header" | "source" | "headerHelp"> & {
  edit?: unknown;
  series?: unknown;
};

/** The narrowest a column goes with its header's controls still in reach. */
export function minimumWidth(column: SizedColumn): number {
  return (
    MIN_WIDTH +
    (column.source === "result" ? RESULT_BADGE : 0) +
    (column.headerHelp ? HELP_ICON : 0) +
    (column.edit ? PENCIL : 0) +
    (column.series ? CHART_ALL : 0)
  );
}

/** The widths in a stored text, without those that are no number or out of range. */
export function parseWidths(text: string | null): ColumnWidths {
  try {
    const stored = JSON.parse(text ?? "{}") as unknown;
    if (typeof stored !== "object" || stored === null || Array.isArray(stored)) return new Map();
    return new Map(
      Object.entries(stored).filter(
        (entry): entry is [string, number] =>
          typeof entry[1] === "number" && entry[1] >= MIN_WIDTH && entry[1] <= MAX_WIDTH,
      ),
    );
  } catch {
    return new Map();
  }
}

function readWidths(): ColumnWidths {
  try {
    return parseWidths(localStorage.getItem(STORAGE_KEY));
  } catch {
    return new Map();
  }
}

function writeWidths(widths: ColumnWidths) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(Object.fromEntries(widths)));
  } catch {
    // Storage off (a private window): the choice lasts this session.
  }
}

/** The CSS variable that holds a column's width; unset while the width is automatic. */
export const widthVariable = (key: string) => `--column-${key.replace(/[^\w-]/g, "_")}`;

/** The table's style: the variable of each column with a set width. */
export function widthVariables(
  columns: readonly { key: string; header: string }[],
  held: ColumnWidths,
): CSSProperties {
  return Object.fromEntries(
    columns.flatMap(({ key, header }) => {
      const width = held.get(header);
      return width === undefined ? [] : [[widthVariable(key), `${width}px`]];
    }),
  );
}

/** Each column's set width: the one the user chose, else the one it is pinned at. */
export function heldWidths(
  columns: readonly SizedColumn[],
  chosen: ColumnWidths,
  pinned: ColumnWidths | null,
): ColumnWidths {
  const held = new Map<string, number>();
  for (const column of columns) {
    const width = chosen.get(column.header);
    const shown =
      width === undefined ? pinned?.get(column.header) : Math.max(width, minimumWidth(column));
    if (shown !== undefined) held.set(column.header, shown);
  }
  return held;
}

/** The widths the other columns had when a resize began, for the columns and rows they were measured on. */
interface Pinned {
  headers: string;
  rows: unknown;
  widths: ColumnWidths;
}

const headersOf = (columns: readonly { header: string }[]) =>
  columns.map((column) => column.header).join("\n");

/**
 * The set widths of a table's `columns`, those shown, and the steps of a resize. A resize first
 * pins every column at its present width, since the browser would otherwise share the change out
 * among the automatic ones. Pins are never stored, and end with a reset, other rows or other columns.
 */
export function useColumnWidths<R>(
  table: RefObject<HTMLTableElement | null>,
  columns: readonly TableColumn<R>[],
  rows: readonly R[],
) {
  const [chosen, setChosen] = useState(readWidths);
  const [pinned, setPinned] = useState<Pinned | null>(null);
  const headers = headersOf(columns);
  const pins = pinned && pinned.headers === headers && pinned.rows === rows ? pinned.widths : null;

  function choose(next: ColumnWidths) {
    setChosen(next);
    writeWidths(next);
  }

  /** Pins the columns before it returns, so that `preview` isn't overwritten by a later render. */
  function start() {
    const cells = table.current?.tHead?.rows[0]?.cells;
    if (!cells) return;
    const widths = new Map(
      columns.map((column, index) => [column.header, cells[index].getBoundingClientRect().width]),
    );
    flushSync(() => setPinned({ headers, rows, widths }));
  }

  /** Shows a width without rendering or storing it. */
  function preview(column: TableColumn<R>, width: number) {
    table.current?.style.setProperty(widthVariable(column.key), `${width}px`);
  }

  function commit(column: TableColumn<R>, width: number) {
    choose(new Map(chosen).set(column.header, width));
  }

  /** Gives a column its automatic width back before it returns, so that it can be measured. */
  function reset(column: TableColumn<R>) {
    const next = new Map(chosen);
    const wasChosen = next.delete(column.header);
    flushSync(() => {
      setPinned(null);
      if (wasChosen) choose(next);
    });
  }

  return { held: heldWidths(columns, chosen, pins), start, preview, commit, reset };
}
