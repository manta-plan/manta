// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { useMemo, useRef, type KeyboardEvent, type ReactNode } from "react";
import { LuArrowDown, LuArrowUp, LuArrowUpDown, LuChartLine, LuPencil } from "react-icons/lu";
import { InfoTooltip } from "../../../components/info-tooltip";
import { formatNumber } from "../../project/lib/record-format";
import { plural } from "../scenarios/change-wording";
import type { OpenAttributeChange } from "../scenarios/use-attribute-change";
import { useLevelStore } from "../level-store";
import { ColumnMenu } from "./column-menu";
import { ColumnPicker, ResultBadge } from "./column-picker";
import { ColumnResizer } from "./column-resizer";
import {
  minimumWidth,
  useColumnWidths,
  widthVariable,
  widthVariables,
  type ColumnWidths,
} from "./use-column-widths";
import { useHiddenColumns } from "./use-hidden-columns";
import { columnSeries, filterAndSort, type TableColumn } from "./columns";
import { TableBar } from "./table-bar";
import { ROW_HEIGHT, useRowWindow } from "./use-row-window";

const MIN_CHARS = 6;
const MAX_CHARS = 36;
const SAMPLE = 2000;

/** A column's width in characters: its header or its longest value, within limits; columns don't jump as rows scroll by. */
function columnWidth<R>(column: TableColumn<R>, rows: readonly R[]) {
  let longest = column.header.length + 4;
  for (const row of rows.slice(0, SAMPLE)) {
    const value = column.value(row);
    const text =
      value === null
        ? ""
        : typeof value === "number"
          ? formatNumber(Math.round(value * 10) / 10)
          : (column.label?.(value) ?? value);
    longest = Math.max(longest, text.length + (column.kind === "series" ? 10 : 2));
  }
  return Math.max(MIN_CHARS, Math.min(column.maxChars ?? MAX_CHARS, longest));
}

/**
 * A cell's tooltip: the column's own, else, in a column of a set width, the text that may be cut
 * off there. A series chip has a tooltip of its own.
 */
function cellTitle<R>(column: TableColumn<R>, row: R, content: ReactNode, isHeld: boolean) {
  const own = column.cellTitle?.(row);
  if (own || !isHeld) return own;
  if (typeof content === "string") return content;
  const value = column.value(row);
  if (value === null || column.kind === "series") return undefined;
  return typeof value === "number" ? formatNumber(value) : (column.label?.(value) ?? value);
}

