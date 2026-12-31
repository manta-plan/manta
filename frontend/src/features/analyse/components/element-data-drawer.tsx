// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { useMemo, useState, type KeyboardEvent, type PointerEvent } from "react";
import { createPortal } from "react-dom";
import { Tooltip } from "@base-ui/react/tooltip";
import {
  LuArrowDown,
  LuArrowUp,
  LuChevronLeft,
  LuChevronRight,
  LuCopy,
  LuDownload,
  LuTable,
  LuX,
} from "react-icons/lu";
import type { LoadState } from "../lib/use-result-data";
import { useElementDataDrawer } from "../lib/element-set-context";
import { ElementTooltipPopup } from "./element-icon-button";
import {
  dataFileName,
  filterAndSortRows,
  formatDataCell,
  pageOf,
  elementDataCsv,
  elementDataTsv,
  type DataSort,
  type ElementData,
  type ElementDataCell,
} from "../lib/element-data";
import type { CustomQuery } from "../lib/custom-query";
import {
  activeDimensions,
  FILTER_DIMENSION_DESCRIPTIONS,
  useInspectFilters,
  type FilterDimension,
} from "../lib/inspect-filters";
import { useReproducingSql } from "../lib/use-result-data";
import { showToast } from "../../../utils/toasts";

export const DATA_DRAWER_MIN_HEIGHT = 160;
export const DATA_DRAWER_DEFAULT_HEIGHT = 320;
const MAX_SHARE_OF_COLUMN = 0.5;

/** What an element tells the drawer about where its table comes from. */
export interface ElementDataSource {
  /** The element's own name, without the runs. */
  element: string;
  run: { id: string; label: string };
  comparison: { id: string; label: string } | null;
  /** The query behind the table; null for an element that doesn't query. */
  query: CustomQuery | null;
  filteredBy: FilterDimension[];
}

// The dashboard's bottom drawer: the last child of the main column, so it
// takes at most half of that column's height. It's an empty shell; the element
// it shows renders its content into `onBodyRef`, so the table follows the
// result and filters as they change.
export function ElementDataDrawer({
  isOpen,
  height,
  onHeightChange,
  onBodyRef,
}: {
  isOpen: boolean;
  height: number;
  onHeightChange: (height: number) => void;
  onBodyRef: (element: HTMLDivElement | null) => void;
}) {
  const clampHeight = (value: number, column: HTMLElement | null) =>
    Math.max(
      DATA_DRAWER_MIN_HEIGHT,
      Math.min(value, (column?.clientHeight ?? window.innerHeight) * MAX_SHARE_OF_COLUMN),
    );
  const resizeByKey = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = event.key === "ArrowUp" ? 24 : event.key === "ArrowDown" ? -24 : 0;
    if (step === 0) return;
    event.preventDefault();
    onHeightChange(clampHeight(height + step, event.currentTarget.parentElement));
  };
  const resize = (event: PointerEvent<HTMLDivElement>) => {
    if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
    const column = event.currentTarget.parentElement?.parentElement ?? null;
    onHeightChange(
      clampHeight(
        (column?.getBoundingClientRect().bottom ?? window.innerHeight) - event.clientY,
        column,
      ),
    );
  };

  return (
    <div
      hidden={!isOpen}
      style={{ height }}
      className="border-surface-600 bg-surface-800 flex max-h-[50%] min-h-[min(10rem,50%)] shrink-0 flex-col border-t shadow-2xl shadow-black/50 [&[hidden]]:hidden"
    >
      <div
        role="separator"
        aria-label="Resize data drawer"
        aria-orientation="horizontal"
        aria-valuenow={Math.round(height)}
        aria-valuemin={DATA_DRAWER_MIN_HEIGHT}
        tabIndex={0}
        onKeyDown={resizeByKey}
        onPointerDown={(event) => event.currentTarget.setPointerCapture(event.pointerId)}
        onPointerMove={resize}
        className="flex h-3 shrink-0 cursor-row-resize touch-none items-center justify-center"
      >
        <div className="bg-surface-600 hover:bg-accent-500 h-1 w-10 rounded-full transition-colors" />
      </div>
      <div ref={onBodyRef} className="flex min-h-0 flex-1 flex-col" />
    </div>
  );
}

