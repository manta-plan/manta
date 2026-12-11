// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { useRef, type KeyboardEvent, type PointerEvent } from "react";
import {
  fractionOf,
  moveHandle,
  nearestHandle,
  valueAfterKey,
  valueAtFraction,
  type Handle,
  type Range,
} from "../lib/range-slider";

const HANDLE_NAMES = ["start", "end"] as const;

/**
 * One track with two handles, for picking a first and a last value. Each
 * handle is a slider of its own: it takes focus, moves with the arrow, Page
 * Up, Page Down, Home and End keys, and drags with a pointer; a click on the
 * track moves the nearer handle.
 */
export function RangeSlider({
  value,
  min,
  max,
  step = 1,
  pageStep = 7,
  label,
  formatValue = String,
  onChange,
}: {
  value: Range;
  min: number;
  max: number;
  step?: number;
  /** How far Page Up and Page Down move a handle. */
  pageStep?: number;
  label: string;
  /** A value as people read it, for screen readers. */
  formatValue?: (value: number) => string;
  onChange: (range: Range) => void;
}) {
  const trackRef = useRef<HTMLDivElement>(null);
  const [from, to] = value;

  const valueAt = (clientX: number) => {
    const rect = trackRef.current?.getBoundingClientRect();
    if (!rect || rect.width === 0) return null;
    return valueAtFraction((clientX - rect.left) / rect.width, min, max, step);
  };
  const dragHandle = (handle: Handle) => (event: PointerEvent<HTMLDivElement>) => {
    if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
    const next = valueAt(event.clientX);
    if (next !== null) onChange(moveHandle(value, handle, next));
  };
  const keyHandle = (handle: Handle) => (event: KeyboardEvent<HTMLDivElement>) => {
    const next = valueAfterKey(event.key, value[handle], { min, max, step, pageStep });
    if (next === null) return;
    event.preventDefault();
    onChange(moveHandle(value, handle, next));
  };

  return (
    <div
      ref={trackRef}
      onPointerDown={(event) => {
        if ((event.target as HTMLElement).closest("[role=slider]")) return;
        const next = valueAt(event.clientX);
        if (next === null) return;
        const handle = nearestHandle(value, next);
        onChange(moveHandle(value, handle, next));
        event.currentTarget
          .querySelector<HTMLElement>(`[data-handle="${handle}"]`)
          ?.focus({ preventScroll: true });
      }}
      className="relative h-6 min-w-0 flex-1 cursor-pointer touch-none select-none"
    >
      <div className="bg-surface-700 absolute inset-x-0 top-1/2 h-1 -translate-y-1/2 rounded-full">
        <div
          className="bg-accent-500 absolute inset-y-0 rounded-full"
          style={{
            left: `${100 * fractionOf(from, min, max)}%`,
            right: `${100 * (1 - fractionOf(to, min, max))}%`,
          }}
        />
      </div>
      {([0, 1] as const).map((handle) => (
        <div
          key={handle}
          role="slider"
          tabIndex={0}
          data-handle={handle}
          aria-label={`${label}, ${HANDLE_NAMES[handle]}`}
          aria-orientation="horizontal"
          aria-valuemin={handle === 0 ? min : from}
          aria-valuemax={handle === 0 ? to : max}
          aria-valuenow={value[handle]}
          aria-valuetext={formatValue(value[handle])}
          onKeyDown={keyHandle(handle)}
          onPointerDown={(event) => {
            event.preventDefault();
            event.currentTarget.focus({ preventScroll: true });
            event.currentTarget.setPointerCapture(event.pointerId);
          }}
          onPointerMove={dragHandle(handle)}
          style={{ left: `${100 * fractionOf(value[handle], min, max)}%` }}
          className="border-accent-500 bg-surface-50 focus-visible:ring-accent-400 absolute top-1/2 z-10 h-4 w-4 -translate-x-1/2 -translate-y-1/2 cursor-grab touch-none rounded-full border-2 outline-none focus-visible:ring-2 active:cursor-grabbing"
        />
      ))}
    </div>
  );
}
