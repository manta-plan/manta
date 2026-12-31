// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { useState } from "react";
import { Popover } from "@base-ui/react/popover";
import { LuClock3, LuX } from "react-icons/lu";
import { useLevelStore, type TimeWindow } from "./level-store";
import { loadSnapshotWindows, usePeriods } from "./periods";
import { useShownData } from "../project/lib/record-data";
import { HOUR_MS, MIN_HOURS, iso, rangeLabel, windowLabel } from "./seasons";

/** For a datetime-local input (UTC shown as is). */
const inputValue = (ms: number) => new Date(ms).toISOString().slice(0, 16);
const fromInput = (value: string) => Date.parse(`${value}:00Z`);

export function TimeWindowButton() {
  const { span } = usePeriods();
  const timeWindow = useLevelStore((s) => s.timeWindow);
  const setTimeWindow = useLevelStore((s) => s.setTimeWindow);
  const [open, setOpen] = useState(false);
  const suggestions = useShownData(
    "snapshot-windows",
    open && span ? [span.period, span.snapshots] : null,
    (handle) => loadSnapshotWindows(handle, span!),
    { keepPreviousData: false },
  );
  if (!span) return null;
  const spanStart = Date.parse(span.start);
  const spanEnd = Date.parse(span.end) + HOUR_MS;
  const label = timeWindow?.label ?? rangeLabel(spanStart, spanEnd);
  return (
    <div className="flex items-center">
      <Popover.Root open={open} onOpenChange={setOpen}>
        <Popover.Trigger
          title="Time window"
          className={`focus-visible:border-accent-500 flex h-8 items-center gap-1.5 border px-2.5 text-[12px] outline-none ${
            timeWindow
              ? "border-accent-500/60 bg-accent-600/20 text-accent-300 rounded-l-md"
              : "border-surface-600 bg-surface-900 text-surface-300 hover:text-surface-100 rounded-md"
          }`}
        >
          <LuClock3 size={13} />
          {label}
        </Popover.Trigger>
        <Popover.Portal>
          <Popover.Positioner
            className="z-50 outline-none"
            side="bottom"
            align="start"
            sideOffset={6}
          >
            <Popover.Popup className="border-surface-600 bg-surface-800 text-surface-100 flex max-h-[var(--available-height)] w-72 flex-col gap-1 overflow-y-auto rounded-md border p-2 text-[12px] shadow-2xl shadow-black/50 outline-none">
              <WindowOption
                label="Full span"
                detail={rangeLabel(spanStart, spanEnd)}
                active={!timeWindow}
                onSelect={() => (setTimeWindow(null), setOpen(false))}
              />
              <div className="text-surface-400 px-2 pt-2 pb-0.5 text-[10px] font-medium tracking-wide uppercase">
                Model snapshots
              </div>
              {suggestions.status === "loading" ? (
                <p className="px-2 py-1">Reading snapshots…</p>
              ) : suggestions.status === "error" ? (
                <div role="alert" className="px-2 py-1 break-words">
                  {suggestions.error}{" "}
                  <button
                    type="button"
                    className="text-accent-300 underline"
                    onClick={suggestions.retry}
                  >
                    Retry
                  </button>
                </div>
              ) : suggestions.data.length === 0 ? (
                <p className="text-surface-400 px-2 py-1">
                  Too few snapshots to split this period.
                </p>
              ) : (
                suggestions.data.map((window) => (
                  <WindowOption
                    key={window.start}
                    label={window.label}
                    detail={windowLabel(window)}
                    active={
                      timeWindow?.start === window.start &&
                      timeWindow.end === window.end &&
                      !timeWindow.months
                    }
                    onSelect={() => (setTimeWindow(window), setOpen(false))}
                  />
                ))
              )}
              <CustomRange
                spanStart={spanStart}
                spanEnd={spanEnd}
                current={timeWindow}
                onApply={(window) => (setTimeWindow(window), setOpen(false))}
              />
              <p className="text-surface-500 px-2 pt-1 text-[10px] leading-snug">
                The window slices every time series, and figures summed over hours are scaled to a
                year.
              </p>
            </Popover.Popup>
          </Popover.Positioner>
        </Popover.Portal>
      </Popover.Root>
      {timeWindow && (
        <button
          type="button"
          aria-label="Reset to the full span"
          title="Reset to the full span"
          onClick={() => setTimeWindow(null)}
          className="border-accent-500/60 bg-accent-600/20 text-accent-300 hover:text-surface-50 focus-visible:border-accent-500 flex h-8 w-8 items-center justify-center rounded-r-md border border-l-0 outline-none"
        >
          <LuX size={11} />
        </button>
      )}
    </div>
  );
}

function WindowOption({
  label,
  detail,
  active,
  onSelect,
}: {
  label: string;
  detail: string;
  active: boolean;
  onSelect: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onSelect}
      className={`hover:bg-surface-700 focus-visible:bg-surface-700 flex items-center justify-between gap-3 rounded px-2 py-1.5 text-left outline-none ${active ? "text-accent-300" : ""}`}
    >
      <span className="font-medium">{label}</span>
      <span className="text-surface-400 text-right text-[11px]">{detail}</span>
    </button>
  );
}

function CustomRange({
  spanStart,
  spanEnd,
  current,
  onApply,
}: {
  spanStart: number;
  spanEnd: number;
  current: TimeWindow | null;
  onApply: (window: TimeWindow) => void;
}) {
  const [from, setFrom] = useState(() =>
    inputValue(current ? Date.parse(current.start) : spanStart),
  );
  const [to, setTo] = useState(() => inputValue(current ? Date.parse(current.end) : spanEnd));
  const start = Math.max(spanStart, fromInput(from));
  const end = Math.min(spanEnd, fromInput(to));
  const valid =
    Number.isFinite(start) && Number.isFinite(end) && end - start >= MIN_HOURS * HOUR_MS;
  const inputClass =
    "h-7 w-full rounded border border-surface-600 bg-surface-950 px-1.5 text-[11px] text-surface-100 outline-none focus:border-accent-500 [color-scheme:dark]";
  return (
    <div className="border-surface-700 mt-1 flex flex-col gap-1.5 border-t px-2 pt-2">
      <div className="text-surface-500 text-[10px] font-medium tracking-wide uppercase">
        Custom range
      </div>
      <label className="text-surface-400 flex items-center gap-2 text-[11px]">
        <span className="w-8">From</span>
        <input
          type="datetime-local"
          step={3600}
          value={from}
          min={inputValue(spanStart)}
          max={inputValue(spanEnd)}
          onChange={(event) => setFrom(event.target.value)}
          className={inputClass}
        />
      </label>
      <label className="text-surface-400 flex items-center gap-2 text-[11px]">
        <span className="w-8">To</span>
        <input
          type="datetime-local"
          step={3600}
          value={to}
          min={inputValue(spanStart)}
          max={inputValue(spanEnd)}
          onChange={(event) => setTo(event.target.value)}
          className={inputClass}
        />
      </label>
      <button
        type="button"
        disabled={!valid}
        onClick={() => onApply({ start: iso(start), end: iso(end), label: rangeLabel(start, end) })}
        className="bg-accent-600 hover:bg-accent-500 focus-visible:ring-accent-300 h-7 self-end rounded px-3 text-[11px] font-medium text-white outline-none focus-visible:ring-1 disabled:opacity-40"
      >
        Apply
      </button>
      {!valid && (
        <span className="text-surface-500 text-[10px]">
          At least {MIN_HOURS} hours, inside the period.
        </span>
      )}
    </div>
  );
}
