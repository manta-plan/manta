// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import { itemFilteredBy, tabFilters } from "../lib/tab-filters";
import { builtInDashboardById } from "./dashboards";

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
    expect(follows("price-map-2050")).toBe(true);
    expect(follows("cost-by-component")).toBe(false);
  });
});
