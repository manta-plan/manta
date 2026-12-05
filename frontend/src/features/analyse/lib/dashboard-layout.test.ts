// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import {
  clampColumns,
  describeSize,
  moveItem,
  itemColumns,
  itemHeight,
  nextWidth,
  snapHeight,
} from "./dashboard-layout";
import { newNoteItem } from "./widget-sets";

describe("dashboard layout", () => {
  it("keeps widths within 2 to 12 columns", () => {
    expect(clampColumns(1)).toBe(2);
    expect(clampColumns(40)).toBe(12);
    expect(clampColumns(6.4)).toBe(6);
  });

  it("snaps heights to 10 px, at least 120", () => {
    expect(snapHeight(80)).toBe(120);
    expect(snapHeight(237)).toBe(240);
  });

  it("cycles the width button and wraps after the full width", () => {
    expect(nextWidth(3)).toBe(4);
    expect(nextWidth(6)).toBe(8);
    expect(nextWidth(12)).toBe(3);
    expect(nextWidth(5)).toBe(6);
  });

  it("defaults an item to the full width and its content's height", () => {
    const note = newNoteItem();
    expect(itemColumns(note), "a note spans the full width by default").toBe(12);
    expect(itemHeight(note), "a note fits its content by default").toBeNull();
    expect(itemHeight({ ...note, height: 333 })).toBe(330);
  });

  it("announces the size", () => {
    expect(describeSize(6, null)).toBe("6 of 12 columns × fit to content");
    expect(describeSize(12, 240)).toBe("12 of 12 columns × 240 px");
  });

  it("moves an item one place and stops at the ends", () => {
    const [a, b, c] = [newNoteItem(), newNoteItem(), newNoteItem()];
    const items = [a, b, c];
    expect(moveItem(items, b.id, -1)).toEqual([b, a, c]);
    expect(moveItem(items, b.id, 1)).toEqual([a, c, b]);
    expect(moveItem(items, a.id, -1), "first item cannot move earlier").toBe(items);
    expect(moveItem(items, c.id, 1), "last item cannot move later").toBe(items);
    expect(moveItem(items, "missing", 1), "unknown id changes nothing").toBe(items);
  });
});
