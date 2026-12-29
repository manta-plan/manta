// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { useRef, useState, type FocusEvent, type KeyboardEvent, type PointerEvent } from "react";
import { MAX_WIDTH } from "./use-column-widths";

const KEY_STEP = 16;
/** Pixels the pointer moves before a press counts as a drag, so a click or double-click sets no width. */
const DRAG_THRESHOLD = 3;

export interface ColumnResize {
  /** The column's set width in pixels, undefined while it is automatic. */
  width: number | undefined;
  minimum: number;
  /** A resize begins: called before the column is measured. */
  onStart: () => void;
  /** Each step of a drag or a held key. */
  onResize: (width: number) => void;
  /** Once, when the pointer or the key is released. */
  onCommit: (width: number) => void;
  onReset: () => void;
}

const measure = (handle: Element) => handle.closest("th")?.getBoundingClientRect().width ?? 0;

/** The props of a handle inside a column's `<th>` that resizes the column by pointer and by keyboard. */
export function useColumnResize({
  width,
  minimum,
  onStart,
  onResize,
  onCommit,
  onReset,
}: ColumnResize) {
  const change = useRef<{ from: number; x: number; width: number | null } | null>(null);
  const [live, setLive] = useState<number | null>(null);
  const [measured, setMeasured] = useState<number | null>(null);
  const shown = live ?? width ?? measured;

  function begin(handle: Element, x: number) {
    onStart();
    change.current = { from: measure(handle), x, width: null };
  }

  function resize(to: number) {
    if (!change.current) return;
    const next = Math.round(Math.max(minimum, Math.min(MAX_WIDTH, to)));
    change.current.width = next;
    onResize(next);
    setLive(next);
  }

  function finish() {
    const next = change.current?.width ?? null;
    change.current = null;
    setLive(null);
    if (next !== null) onCommit(next);
  }

  function reset(handle: Element) {
    change.current = null;
    setLive(null);
    onReset();
    setMeasured(measure(handle));
  }

  return {
    "aria-valuemin": minimum,
    "aria-valuemax": MAX_WIDTH,
    "aria-valuenow": shown === null ? undefined : Math.round(shown),
    "aria-valuetext": shown === null ? "Automatic width" : `${Math.round(shown)} pixels`,
    onFocus: (event: FocusEvent<HTMLElement>) => setMeasured(measure(event.currentTarget)),
    onPointerDown: (event: PointerEvent<HTMLElement>) => {
      if (event.button !== 0) return;
      event.currentTarget.setPointerCapture(event.pointerId);
      begin(event.currentTarget, event.clientX);
    },
    onPointerMove: (event: PointerEvent<HTMLElement>) => {
      const current = change.current;
      if (!current || !event.currentTarget.hasPointerCapture(event.pointerId)) return;
      const moved = event.clientX - current.x;
      if (current.width === null && Math.abs(moved) < DRAG_THRESHOLD) return;
      resize(current.from + moved);
    },
    onLostPointerCapture: finish,
    onKeyDown: (event: KeyboardEvent<HTMLElement>) => {
      if (event.altKey || event.ctrlKey || event.metaKey) return;
      if (event.key === "Enter") {
        event.preventDefault();
        reset(event.currentTarget);
        return;
      }
      if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
      event.preventDefault();
      if (!change.current) begin(event.currentTarget, 0);
      const from = change.current?.width ?? change.current?.from ?? minimum;
      resize(
        event.key === "Home"
          ? minimum
          : event.key === "End"
            ? MAX_WIDTH
            : from + (event.key === "ArrowLeft" ? -KEY_STEP : KEY_STEP),
      );
    },
    onKeyUp: finish,
    onBlur: finish,
    onDoubleClick: (event: { currentTarget: HTMLElement }) => reset(event.currentTarget),
  };
}
