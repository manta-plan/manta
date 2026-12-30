// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import type { ReactNode } from "react";
import { LuBoxes, LuFilter, LuMap, LuMapPin, LuX } from "react-icons/lu";
import { useProjectStore } from "../../project/store/project-store";
import { crossFilterLabel } from "../level-pick";
import { NO_SELECTION, useLevelStore } from "../level-store";
import { FullscreenButton } from "../fullscreen/fullscreen-button";
import { useInFullscreen } from "../fullscreen/fullscreen-context";

// The bar over the table: its title, what narrows it (a pick from the other
// tree, locations picked on the map, column filters; each chip clears its
// own), the column picker and
// the full screen button, the column picker and the "Map & Graph" toggle
// (not in the full screen dialog).

const chip =
  "flex h-6 shrink-0 items-center gap-1 rounded-full border border-accent-500 bg-accent-600/15 px-2 text-[11px] text-accent-200 outline-none hover:bg-accent-600/25 focus-visible:ring-1 focus-visible:ring-accent-500";

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** The map selection chip's text: "2 locations, 1 line". */
function selectionLabel(locations: number, lines: number): string {
  const parts: string[] = [];
  if (locations > 0) parts.push(plural(locations, "location", "locations"));
  if (lines > 0) parts.push(plural(lines, "line", "lines"));
  return parts.join(", ");
}

export function TableBar({
  title,
  rowCountLabel,
  picker,
  filterCount = 0,
  children,
}: {
  title: string;
  rowCountLabel?: string;
  picker?: ReactNode;
  filterCount?: number;
  /** More controls before the picker (the entity's "Filter attributes"). */ children?: ReactNode;
}) {
  const locations = useLevelStore((s) => s.selectedLocations);
  const lines = useLevelStore((s) => s.selectedLines);
  const setSelection = useLevelStore((s) => s.setSelection);
  const filters = useLevelStore((s) => s.columnFilters);
  const setFilter = useLevelStore((s) => s.setColumnFilter);
  const isSideOpen = useLevelStore((s) => s.isMapGraphOpen);
  const setSideOpen = useLevelStore((s) => s.setMapGraphOpen);
  const inDialog = useInFullscreen();
  return (
    <div className="border-surface-700 flex min-h-10 shrink-0 flex-wrap items-center gap-2 border-b px-3 py-1">
      <h2 className="text-surface-100 shrink-0 text-[12px] font-medium">{title}</h2>
      {rowCountLabel && (
        <span
          role="status"
          title={rowCountLabel}
          className="text-surface-200 truncate text-[12px] tabular-nums"
        >
          | {rowCountLabel}
        </span>
      )}
      <CrossFilterChip />
      {(locations.length > 0 || lines.length > 0) && (
        <button
          type="button"
          onClick={() => setSelection(NO_SELECTION)}
          title={`Showing ${[...locations, ...lines].join(", ")}. Clear the map selection`}
          className={chip}
        >
          <LuMapPin size={11} />
          {selectionLabel(locations.length, lines.length)}
          <LuX size={11} />
        </button>
      )}
      {filterCount > 0 && (
        <button
          type="button"
          onClick={() => Object.keys(filters).forEach((key) => setFilter(key, null))}
          title="Remove all column filters"
          className={chip}
        >
          <LuFilter size={11} />
          {filterCount} column {filterCount === 1 ? "filter" : "filters"}
          <LuX size={11} />
        </button>
      )}
      <span className="min-w-0 flex-1" />
      {children}
      <FullscreenButton block="table" />
      {picker}
      {!inDialog && (
        <button
          type="button"
          aria-pressed={isSideOpen}
          onClick={() => setSideOpen(!isSideOpen)}
          title={isSideOpen ? "Hide Map & Graph" : "Show Map & Graph"}
          className={`focus-visible:border-accent-500 flex h-7 shrink-0 items-center gap-1.5 rounded border px-2 text-[12px] outline-none ${
            isSideOpen
              ? "border-accent-500 bg-accent-600/15 text-accent-200"
              : "border-surface-600 text-surface-300 hover:border-surface-500 hover:text-surface-100"
          }`}
        >
          <LuMap size={13} />
          Map &amp; Graph
        </button>
      )}
    </div>
  );
}

/** The pick from the other tree that narrows the page ("Generator" at a location); × removes it. */
function CrossFilterChip() {
  const crossFilter = useLevelStore((s) => s.crossFilter);
  const setCrossFilter = useLevelStore((s) => s.setCrossFilter);
  const carriers = useProjectStore((s) => s.record?.carriers);
  if (!crossFilter) return null;
  const { filter, context } = crossFilter;
  const label = crossFilterLabel(filter, (carrier) => carriers?.[carrier]?.niceName || carrier);
  const Icon = filter.kind === "location" || filter.kind === "bus" ? LuMapPin : LuBoxes;
  return (
    <button
      type="button"
      onClick={() => setCrossFilter(context, null)}
      aria-label={`Remove the filter: ${label}`}
      title={`Showing only ${label}. Remove this filter`}
      className={`${chip} max-w-56`}
    >
      <Icon size={11} className="shrink-0" aria-hidden />
      <span className="truncate">{label}</span>
      <LuX size={11} className="shrink-0" aria-hidden />
    </button>
  );
}