export function DataTable<R>({
  title,
  noun,
  columns,
  rows,
  rowKey,
  onOpenRow,
  openLabel,
  rowTourId,
  onChange,
  isRefreshing = false,
  status,
}: {
  title: string;
  noun: string;
  columns: TableColumn<R>[];
  rows: readonly R[];
  rowKey: (row: R) => string;
  onOpenRow?: (row: R) => void;
  openLabel?: (row: R) => string;
  /** A row's `data-tour` anchor, for a guided tour to point at. */
  rowTourId?: (row: R) => string | undefined;
  /**
   * Where a pencil goes: set, the columns that have an `edit` show one in each cell and one in
   * the header.
   */
  onChange?: OpenAttributeChange;
  isRefreshing?: boolean;
  /** A loading or error message in place of the rows. */
  status?: ReactNode;
}) {
  const filters = useLevelStore((s) => s.columnFilters);
  const sort = useLevelStore((s) => s.columnSort);
  const { hidden, setHidden } = useHiddenColumns(columns);
  const visible = useMemo(() => {
    const shown = columns.filter((column) => !hidden.has(column.header));
    return shown.length > 0 ? shown : columns;
  }, [columns, hidden]);

  const shownRows = useMemo(
    () => filterAndSort(rows, columns, filters, sort),
    [rows, columns, filters, sort],
  );
  const widths = useMemo(
    () => new Map(columns.map((column) => [column.key, columnWidth(column, rows)])),
    [columns, rows],
  );
  const table = useRef<HTMLTableElement>(null);
  const {
    held,
    start: startResize,
    preview,
    commit,
    reset,
  } = useColumnWidths(table, visible, rows);
  const hasFiller = held.size > 0;
  const columnCount = visible.length + (hasFiller ? 1 : 0);
  const scroller = useRef<HTMLDivElement>(null);
  const { start, end } = useRowWindow(scroller, shownRows.length);
  const filterCount = columns.filter((column) => filters[column.key]).length;

  const rowCountLabel =
    filterCount > 0 || shownRows.length !== rows.length
      ? `${formatNumber(shownRows.length)} of ${formatNumber(rows.length)} ${noun}`
      : `${formatNumber(rows.length)} ${noun}`;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <TableBar
        title={title}
        rowCountLabel={status === undefined ? rowCountLabel : undefined}
        picker={<ColumnPicker columns={columns} hidden={hidden} onChange={setHidden} />}
        filterCount={filterCount}
      />
      <div
        ref={scroller}
        className={`relative min-h-0 flex-1 overflow-auto text-[12px] ${isRefreshing ? "opacity-70" : ""}`}
      >
        <table
          ref={table}
          style={widthVariables(visible, held)}
          className="min-w-full border-separate border-spacing-0"
        >
          <thead className="bg-surface-900 text-surface-400 sticky top-0 z-10">
            <tr>
              {visible.map((column) => (
                <HeaderCell
                  key={column.key}
                  column={column}
                  onChange={onChange}
                  width={widths.get(column.key) ?? MIN_CHARS}
                  rows={rows}
                  filteredRows={shownRows}
                  resizer={
                    <ColumnResizer
                      name={column.header}
                      width={held.get(column.header)}
                      minimum={minimumWidth(column)}
                      onStart={startResize}
                      onResize={(width) => preview(column, width)}
                      onCommit={(width) => commit(column, width)}
                      onReset={() => reset(column)}
                    />
                  }
                />
              ))}
              {hasFiller && <Filler className="border-surface-700" />}
            </tr>
          </thead>
          {status === undefined && (
            <tbody>
              {start > 0 && (
                <tr aria-hidden style={{ height: start * ROW_HEIGHT }}>
                  <td colSpan={columnCount} />
                </tr>
              )}
              {shownRows.slice(start, end).map((row) => (
                <Row
                  key={rowKey(row)}
                  row={row}
                  columns={visible}
                  held={held}
                  onOpen={onOpenRow}
                  onChange={onChange}
                  label={openLabel?.(row)}
                  tourId={rowTourId?.(row)}
                />
              ))}
              {end < shownRows.length && (
                <tr aria-hidden style={{ height: (shownRows.length - end) * ROW_HEIGHT }}>
                  <td colSpan={columnCount} />
                </tr>
              )}
            </tbody>
          )}
        </table>
        {status !== undefined ? (
          <div className="text-surface-400 px-3 py-6 text-center text-[12px]">{status}</div>
        ) : (
          shownRows.length === 0 && (
            <div className="text-surface-400 px-3 py-6 text-center text-[12px]">
              {rows.length === 0 ? `No ${noun} here.` : `No ${noun} pass the column filters.`}
            </div>
          )
        )}
      </div>
    </div>
  );
}

/**
 * An empty last column that takes the space the columns leave, which the browser would otherwise
 * add to the set widths.
 */
function Filler({ className }: { className: string }) {
  return <td aria-hidden className={`border-b p-0 ${className}`} />;
}

