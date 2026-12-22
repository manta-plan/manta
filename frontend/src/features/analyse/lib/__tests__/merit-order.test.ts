// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import type { QueryResult } from "../custom-query";
import { demandLine, meritOrderExtent, meritOrderOf } from "../merit-order";

function resultOf(rows: Record<string, Record<string, number>>): QueryResult {
  const carriers = [...new Set(Object.values(rows).flatMap((row) => Object.keys(row)))];
  return {
    table: {} as QueryResult["table"],
    xColumn: "carrier",
    seriesColumn: "quantity",
    xLabels: carriers,
    series: Object.entries(rows).map(([name, row]) => ({
      name,
      values: carriers.map((carrier) => row[carrier] ?? null),
    })),
  };
}

describe("meritOrderOf", () => {
  const result = resultOf({
    Available: { wind: 4, gas: 10, oil: 5 },
    Generated: { wind: 3, gas: 6, oil: 0 },
    "Available × cost": { wind: 0, gas: 500, oil: 1000 },
    Demand: { load: 12 },
    "Demand × price": { load: 12 * 3000 },
  });

  it("stacks the offers by their cost, from the cheapest", () => {
    const { supply } = meritOrderOf(result);
    expect(supply.map((block) => block.carrier)).toEqual(["wind", "gas", "oil"]);
    expect(supply.map((block) => block.start)).toEqual([0, 4, 14]);
    expect(supply.map((block) => block.cost)).toEqual([0, 50, 200]);
  });

  it("keeps the generated part of an offer within what was available", () => {
    const { supply } = meritOrderOf(
      resultOf({
        Available: { wind: 2 },
        Generated: { wind: 5 },
        "Available × cost": { wind: 0 },
      }),
    );
    expect(supply[0].generated, "generated is capped at available").toBe(2);
  });

  it("clears at the cost of the offer that meets the demand", () => {
    expect(meritOrderOf(result).clearing).toEqual({ volume: 12, price: 50 });
  });

  it("clears at the bid when the offers run out first", () => {
    const short = resultOf({
      Available: { wind: 4 },
      Generated: { wind: 4 },
      "Available × cost": { wind: 0 },
      Demand: { load: 10 },
      "Demand × price": { load: 10 * 3000 },
    });
    expect(meritOrderOf(short).clearing).toEqual({ volume: 4, price: 3000 });
  });

  it("does not clear when every bid is below every offer", () => {
    const apart = resultOf({
      Available: { gas: 5 },
      Generated: { gas: 0 },
      "Available × cost": { gas: 500 },
      Demand: { heat: 5 },
      "Demand × price": { heat: 5 * 20 },
    });
    expect(meritOrderOf(apart).clearing).toBeNull();
  });

  it("is empty without offers or bids", () => {
    expect(meritOrderOf(resultOf({ Other: { a: 1 } }))).toEqual({
      supply: [],
      demand: [],
      clearing: null,
    });
  });
});

describe("demandLine", () => {
  it("steps down from one bid to the next at the volume where they meet", () => {
    const { demand } = meritOrderOf(
      resultOf({
        Demand: { load: 8, electrolysis: 2 },
        "Demand × price": { load: 8 * 3000, electrolysis: 2 * 40 },
      }),
    );
    expect(demandLine(demand)).toEqual([
      [0, 3000],
      [8, 3000],
      [8, 40],
      [10, 40],
    ]);
  });
});

describe("meritOrderExtent", () => {
  it("spans supply beyond demand and negative costs", () => {
    const order = meritOrderOf(
      resultOf({
        Available: { wind: 4, gas: 10 },
        Generated: { wind: 4, gas: 2 },
        "Available × cost": { wind: -20, gas: 500 },
        Demand: { load: 3 },
        "Demand × price": { load: 3 * 80 },
      }),
    );
    expect(meritOrderExtent(order)).toEqual({ power: 14, priceMin: -5, priceMax: 80 });
  });
});
