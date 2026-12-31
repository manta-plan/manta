// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { afterEach, describe, expect, it } from "vitest";
import {
  SPLIT_HEIGHT_MAX,
  SPLIT_HEIGHT_MIN,
  useLevelStore,
  type PickedSeries,
} from "../level-store";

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

describe("full screen navigation", () => {
  it("keeps the graph open when following a node and closes it on project change", () => {
    const store = useLevelStore.getState();
    store.setMapGraphTab("graph");
    store.setExpandedBlock("map-graph");
    store.resetForLevel("entity:nuclear");
    expect(useLevelStore.getState().expandedBlock).toBe("map-graph");
    store.resetForProject();
    expect(useLevelStore.getState().expandedBlock).toBeNull();
  });

  it.each(["table", "chart", "map-graph"] as const)(
    "still closes %s outside graph mode",
    (block) => {
      const store = useLevelStore.getState();
      store.setExpandedBlock(block);
      store.resetForLevel("bus:AC");
      expect(useLevelStore.getState().expandedBlock).toBeNull();
    },
  );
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

describe("picked series", () => {
  const series = (attribute: string, entity: string, ctype = "Generator"): PickedSeries => ({
    entity,
    ctype,
    attribute,
    bus: null,
    unit: null,
  });
  const wind = series("p_max_pu", "wind");
  const solar = series("p_max_pu", "solar");
  const load = series("p_set", "town", "Load");
  const pick = (...picks: PickedSeries[]) =>
    picks.forEach(useLevelStore.getState().togglePickedSeries);

  it("keeps series of different attributes and component types together, in pick order", () => {
    pick(wind, load, solar);
    expect(useLevelStore.getState().pickedSeries, "no pick drops another").toEqual([
      wind,
      load,
      solar,
    ]);
    pick(load);
    expect(useLevelStore.getState().pickedSeries, "a second click drops that series alone").toEqual(
      [wind, solar],
    );
  });

  it("chooses the attribute of the last series that is still picked", () => {
    const { setPickedSeries } = useLevelStore.getState();
    const attribute = () => useLevelStore.getState().chartAttribute;
    pick(wind, load);
    expect(attribute()).toBe("Load · p_set");
    pick(load);
    expect(attribute(), "not that of the dropped series").toBe("Generator · p_max_pu");
    pick(load);
    setPickedSeries([wind]);
    expect(attribute(), "the same when picks are set at once").toBe("Generator · p_max_pu");
    setPickedSeries([]);
    expect(attribute(), "clearing all leaves the attribute shown").toBe("Generator · p_max_pu");
  });

  it.each<[string, () => void]>([
    ["another attribute", () => useLevelStore.getState().setChartAttribute("Load · p_set")],
    ["another aggregation", () => useLevelStore.getState().setChartAggregation("mean")],
    ["another level", () => useLevelStore.getState().resetForLevel("component:Load")],
    ["another project", () => useLevelStore.getState().resetForProject()],
  ])("clears a mix of picks on %s", (_, change) => {
    pick(wind, load);
    change();
    expect(useLevelStore.getState().pickedSeries).toEqual([]);
  });

  it("keeps the Chart | Table choice across full screen, levels and projects", () => {
    const store = useLevelStore.getState();
    expect(store.pickedShape, "picks show as a chart at first").toBe("chart");
    store.setPickedShape("table");
    store.setExpandedBlock("chart");
    store.setExpandedBlock(null);
    store.resetForLevel("component:Load");
    store.resetForProject();
    expect(useLevelStore.getState().pickedShape).toBe("table");
  });
});
