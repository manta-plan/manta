// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { afterEach, describe, expect, it } from "vitest";
import { SPLIT_HEIGHT_MAX, SPLIT_HEIGHT_MIN, useLevelStore } from "../level-store";

afterEach(() => {
  useLevelStore.setState(useLevelStore.getInitialState());
});

describe("chart visibility", () => {
  it("keeps the chart settings and manual split across collapse and reopen", () => {
    const { isChartOpen, setChartOpen, setChartStatistic, setSplitHeight } =
      useLevelStore.getState();
    expect(isChartOpen).toBe(true);
    setSplitHeight(315);
    setChartStatistic("Starting residual load");
    setChartOpen(false);
    expect(useLevelStore.getState().isChartOpen).toBe(false);
    setChartOpen(true);
    expect(useLevelStore.getState()).toMatchObject({
      isChartOpen: true,
      splitHeight: 315,
      chartStatistic: "Starting residual load",
    });
  });

  it("keeps the duration curve choice across statistics, levels and projects, as it keeps the statistic", () => {
    const store = useLevelStore.getState();
    expect(store.isDurationCurve, "charts start as time series").toBe(false);
    store.setDurationCurve(true);
    store.setChartStatistic("Total load");
    store.setChartAttribute("Generator · p_max_pu");
    store.resetForLevel("component:Load");
    store.resetForProject();
    expect(useLevelStore.getState()).toMatchObject({
      isDurationCurve: true,
      chartStatistic: "Total load",
    });
  });

  it("stays collapsed across levels until a series is added from the table", () => {
    const { setChartOpen, resetForLevel, togglePickedSeries } = useLevelStore.getState();
    setChartOpen(false);
    resetForLevel("component:Generator");
    expect(useLevelStore.getState().isChartOpen).toBe(false);
    const series = {
      entity: "g1",
      ctype: "Generator",
      attribute: "p_max_pu",
      bus: null,
      unit: null,
    };
    togglePickedSeries(series);
    expect(useLevelStore.getState()).toMatchObject({
      isChartOpen: true,
      chartMode: "attributes",
      pickedSeries: [series],
    });
    setChartOpen(false);
    togglePickedSeries(series);
    expect(useLevelStore.getState()).toMatchObject({ isChartOpen: false, pickedSeries: [] });
  });
});

describe("treeTarget", () => {
  it("goes when another level or project opens", () => {
    const { revealInTree, resetForLevel, resetForProject } = useLevelStore.getState();
    for (const reset of [() => resetForLevel("component:Load"), resetForProject]) {
      revealInTree("component:Generator");
      expect(useLevelStore.getState().treeTarget).toEqual({ pageId: "component:Generator" });
      reset();
      expect(useLevelStore.getState().treeTarget, "the tree follows the open level").toBeNull();
    }
  });
});

describe("splitHeight", () => {
  it("is automatic until the user drags", () => {
    expect(useLevelStore.getState().splitHeight, "the split starts automatic").toBeNull();
  });

  it("goes back to automatic on null", () => {
    // Given a dragged height
    useLevelStore.getState().setSplitHeight(500);
    expect(useLevelStore.getState().splitHeight).toBe(500);
    // When it is reset
    useLevelStore.getState().setSplitHeight(null);
    // Then it is automatic again
    expect(useLevelStore.getState().splitHeight, "null resets to automatic").toBeNull();
  });

  it("clamps a number to the drag limits and rounds it", () => {
    const { setSplitHeight } = useLevelStore.getState();
    setSplitHeight(10);
    expect(useLevelStore.getState().splitHeight, "below the minimum").toBe(SPLIT_HEIGHT_MIN);
    setSplitHeight(5000);
    expect(useLevelStore.getState().splitHeight, "above the maximum").toBe(SPLIT_HEIGHT_MAX);
    setSplitHeight(431.6);
    expect(useLevelStore.getState().splitHeight, "inside the limits, rounded").toBe(432);
    expect([SPLIT_HEIGHT_MIN, SPLIT_HEIGHT_MAX], "the limits are 200 and 900").toEqual([200, 900]);
  });
});