function Row<R>({
  row,
  columns,
  held,
  onOpen,
  onChange,
  label,
  tourId,
}: {
  row: R;
  columns: TableColumn<R>[];
  held: ColumnWidths;
  onOpen?: (row: R) => void;
  onChange?: OpenAttributeChange;
  label?: string;
  tourId?: string;
}) {
  const open = onOpen ? () => onOpen(row) : undefined;
  const onKeyDown = (event: KeyboardEvent<HTMLTableRowElement>) => {
    if (event.key === "Enter" && event.target === event.currentTarget && open) {
      event.preventDefault();
      open();
    }
  };
  return (
    <tr
      tabIndex={open ? 0 : undefined}
      aria-label={label}
      data-tour={tourId}
      onClick={open}
      onKeyDown={onKeyDown}
      style={{ height: ROW_HEIGHT }}
      className={`group text-surface-200 hover:bg-surface-800 focus-visible:bg-surface-800 outline-none focus-visible:shadow-[inset_2px_0_0_var(--color-accent-500)] ${open ? "cursor-pointer" : ""}`}
    >
      {columns.map((column) => {
        const edit = onChange ? column.edit?.(row) : null;
        const isHeld = held.has(column.header);
        const content = column.render(row);
        return (
          <td
            key={column.key}
            title={cellTitle(column, row, content, isHeld)}
            className={`border-surface-800 overflow-hidden border-b px-3 py-0 whitespace-nowrap ${column.kind === "number" ? "text-right tabular-nums" : ""} ${column.cellClass?.(row) ?? ""}`}
            style={{
              maxWidth: `var(${widthVariable(column.key)}, ${(column.maxChars ?? MAX_CHARS) + 4}ch)`,
            }}
          >
            <div
              className={`flex min-w-0 items-center truncate ${isHeld ? "[&>.tabular-nums]:truncate" : ""}`}
              style={{ justifyContent: column.kind === "number" ? "flex-end" : undefined }}
            >
              {isHeld && typeof content === "string" ? (
                <span className="truncate">{content}</span>
              ) : (
                content
              )}
              {edit && (
                <button
                  type="button"
                  aria-label={`Change ${edit.attribute} of ${edit.target.entity} in a draft scenario`}
                  title={
                    edit.series
                      ? "Change this series in a draft scenario"
                      : "Change this value in a draft scenario"
                  }
                  onClick={(event) => {
                    event.stopPropagation();
                    onChange!(edit.target, edit);
                  }}
                  className="text-surface-400 hover:text-accent-300 focus-visible:text-accent-300 ml-1.5 inline-flex shrink-0 opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
                >
                  <LuPencil size={11} />
                </button>
              )}
            </div>
          </td>
        );
      })}
      {held.size > 0 && <Filler className="border-surface-800" />}
    </tr>
  );
}

function HeaderCell<R>({
  column,
  onChange,
  width,
  rows,
  filteredRows,
  resizer,
}: {
  column: TableColumn<R>;
  onChange?: OpenAttributeChange;
  /** The automatic width in characters, which holds until the column has a set one. */
  width: number;
  rows: readonly R[];
  filteredRows: readonly R[];
  resizer: ReactNode;
}) {
  const sort = useLevelStore((s) => s.columnSort);
  const setSort = useLevelStore((s) => s.setColumnSort);
  const direction = sort?.column === column.key ? sort.direction : null;
  const cycle = () =>
    setSort(
      direction === null
        ? { column: column.key, direction: "asc" }
        : direction === "asc"
          ? { column: column.key, direction: "desc" }
          : null,
    );
  const SortIcon =
    direction === "asc" ? LuArrowUp : direction === "desc" ? LuArrowDown : LuArrowUpDown;
  const setWidth = widthVariable(column.key);
  return (
    <th
      scope="col"
      aria-sort={direction === "asc" ? "ascending" : direction === "desc" ? "descending" : "none"}
      title={
        column.edit && onChange
          ? `${column.description ?? column.header}. Click the pencil here to change it for every row shown, or hover a cell and click its pencil to change that one value.`
          : column.description
      }
      style={{
        width: `var(${setWidth}, auto)`,
        minWidth: `var(${setWidth}, ${width}ch)`,
        maxWidth: `var(${setWidth}, none)`,
      }}
      className="border-surface-700 relative border-b px-3 py-1.5 text-left font-medium whitespace-nowrap"
    >
      <span className={`flex items-center gap-1 ${column.kind === "number" ? "justify-end" : ""}`}>
        <span className="truncate">{column.header}</span>
        {column.source === "result" && <ResultBadge />}
        {column.headerHelp && <InfoTooltip name={column.header} text={column.headerHelp} />}
        {column.edit && onChange && (
          <ChangeColumn column={column} rows={filteredRows} onChange={onChange} />
        )}
        {column.series && <ChartAll column={column} rows={filteredRows} />}
        <button
          type="button"
          onClick={cycle}
          aria-label={`Sort by ${column.header}`}
          title={
            direction === "asc"
              ? "Sorted ascending"
              : direction === "desc"
                ? "Sorted descending"
                : "Sort"
          }
          className={`focus-visible:ring-accent-500 flex h-5 w-5 shrink-0 items-center justify-center rounded outline-none focus-visible:ring-1 ${direction ? "text-accent-400" : "text-surface-500 hover:text-surface-100"}`}
        >
          <SortIcon size={11} />
        </button>
        <ColumnMenu column={column} rows={rows} filteredRows={filteredRows} />
      </span>
      {resizer}
    </th>
  );
}

