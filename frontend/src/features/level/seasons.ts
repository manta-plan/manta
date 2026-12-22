// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import type { PeriodSpan } from "./periods";
import type { TimeWindow } from "./level-store";

export const DAY_MS = 24 * 3600 * 1000;
export const HOUR_MS = 3600 * 1000;
export const MIN_HOURS = 2;

export const iso = (ms: number) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, "Z");

/** The season inside the period's span, as one window from its first to its last hour there; null when the span has none of it. */
export function seasonWindow(
  span: PeriodSpan,
  months: readonly number[],
  label: string,
): TimeWindow | null {
  const start = Date.parse(span.start);
  const end = Date.parse(span.end) + HOUR_MS;
  // Winter wraps the year: from December of the span's first year, else the span's start.
  let first: number | null = null;
  let last: number | null = null;
  for (let day = Math.floor(start / DAY_MS) * DAY_MS; day < end; day += DAY_MS) {
    if (!months.includes(new Date(day).getUTCMonth())) continue;
    first ??= Math.max(day, start);
    last = Math.min(day + DAY_MS, end);
  }
  if (first === null || last === null || last - first < MIN_HOURS * HOUR_MS) return null;
  return { start: iso(first), end: iso(last), label, months };
}

/** A stretch of a window, epoch ms, `end` exclusive. */
export interface WindowPart {
  start: number;
  end: number;
}

/** The window's unbroken stretches: one for a range, one per run of the season's months, so Winter in one year is January–February and December. */
export function windowParts(window: TimeWindow): WindowPart[] {
  const start = Date.parse(window.start);
  const end = Date.parse(window.end);
  const months = window.months;
  if (!months) return [{ start, end }];
  const parts: WindowPart[] = [];
  let open: WindowPart | null = null;
  for (let day = Math.floor(start / DAY_MS) * DAY_MS; day < end; day += DAY_MS) {
    if (!months.includes(new Date(day).getUTCMonth())) {
      open = null;
      continue;
    }
    const dayEnd = Math.min(day + DAY_MS, end);
    if (open) open.end = dayEnd;
    else parts.push((open = { start: Math.max(day, start), end: dayEnd }));
  }
  return parts;
}

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function dayLabel(ms: number, weekday: boolean) {
  const date = new Date(ms);
  const day = `${date.getUTCDate()} ${MONTHS[date.getUTCMonth()]}`;
  return weekday ? `${WEEKDAYS[date.getUTCDay()]} ${day}` : day;
}

/** "Mon 7 Jan – Sun 13 Jan" for [start, end); the weekday left out when `weekday` is false. */
export function rangeLabel(start: number, end: number, weekday = true) {
  const last = end - HOUR_MS;
  return Math.floor(start / DAY_MS) === Math.floor(last / DAY_MS)
    ? dayLabel(start, weekday)
    : `${dayLabel(start, weekday)} – ${dayLabel(last, weekday)}`;
}

/** Names every stretch of the window: "Mon 7 Jan – Sun 13 Jan" for one, "1 Jan – 28 Feb, 1 Dec – 31 Dec" for several. */
export function windowLabel(window: TimeWindow) {
  const parts = windowParts(window);
  if (parts.length === 1) return rangeLabel(parts[0].start, parts[0].end);
  return parts.map((part) => rangeLabel(part.start, part.end, false)).join(", ");
}
