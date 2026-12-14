// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { useProjectStore } from "../../../project/store/project-store";
import { LINE } from "./graph-parts";

/** A carrier's colour and name, from the record. */
export function useCarrierLook() {
  const carriers = useProjectStore((s) => s.record?.carriers);
  return {
    color: (carrier: string | null) => (carrier && carriers?.[carrier]?.color) || LINE,
    name: (carrier: string | null) =>
      carrier ? carriers?.[carrier]?.niceName || carrier : "no carrier",
  };
}

export function labelLines(label: string, max: number): string[] {
  if (!Number.isInteger(max) || max < 1)
    throw new RangeError("Label width must be a positive integer");
  const chars = Array.from(label);
  const lines: string[] = [];
  let start = 0;
  while (chars.length - start > max) {
    const row = chars.slice(start, start + max);
    const boundary = Math.max(row.lastIndexOf("/"), row.lastIndexOf(" "));
    const count = boundary >= max / 2 ? boundary + 1 : max;
    lines.push(row.slice(0, count).join(""));
    start += count;
  }
  lines.push(chars.slice(start).join(""));
  return lines;
}

export type ViewBox = [number, number, number, number];

export function graphViewBox(
  width: number,
  height: number,
  bounds: Pick<DOMRect, "x" | "y" | "width" | "height">,
): ViewBox {
  const padding = 10;
  const left = Math.min(0, bounds.x - padding);
  const top = Math.min(0, bounds.y - padding);
  const right = Math.max(width, bounds.x + bounds.width + padding);
  const bottom = Math.max(height, bounds.y + bounds.height + padding);
  return [left, top, right - left, bottom - top];
}
