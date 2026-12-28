// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { Popover } from "@base-ui/react/popover";
import { LuColumns3 } from "react-icons/lu";
import type { TableColumn } from "./columns";

export function ResultBadge() {
  return (
    <span className="bg-accent-600 shrink-0 rounded px-1.5 py-0.5 text-[10px] font-medium text-white">
      Result
    </span>
  );
}

export function ColumnPicker({
  columns,
  hidden,
  onChange,
  fixed = [],
}: {
  columns: Pick<TableColumn<unknown>, "header" | "source">[];
  hidden: Set<string>;
  onChange: (hidden: string[]) => void;
  fixed?: string[];
}) {
  const headers = columns.map((column) => column.header);
  const isHidden = (header: string) => !fixed.includes(header) && hidden.has(header);
  const hiddenHere = headers.filter(isHidden);
  const shown =
    fixed.length === 0 && hiddenHere.length === headers.length
      ? headers.length
      : headers.length - hiddenHere.length;
  const toggle = (header: string) =>
    onChange(
      hidden.has(header) ? [...hidden].filter((item) => item !== header) : [...hidden, header],
    );
  return (
    <Popover.Root>
      <Popover.Trigger
        aria-label="Choose columns"
        title={hiddenHere.length ? `Columns (${hiddenHere.length} hidden)` : "Columns"}
        className={`focus-visible:border-accent-500 data-[popup-open]:border-accent-500 flex h-7 w-7 shrink-0 items-center justify-center rounded border outline-none ${
          hiddenHere.length
            ? "border-accent-500 text-accent-300"
            : "border-surface-600 text-surface-300 hover:border-surface-500 hover:text-surface-100"
        }`}
      >
        <LuColumns3 size={14} />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner className="z-50 outline-none" side="bottom" align="end" sideOffset={6}>
          <Popover.Popup
            aria-label="Columns"
            className="border-surface-600 bg-surface-800 text-surface-100 flex max-h-[min(28rem,var(--available-height))] w-72 flex-col rounded-md border text-[12px] shadow-2xl shadow-black/50 outline-none"
          >
            <div className="border-surface-600/60 text-surface-400 shrink-0 border-b px-3 py-2 text-[10px] font-medium tracking-wide uppercase">
              Columns · {shown} of {headers.length} shown
            </div>
            <ul className="min-h-0 flex-1 overflow-auto py-1" aria-label="Columns">
              {columns.map(({ header, source }) => (
                <li key={header}>
                  <label
                    className={`flex items-center gap-2 px-3 py-1 ${fixed.includes(header) ? "cursor-default" : "hover:bg-surface-700/60 cursor-pointer"}`}
                  >
                    <input
                      type="checkbox"
                      disabled={fixed.includes(header)}
                      checked={!isHidden(header)}
                      onChange={() => toggle(header)}
                      className="accent-accent-600"
                    />
                    <span className="min-w-0 flex-1 truncate">{header}</span>
                    {source === "result" && <ResultBadge />}
                  </label>
                </li>
              ))}
            </ul>
            <div className="border-surface-600/60 flex shrink-0 items-center justify-between gap-2 border-t px-3 py-1.5">
              <button
                type="button"
                disabled={hiddenHere.length === 0}
                onClick={() => onChange([...hidden].filter((item) => !headers.includes(item)))}
                className="text-accent-300 focus-visible:ring-accent-500 disabled:text-surface-500 rounded px-1 text-[11px] outline-none hover:underline focus-visible:ring-1 disabled:no-underline"
              >
                Show all
              </button>
              <span className="text-surface-500 text-[11px]">
                {fixed.length
                  ? `${new Intl.ListFormat("en").format(fixed)} ${fixed.length === 1 ? "stays" : "stay"} visible`
                  : "Hidden columns keep their filters"}
              </span>
            </div>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}
