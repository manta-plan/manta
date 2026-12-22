// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import { itemFilteredBy, tabFilters } from "../../lib/tab-filters";
import { builtInDashboardById } from "../dashboards";

it("orders the Energy system tabs from energy balance to auxiliary impacts", () => {
  expect(builtInDashboardById("energy-system")?.tabs.map((tab) => tab.id)).toEqual([
    "energy-balance",
    "economic-impact",
    "dispatch-decisions",
    "investment-decisions",
    "auxiliary-impacts",
  ]);
});

describe("the Economic impact tab", () => {
  const tab = builtInDashboardById("energy-system")?.tabs.find(
    (candidate) => candidate.id === "economic-impact",
  );

  it("runs under the sector its filter starts on, which has no All choice", () => {
    const filter = tab?.items.find((item) => item.kind === "filter");

    expect(filter).toMatchObject({ dimension: "bus_carrier", selection: ["AC"], required: true });
    expect(tabFilters(tab?.items ?? [], {}).busCarriers).toEqual(["AC"]);
  });

  it("has prices that follow the sector, and costs that do not", () => {
    const follows = (elementId: string) =>
      tab?.items.some(
        (item) =>
          item.kind === "preset" &&
          item.elementId === elementId &&
          itemFilteredBy(item).includes("bus_carrier"),
      );

    expect(follows("average-price-per-period")).toBe(true);
    expect(follows("price-map-last-period")).toBe(true);
    expect(follows("cost-by-component")).toBe(false);
  });
});

describe("the Energy balance tab", () => {
  const tab = builtInDashboardById("energy-system")?.tabs.find(
    (candidate) => candidate.id === "energy-balance",
  );

  it("shows the first week and all countries until a visitor picks others", () => {
    const filters = tabFilters(tab?.items ?? [], {});
    expect(filters.week).toBe(1);
    expect(filters.countries).toEqual([]);
  });

  it("has a week slider with no All choice, and a country selector", () => {
    const filters = tab?.items.filter((item) => item.kind === "filter");
    expect(filters).toMatchObject([
      { dimension: "week", control: "slider", required: true },
      { dimension: "country", control: "multi", selection: null },
    ]);
  });

  it("has the weekly time series, which follows the week", () => {
    const weekly = tab?.items.find(
      (item) => item.kind === "preset" && item.elementId === "weekly-power-balance",
    );
    expect(weekly && itemFilteredBy(weekly)).toContain("week");
  });
});

describe("the Dispatch decisions tab", () => {
  const tab = builtInDashboardById("energy-system")?.tabs.find(
    (candidate) => candidate.id === "dispatch-decisions",
  );
  const filters = tab?.items.filter((item) => item.kind === "filter") ?? [];

  it("pins a bar of time, sector and carrier filters that share a row", () => {
    expect(filters.map((item) => item.kind === "filter" && item.dimension)).toEqual([
      "time",
      "bus_carrier",
      "carrier",
    ]);
    expect(tab?.items.slice(0, 3)).toEqual(filters);
    expect(filters.reduce((total, item) => total + (item.cols ?? 12), 0)).toBe(12);
  });

  it("starts on all sectors and carriers and the whole year", () => {
    expect(tabFilters(tab?.items ?? [], {})).toMatchObject({
      busCarriers: [],
      carriers: [],
      timeRange: null,
    });
  });

  it("narrows the power balance by sector and carrier", () => {
    const filtered = tab?.items.flatMap((item) => itemFilteredBy(item)) ?? [];
    expect(filtered).toContain("bus_carrier");
    expect(filtered).toContain("carrier");
  });
});
