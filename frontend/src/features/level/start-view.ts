// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import type { Level } from "./level";
import { useLevelStore } from "./level-store";

// The start view of Build and Inspect: All entities, nothing highlighted,
// selected, filtered, sorted, focused or picked, and the map on the whole
// record. The time period and window stay: they are not a selection.

type StartState = Pick<
  ReturnType<typeof useLevelStore.getState>,
  "selectedLocations" | "crossFilter" | "columnFilters" | "columnSort" | "mapFocus" | "pickedSeries"
>;

/** Whether `level` with `state` already is the start view. */
export function isAtStart(level: Level, state: StartState): boolean {
  return (
    level.kind === "all-entities" &&
    state.selectedLocations.length === 0 &&
    state.crossFilter === null &&
    Object.keys(state.columnFilters).length === 0 &&
    state.columnSort === null &&
    state.mapFocus === null &&
    state.pickedSeries.length === 0
  );
}

/**
 * Returns the page on `level` to the start view; does nothing when it is there.
 * It clears the level's state itself rather than leave it to the page change,
 * so it works the same when All entities is already open, and frames the map
 * on the whole record the way "Zoom to Area of Interest" does.
 */
export function returnToStart(
  level: Level,
  openPage: (pageId: string | null) => void,
  focusMap: (points: [number, number][]) => void,
): void {
  const store = useLevelStore.getState();
  if (isAtStart(level, store)) return;
  store.setSelectedLocations([]);
  store.resetForLevel();
  if (level.kind !== "all-entities") openPage(null);
  focusMap([]);
}
