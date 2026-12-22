// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import {
  clampColumns,
  describeSize,
  moveItem,
  placeItem,
  itemColumns,
  itemHeight,
  itemScrollDelta,
  GRID_GAP_PX,
  nextWidth,
  snapHeight,
} from "../dashboard-layout";
import { newNoteItem, presetItem } from "../element-sets";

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

  it("defaults a single-number built-in element to a third of the width", () => {
    expect(itemColumns(presetItem("renewable-share-last-period")), "a number is a third").toBe(4);
    expect(itemColumns(presetItem("capacity-per-period")), "a chart is the full width").toBe(12);
    expect(itemColumns({ ...presetItem("total-cost"), cols: 6 }), "its own width wins").toBe(6);
    expect(itemColumns(presetItem("not-an-element")), "an unknown element is the full width").toBe(
      12,
    );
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

describe("scrolling to a new element", () => {
  const pane = { top: 200, bottom: 900 };

  it("brings a distant chart and its editor into the dashboard pane", () => {
    const chart = { top: 3463, bottom: 4007 };
    const delta = itemScrollDelta(pane, chart);
    expect(chart.bottom - delta).toBe(pane.bottom - GRID_GAP_PX);
    expect(chart.top - delta).toBeGreaterThan(pane.top);
  });

  it("reveals a new filter above the current position", () => {
    const filter = { top: -2800, bottom: -2400 };
    expect(filter.top - itemScrollDelta(pane, filter)).toBe(pane.top + GRID_GAP_PX);
  });

  it("keeps the start of an editor visible when it is taller than the pane", () => {
    const editor = { top: 1300, bottom: 2100 };
    expect(editor.top - itemScrollDelta(pane, editor)).toBe(pane.top + GRID_GAP_PX);
  });

  it("leaves a visible insertion in place", () => {
    expect(itemScrollDelta(pane, { top: 320, bottom: 480 })).toBe(0);
  });
});

describe("placing an element by drag", () => {
  const [a, b, c] = ["a", "b", "c"].map((id) => ({ ...newNoteItem(), id }));
  const ids = (list: { id: string }[]) => list.map((item) => item.id);

  it("goes before the element it is dropped on, or last", () => {
    expect(ids(placeItem([a, b, c], "c", "a"))).toEqual(["c", "a", "b"]);
    expect(ids(placeItem([a, b, c], "a", "c"))).toEqual(["b", "a", "c"]);
    expect(ids(placeItem([a, b, c], "a", null))).toEqual(["b", "c", "a"]);
  });

  it("leaves the list as it is when the element would not move", () => {
    const list = [a, b, c];
    expect(placeItem(list, "b", "b"), "dropped on itself").toBe(list);
    expect(placeItem(list, "a", "b"), "dropped before its next neighbour").toBe(list);
    expect(placeItem(list, "c", null), "dropped last while last").toBe(list);
    expect(placeItem(list, "missing", "a"), "an unknown element").toBe(list);
    expect(placeItem(list, "a", "missing"), "an unknown target").toBe(list);
  });
});