/**
 * The pencil of an editable column: opens the change dialog on the attribute for the entities of
 * the rows shown, as a list. The dialog opens on the value they all share, else on none, and on
 * Multiply when any of them holds a time series.
 */
function ChangeColumn<R>({
  column,
  rows,
  onChange,
}: {
  column: TableColumn<R>;
  rows: readonly R[];
  onChange: OpenAttributeChange;
}) {
  const edits = useMemo(() => rows.flatMap((row) => column.edit?.(row) ?? []), [column, rows]);
  const first = edits.at(0);
  const label = first
    ? `Change ${first.attribute} for the ${plural(edits.length, "row", "rows")} shown, in a draft scenario`
    : "No row shown can be changed";
  const open = () => {
    if (!first) return;
    const values = new Set(edits.map((edit) => edit.value));
    onChange(
      {
        kind: "entities",
        entities: edits.map((edit) => edit.target.entity),
        ctype: first.target.ctype,
      },
      {
        attribute: first.attribute,
        series: edits.some((edit) => edit.series),
        value: values.size === 1 ? first.value : null,
      },
    );
  };
  return (
    <button
      type="button"
      onClick={open}
      disabled={!first}
      aria-label={label}
      title={label}
      className="focus-visible:ring-accent-500 text-surface-500 hover:text-surface-100 disabled:hover:text-surface-500 flex h-5 w-5 shrink-0 items-center justify-center rounded outline-none focus-visible:ring-1 disabled:opacity-40"
    >
      <LuPencil size={10} />
    </button>
  );
}

/** "Chart all" on a series column with more than one series of one attribute in view; "Unchart all" while it's charted. */
export function ChartAll<R>({ column, rows }: { column: TableColumn<R>; rows: readonly R[] }) {
  const { count, attribute } = useMemo(() => columnSeries(column, rows), [column, rows]);
  const isOn = useLevelStore(
    (s) =>
      s.pickedSeries.length === 0 &&
      s.chartMode === "attributes" &&
      s.chartAttribute === attribute &&
      s.chartAggregation === "all",
  );
  const setMode = useLevelStore((s) => s.setChartMode);
  const setAttribute = useLevelStore((s) => s.setChartAttribute);
  const setAggregation = useLevelStore((s) => s.setChartAggregation);
  if (count < 2 || attribute === null) return null;
  const toggle = () => {
    if (isOn) {
      setAggregation(null);
      return;
    }
    setMode("attributes");
    setAttribute(attribute);
    setAggregation("all");
  };
  return (
    <button
      type="button"
      aria-pressed={isOn}
      onClick={toggle}
      title={
        isOn
          ? "Set the chart back to its default aggregation"
          : `Chart every series of ${attribute}: the chart shows this attribute with Aggregation “All”`
      }
      className={`focus-visible:ring-accent-500 flex h-5 shrink-0 items-center gap-1 rounded border px-1.5 text-[10.5px] font-normal outline-none focus-visible:ring-1 ${
        isOn
          ? "border-accent-500 bg-accent-600/25 text-accent-100"
          : "border-surface-600 text-accent-300 hover:border-accent-500"
      }`}
    >
      <LuChartLine size={10} />
      {isOn ? "Unchart all" : "Chart all"}
    </button>
  );
}
