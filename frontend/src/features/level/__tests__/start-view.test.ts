// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { afterEach, describe, expect, it, vi } from "vitest";
import { ALL_ENTITIES, levelPageId, type Level } from "../level";
import { useLevelStore } from "../level-store";
import { isAtStart, returnToStart } from "../start-view";

afterEach(() => {
  useLevelStore.getState().resetForProject();
});

const locationA: Level = { kind: "location", location: "A" };

function narrowLocationA() {
  const store = useLevelStore.getState();
  store.setSelectedLocations(["A", "B"]);
  store.setCrossFilter(levelPageId(locationA), { kind: "component", ctype: "Generator" });
  store.setColumnFilter("p_nom", { kind: "range", min: 1, max: null });
  store.setColumnSort({ column: "p_nom", direction: "desc" });
}

describe("returnToStart", () => {
  it("opens All entities and clears the selection, filters and sort, framing the whole record", () => {
    narrowLocationA();
    const openPage = vi.fn();
    const focusMap = vi.fn();
    returnToStart(locationA, openPage, focusMap);
    const state = useLevelStore.getState();
    expect(openPage, "opens All entities").toHaveBeenCalledExactlyOnceWith(null);
    expect(state.selectedLocations, "the multi-selection goes").toEqual([]);
    expect(state.crossFilter, "the cross-tree filter goes").toBeNull();
    expect(state.columnFilters, "the column filters go").toEqual({});
    expect(state.columnSort, "the sort goes").toBeNull();
    expect(focusMap, "the map frames the whole record").toHaveBeenCalledOnce();
    expect(isAtStart(ALL_ENTITIES, state), "the next page is the start view").toBe(true);
  });

  it("clears a selection on All entities without a page change", () => {
    useLevelStore.getState().setSelectedLocations(["A"]);
    const openPage = vi.fn();
    const focusMap = vi.fn();
    returnToStart(ALL_ENTITIES, openPage, focusMap);
    expect(useLevelStore.getState().selectedLocations).toEqual([]);
    expect(openPage, "All entities is already open").not.toHaveBeenCalled();
    expect(focusMap, "the map frames the whole record").toHaveBeenCalledOnce();
  });

  it("does nothing at the start view", () => {
    const openPage = vi.fn();
    const focusMap = vi.fn();
    returnToStart(ALL_ENTITIES, openPage, focusMap);
    expect(openPage).not.toHaveBeenCalled();
    expect(focusMap, "the map keeps its view").not.toHaveBeenCalled();
  });
});

describe("isAtStart", () => {
  it("needs All entities with nothing selected, filtered, sorted, focused or picked", () => {
    const clean = useLevelStore.getState();
    expect(isAtStart(ALL_ENTITIES, clean)).toBe(true);
    expect(isAtStart(locationA, clean), "a level is a highlight").toBe(false);
    expect(isAtStart({ kind: "all-locations" }, clean), "All locations is not the start").toBe(
      false,
    );
    expect(isAtStart(ALL_ENTITIES, { ...clean, selectedLocations: ["A"] })).toBe(false);
    expect(
      isAtStart(ALL_ENTITIES, { ...clean, columnSort: { column: "x", direction: "asc" } }),
    ).toBe(false);
    expect(isAtStart(ALL_ENTITIES, { ...clean, mapFocus: { kind: "entity", entity: "e" } })).toBe(
      false,
    );
  });
});
