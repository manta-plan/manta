// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import type { QueryResult } from "../custom-query";
import type { ResultTableInfo } from "../result-source";
import {
  alignedPair,
  byMagnitude,
  comparisonData,
  deltaColor,
  deltaTextColor,
  HIGHER_COLOR,
  LOWER_COLOR,
  deltaOf,
  differenceOf,
  energyBySign,
  hasNoDifference,
  overTheWeekSentence,
  seriesTotal,
  splitBySign,
  stepHours,
  totalsDifference,
} from "../run-difference";

const table: ResultTableInfo = {
  name: "supply",
  label: "Supply",
  description: "",
  unit: "TWh",
  valueLabel: "Supply",
  columns: ["carrier"],
  kind: "energy",
  builtIn: true,
  defaultAggregate: "sum",
};

const result = (xLabels: string[], series: Record<string, (number | null)[]>): QueryResult => ({
  table,
  xColumn: "carrier",
  seriesColumn: null,
  xLabels,
  series: Object.entries(series).map(([name, values]) => ({ name, values })),
});

describe("deltaTextColor", () => {
  const colors = { higherText: "#111111", lowerText: "#222222" };

  it("takes the theme's text colour of the sign, and none where deltaColor has none", () => {
    expect(deltaTextColor(0.5, colors), "higher").toBe(colors.higherText);
    expect(deltaTextColor(-0.5, colors), "lower").toBe(colors.lowerText);
    expect(deltaTextColor(null, colors), "missing").toBeUndefined();
    expect(deltaTextColor(0, colors), "no difference").toBeUndefined();
  });
});

describe("deltaColor", () => {
  it("colours a difference by its sign", () => {
    expect(deltaColor(0.5)).toBe(HIGHER_COLOR);
    expect(deltaColor(-0.5)).toBe(LOWER_COLOR);
  });

  it("leaves a missing, zero or negligible difference uncoloured", () => {
    expect(deltaColor(null)).toBeUndefined();
    expect(deltaColor(0)).toBeUndefined();
    expect(deltaColor(0.3 - 0.1 - 0.2), "float noise reads ≈0 without a colour").toBeUndefined();
    expect(deltaColor(-0.0009), "below NEGLIGIBLE reads ≈0 without a colour").toBeUndefined();
  });
});

describe("deltaOf", () => {
  it("keeps the full precision of both values", () => {
    expect(deltaOf(3.0949271, 3.0912345), "no rounding to three decimals").toBe(
      3.0949271 - 3.0912345,
    );
    expect(deltaOf(1234.5678, 0.0004), "no rounding to one decimal").toBe(1234.5678 - 0.0004);
  });

  it("is missing when either value is", () => {
    expect(deltaOf(null, 1)).toBeNull();
    expect(deltaOf(1, null)).toBeNull();
  });
});

describe("differenceOf", () => {
  it("subtracts the compared run label by label", () => {
    const run = result(["wind", "solar"], { Supply: [10, 5] });
    const other = result(["wind", "solar"], { Supply: [4, 8] });
    expect(differenceOf(run, other).series[0].values).toEqual([6, -3]);
  });

  it("counts a carrier only one run has as nothing in the other", () => {
    const run = result(["wind"], { Supply: [10] });
    const other = result(["wind", "gas"], { Supply: [4, 7] });
    const difference = differenceOf(run, other);
    expect(difference.xLabels).toEqual(["wind", "gas"]);
    expect(difference.series[0].values).toEqual([6, -7]);
  });

  it("leaves a label neither run has a value for empty", () => {
    const run = result(["wind", "gas"], { Supply: [1, null] });
    const other = result(["wind", "gas"], { Supply: [1, null] });
    expect(differenceOf(run, other).series[0].values).toEqual([0, null]);
  });
});

describe("alignedPair", () => {
  it("puts both runs on the selected run's labels, then the compared run's extra ones", () => {
    const run = result(["wind", "solar"], { Supply: [1, 2] });
    const other = result(["solar", "wind", "gas"], { Supply: [20, 10, 30] });
    const pair = alignedPair(run, other);
    expect(pair.primary.xLabels).toEqual(["wind", "solar", "gas"]);
    expect(pair.primary.series[0].values).toEqual([1, 2, null]);
    expect(pair.other.series[0].values).toEqual([10, 20, 30]);
  });
});

