// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import type { Theme } from "../../../home/store";
import type { ProjectStoreSet, BasemapId, CursorPosition, ToolId, ViewState } from "../types";

export function createMapToolSlice(set: ProjectStoreSet, theme: Theme) {
  const basemap: BasemapId = theme === "light" ? "vector-light" : "vector-dark";
  return {
    activeTool: "select" as ToolId,
    setActiveTool: (tool: ToolId) => set({ activeTool: tool }),

    basemap,
    setBasemap: (basemap: BasemapId) => set({ basemap }),

    viewState: {
      longitude: 4.5,
      latitude: 50.6,
      zoom: 7.7,
      bearing: 0,
      pitch: 0,
    } satisfies ViewState,
    setViewState: (v: ViewState) => set({ viewState: v }),
    mapFocus: null,
    focusMap: (points: [number, number][]) => set({ mapFocus: { points, at: Date.now() } }),

    cursorPosition: null,
    setCursorPosition: (c: CursorPosition | null) => set({ cursorPosition: c }),
  };
}