function download(name: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: "text/csv;charset=utf-8" }));
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = name;
  anchor.click();
  URL.revokeObjectURL(url);
}

async function copy(text: string, what: string) {
  try {
    await navigator.clipboard.writeText(text);
    showToast({ title: `Copied ${what}` });
  } catch {
    showToast({
      title: `Couldn't copy ${what}`,
      description: "The browser refused clipboard access.",
    });
  }
}

function FilterApplies({ filteredBy }: { filteredBy: FilterDimension[] }) {
  const { filters } = useInspectFilters();
  const active = activeDimensions(filters);
  const applied = active.filter((dimension) => filteredBy.includes(dimension));
  const ignored = active.filter((dimension) => !filteredBy.includes(dimension));
  const names = (list: FilterDimension[]) =>
    list.map((dimension) => FILTER_DIMENSION_DESCRIPTIONS[dimension]).join(" and ");
  return (
    <span className="text-surface-400 text-[11px]">
      {active.length === 0
        ? "No page filters are set."
        : [
            applied.length > 0 ? `Filtered by ${names(applied)}.` : "",
            ignored.length > 0 ? `Not filtered by ${names(ignored)}.` : "",
          ]
            .filter(Boolean)
            .join(" ")}
    </span>
  );
}

function TablePanel({
  data,
  rows,
  sort,
  onSort,
  filteredBy,
  filter,
  onFilter,
  page,
  onPage,
}: {
  data: ElementData;
  rows: ElementDataCell[][];
  sort: DataSort;
  onSort: (column: number) => void;
  filteredBy: FilterDimension[];
  filter: string;
  onFilter: (text: string) => void;
  page: number;
  onPage: (page: number) => void;
}) {
  const shown = pageOf(rows, page);
  return (
    <>
      <div className="border-surface-700 flex h-8 shrink-0 items-center justify-between gap-3 border-b px-3">
        <FilterApplies filteredBy={filteredBy} />
        <div className="flex items-center gap-3">
          {shown.pages > 1 && (
            <div className="text-surface-400 flex items-center gap-1 text-[11px]">
              <button
                type="button"
                aria-label="Previous page"
                disabled={shown.page === 0}
                onClick={() => onPage(shown.page - 1)}
                className="hover:text-surface-100 outline-none disabled:opacity-40"
              >
                <LuChevronLeft size={13} />
              </button>
              Page {shown.page + 1} of {shown.pages}
              <button
                type="button"
                aria-label="Next page"
                disabled={shown.page === shown.pages - 1}
                onClick={() => onPage(shown.page + 1)}
                className="hover:text-surface-100 outline-none disabled:opacity-40"
              >
                <LuChevronRight size={13} />
              </button>
            </div>
          )}
          <input
            type="search"
            value={filter}
            onChange={(event) => onFilter(event.target.value)}
            placeholder="Filter rows"
            aria-label="Filter rows"
            className="bg-surface-900 border-surface-600 text-surface-100 placeholder:text-surface-500 focus:border-accent-500 h-6 w-40 rounded border px-2 text-[11px] outline-none"
          />
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-auto overscroll-contain text-[12px]">
        {rows.length === 0 ? (
          <div className="text-surface-400 flex h-full items-center justify-center">
            {data.rows.length === 0 ? "No data for the current filters." : "No rows match."}
          </div>
        ) : (
          <table className="w-full border-collapse">
            <thead className="bg-surface-800 text-surface-400 sticky top-0 z-10 text-left">
              <tr>
                {data.columns.map((column, index) => (
                  <th
                    key={column}
                    aria-sort={
                      sort?.column === index
                        ? sort.direction === "asc"
                          ? "ascending"
                          : "descending"
                        : undefined
                    }
                    className={`border-surface-600 border-b p-0 font-medium whitespace-nowrap ${index === 0 ? "bg-surface-800 sticky left-0" : ""}`}
                  >
                    <button
                      type="button"
                      onClick={() => onSort(index)}
                      className={`hover:text-surface-100 flex w-full items-center gap-1 px-3 py-1.5 outline-none ${index === 0 ? "" : "justify-end"} ${sort?.column === index ? "text-surface-100" : ""}`}
                    >
                      {column}
                      {sort?.column === index &&
                        (sort.direction === "asc" ? (
                          <LuArrowUp size={11} />
                        ) : (
                          <LuArrowDown size={11} />
                        ))}
                    </button>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {shown.rows.map((row, rowIndex) => (
                <tr key={rowIndex} className="text-surface-200 hover:bg-surface-700/40">
                  {row.map((cell, columnIndex) => (
                    <td
                      key={columnIndex}
                      className={`border-surface-700/60 border-b px-3 py-1 whitespace-nowrap ${columnIndex === 0 ? "bg-surface-800 text-surface-100 sticky left-0 font-mono" : "text-right tabular-nums"}`}
                    >
                      {formatDataCell(cell)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </>
  );
}

function QueryBlock({ query, run }: { query: CustomQuery; run: { id: string; label: string } }) {
  const { sql, error } = useReproducingSql(query, run.id);
  return (
    <div className="flex flex-col gap-1">
      <div className="text-surface-400 flex items-center justify-between text-[11px]">
        <span>{run.label}</span>
        {sql !== undefined && (
          <button
            type="button"
            onClick={() => void copy(sql, "the query")}
            className="hover:text-surface-100 flex items-center gap-1 outline-none"
          >
            <LuCopy size={11} />
            Copy query
          </button>
        )}
      </div>
      <pre className="bg-surface-900 text-surface-200 border-surface-700 overflow-x-auto rounded border p-2 font-mono text-[11px] whitespace-pre-wrap">
        {error ?? sql ?? "Loading…"}
      </pre>
    </div>
  );
}

function QueryPanel({ source }: { source: ElementDataSource }) {
  return (
    <div className="min-h-0 flex-1 space-y-3 overflow-auto p-3">
      {source.query === null ? (
        <div className="text-surface-400 text-[12px]">This element doesn't run a query.</div>
      ) : (
        <>
          <div className="text-surface-400 text-[11px]">
            Run this against the results to reproduce the table. The page filters are filled in.
          </div>
          <QueryBlock query={source.query} run={source.run} />
          {source.comparison && <QueryBlock query={source.query} run={source.comparison} />}
        </>
      )}
    </div>
  );
}

const TABS = [
  { id: "table", label: "Table" },
  { id: "query", label: "Query" },
] as const;

function DataDrawerContent({
  title,
  data,
  source,
  isRefreshing,
  onClose,
}: {
  title: string;
  data: ElementData;
  source: ElementDataSource | null;
  isRefreshing: boolean;
  onClose: () => void;
}) {
  const [tab, setTab] = useState<(typeof TABS)[number]["id"]>("table");
  const [sort, setSort] = useState<DataSort>(null);
  const [filter, setFilter] = useState("");
  const [page, setPage] = useState(0);
  const rows = useMemo(() => filterAndSortRows(data.rows, filter, sort), [data, filter, sort]);
  const element = source?.element ?? title;
  const sourceLine = source
    ? `Results of ${source.run.label}${source.comparison ? `, compared with ${source.comparison.label}` : ""} · ${data.rows.length.toLocaleString()} rows`
    : `${data.rows.length.toLocaleString()} rows`;

  // Ascending, then descending, then back to the element's own order.
  const cycleSort = (column: number) => {
    setPage(0);
    setSort((current) =>
      current?.column !== column
        ? { column, direction: "asc" }
        : current.direction === "asc"
          ? { column, direction: "desc" }
          : null,
    );
  };
  const shownData = { columns: data.columns, rows };

  return (
    <>
      <div className="border-surface-600 flex shrink-0 items-start justify-between gap-3 border-b px-3 pb-1.5">
        <div className="min-w-0">
          <div className="text-surface-100 flex items-center gap-1.5 text-[12px] font-medium">
            <LuTable size={12} className="text-surface-300 shrink-0" />
            <span className="truncate" title={element}>
              Data · {element}
            </span>
          </div>
          <div className="text-surface-400 truncate text-[11px]" title={sourceLine}>
            {sourceLine}
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-3 pt-0.5">
          {tab === "table" && (
            <>
              <button
                type="button"
                disabled={isRefreshing}
                onClick={() => void copy(elementDataTsv(shownData), "the table")}
                className="text-surface-300 hover:text-surface-50 flex items-center gap-1 text-[11px] outline-none disabled:opacity-50"
              >
                <LuCopy size={12} />
                Copy
              </button>
              <button
                type="button"
                disabled={isRefreshing}
                onClick={() =>
                  download(
                    dataFileName(element, source?.run.label ?? ""),
                    elementDataCsv(shownData),
                  )
                }
                className="text-surface-300 hover:text-surface-50 flex items-center gap-1 text-[11px] outline-none disabled:opacity-50"
              >
                <LuDownload size={12} />
                CSV
              </button>
            </>
          )}
          <button
            type="button"
            onClick={onClose}
            aria-label="Close data"
            className="text-surface-400 hover:text-surface-100 outline-none"
          >
            <LuX size={14} />
          </button>
        </div>
      </div>
      <div role="tablist" className="border-surface-700 flex shrink-0 gap-4 border-b px-3">
        {TABS.map((entry) => (
          <button
            key={entry.id}
            type="button"
            role="tab"
            aria-selected={tab === entry.id}
            onClick={() => setTab(entry.id)}
            className={`-mb-px border-b-2 py-1 text-[11px] font-medium outline-none ${tab === entry.id ? "border-accent-500 text-surface-50" : "text-surface-400 hover:text-surface-100 border-transparent"}`}
          >
            {entry.label}
          </button>
        ))}
      </div>
      {tab === "table" ? (
        <TablePanel
          data={data}
          rows={rows}
          sort={sort}
          onSort={cycleSort}
          filteredBy={source?.filteredBy ?? []}
          filter={filter}
          onFilter={(text) => {
            setFilter(text);
            setPage(0);
          }}
          page={page}
          onPage={setPage}
        />
      ) : source ? (
        <QueryPanel source={source} />
      ) : null}
    </>
  );
}

// The element's "Show data" button. While its element is the one shown, it
// also renders the drawer's content.
export function ElementDataButton({
  title,
  data,
  source = null,
  loadState,
}: {
  title: string;
  /** The table behind the element; null while it loads. */
  data: ElementData | null;
  source?: ElementDataSource | null;
  loadState?: LoadState;
}) {
  const drawer = useElementDataDrawer();
  if (!drawer) return null;

  return (
    <>
      <Tooltip.Root>
        <Tooltip.Trigger
          render={
            <button
              type="button"
              onClick={drawer.toggle}
              aria-pressed={drawer.isOpen}
              aria-label={`Show data for ${title}`}
              className={`flex h-6 w-6 shrink-0 items-center justify-center rounded outline-none ${drawer.isOpen ? "bg-accent-600 text-white" : "text-surface-400 hover:bg-surface-700 hover:text-surface-50"}`}
            />
          }
        >
          <LuTable size={14} />
        </Tooltip.Trigger>
        <ElementTooltipPopup label={drawer.isOpen ? "Hide data" : "Show data"} />
      </Tooltip.Root>
      {drawer.isOpen &&
        drawer.target &&
        createPortal(
          loadState?.status === "error" ? (
            <div role="alert" className="text-danger-400 px-3 text-[12px]">
              {loadState.error}
            </div>
          ) : data && loadState?.status !== "loading" ? (
            <DataDrawerContent
              title={title}
              data={data}
              source={source}
              isRefreshing={loadState?.isRefreshing ?? false}
              onClose={drawer.close}
            />
          ) : (
            <div className="text-surface-400 px-3 text-[12px]">Loading…</div>
          ),
          drawer.target,
        )}
    </>
  );
}