describe("byMagnitude", () => {
  it("puts the largest change first, whichever way it goes", () => {
    const sorted = byMagnitude(result(["a", "b", "c"], { Supply: [1, -5, 3] }));
    expect(sorted.xLabels).toEqual(["b", "c", "a"]);
    expect(sorted.series[0].values).toEqual([-5, 3, 1]);
  });
});

describe("totalsDifference", () => {
  it("compares the total over the series at each label", () => {
    const run = result(["a", "b"], { x: [3, 1], y: [2, null] });
    const other = result(["a", "b"], { x: [1, 1], y: [1, null] });
    expect(totalsDifference(run, other)).toEqual([3, 0]);
  });
});

describe("seriesTotal", () => {
  it("adds a series over its labels", () => {
    expect(seriesTotal(result(["a", "b"], { Capex: [1, 2.5] }), "Capex")).toBe(3.5);
  });

  it("is missing for a series the run does not have", () => {
    expect(seriesTotal(result(["a"], { Capex: [1] }), "Opex")).toBeNull();
  });
});

describe("splitBySign", () => {
  it("keeps zero where the other sign holds, and gaps as gaps", () => {
    expect(splitBySign([2, -3, null])).toEqual({
      positive: [2, 0, null],
      negative: [0, -3, null],
    });
  });
});

describe("stepHours", () => {
  it("reads the spacing of a time axis", () => {
    expect(stepHours(["2013-01-01 00:00", "2013-01-01 03:00"])).toBe(3);
  });

  it("assumes an hour when the labels do not say", () => {
    expect(stepHours(["a", "b"])).toBe(1);
    expect(stepHours(["2013-01-01 00:00"])).toBe(1);
  });
});

describe("energyBySign", () => {
  it("adds up the gigawatt hours above and below zero as terawatt hours", () => {
    const energy = energyBySign([1000, 500, -250, -250], 2);
    expect(energy.higher).toBe(3);
    expect(energy.lower).toBe(-1);
  });
});

describe("overTheWeekSentence", () => {
  it("says how much is more and how much is less", () => {
    expect(overTheWeekSentence({ higher: 1.5, lower: -0.25 }, "Base #14")).toBe(
      "Over the week: +1.5 TWh where Base #14 is higher, −0.25 TWh where it is lower",
    );
  });
});

describe("hasNoDifference", () => {
  it("is true when every value is zero or missing", () => {
    expect(hasNoDifference(result(["a", "b"], { x: [0, null], y: [0, 0] }))).toBe(true);
    expect(hasNoDifference(result([], {}))).toBe(true);
  });

  it("is false when any value differs", () => {
    expect(hasNoDifference(result(["a", "b"], { x: [0, 0], y: [0, -0.5] }))).toBe(false);
  });

  it("ignores solver noise below NEGLIGIBLE but not a difference above it", () => {
    expect(hasNoDifference(result(["a"], { x: [0.3 - 0.1 - 0.2] }))).toBe(true);
    expect(hasNoDifference(result(["a"], { x: [0.002] }))).toBe(false);
  });
});

describe("comparisonData", () => {
  it("keeps the difference in full precision for the CSV and Copy", () => {
    const data = comparisonData(
      result(["wind"], { Supply: [3.0949271] }),
      result(["wind"], { Supply: [3.0912345] }),
      { label: "Base" },
      { label: "Low" },
    );
    expect(data.columns).toEqual(["carrier", "Base [TWh]", "Low [TWh]", "Difference [TWh]"]);
    expect(data.rows[0][3], "no rounding to three decimals").toBe(3.0949271 - 3.0912345);
  });

  it("leaves the difference empty where either run has no value", () => {
    const data = comparisonData(
      result(["wind"], { Supply: [1] }),
      result(["solar"], { Supply: [2] }),
      { label: "Base" },
      { label: "Low" },
    );
    expect(data.rows).toEqual([
      ["wind", 1, null, null],
      ["solar", null, 2, null],
    ]);
  });
});
