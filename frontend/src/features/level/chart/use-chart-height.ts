// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { createContext, useContext, useEffect, useState } from "react";
import { useInFullscreen } from "../fullscreen/fullscreen-context";

// A chart's height: fitted so a full-size chart (240px) fills the space under
// the drawer's bar, others in proportion (stacked plots of several units
// still share it), never below a readable minimum. On the page the space is
// the drawer's scrolling body; full screen, the dialog's.

const FULL = 240;
/** The smallest a full-size chart gets; below it the drawer's body scrolls. */
export const MIN_PLOT = 160;
/** The caption above a plot in the drawer's body: `pt-2` and an 11px line at 1.5. */
export const PLOT_CHROME = 25;
/**
 * The chart section's smallest height: its top border (1), the drawer's bar
 * (`min-h-11`, 44), `MIN_PLOT`, `PLOT_CHROME`, the hint (`pt-1` and its line,
 * 20.5) and the frame's `pb-2` (8), 258.5, rounded up to 260. The section's `min-h-[260px]`
 * in `level-page.tsx` is this value.
 */
export const MIN_DRAWER = 260;
/** The dialog is 92vh tall; this much of it is the bar, caption and hint. */
const CHROME = 150;

function dialogSpace() {
  return Math.round(window.innerHeight * 0.92 - CHROME);
}

/** `height` scaled so a full-size chart takes `space`, never below `MIN_PLOT` in proportion; as given without space. */
export function fittedHeight(height: number, space: number | null): number {
  if (space === null || space <= 0) return height;
  return Math.max(Math.round((MIN_PLOT * height) / FULL), Math.round((space * height) / FULL));
}

/**
 * The space a full-size chart may take in the drawer's body of `height`
 * whose `overflow-y` is `overflowY`. None when the body doesn't scroll
 * (below 860px wide): its height is then its content's, so fitting the
 * charts to it would grow them without end.
 */
export function bodySpace(height: number, overflowY: string): number | null {
  return overflowY === "visible" ? null : height - PLOT_CHROME;
}

/** The space a full-size chart may take on the level page, from the drawer's body; none off the page. */
export const ChartSpaceContext = createContext<number | null>(null);

/** The series table's `my-2`. */
const TABLE_MARGIN = 16;

/**
 * The height a table starts from in `space`: the space less its margin, not
 * scaled as a chart is, never below `MIN_PLOT`; `fallback` without space. It
 * never exceeds a space that holds `MIN_PLOT`, so the table fits the drawer's
 * body and only the table scrolls.
 */
export function tableHeight(space: number | null, fallback: number): number {
  if (space === null || space <= 0) return fallback;
  return Math.max(MIN_PLOT, space - TABLE_MARGIN);
}

/** The space a full-size chart may take: the dialog's in full screen, else the drawer body's; none before it is measured or when it doesn't scroll. */
function useChartSpace(): number | null {
  const inDialog = useInFullscreen();
  const pageSpace = useContext(ChartSpaceContext);
  const [space, setSpace] = useState(dialogSpace);
  useEffect(() => {
    if (!inDialog) return;
    const onResize = () => setSpace(dialogSpace());
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [inDialog]);
  return inDialog ? space : pageSpace;
}

export function useChartHeight(height: number): number {
  return fittedHeight(height, useChartSpace());
}

export function useTableHeight(fallback: number): number {
  return tableHeight(useChartSpace(), fallback);
}
