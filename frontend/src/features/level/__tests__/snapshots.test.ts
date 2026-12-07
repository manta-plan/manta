// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import type { SnapshotSelection } from "../level-sql";
import { fieldLabel, fieldOptions, pickSnapshot, type SnapshotSpans } from "../snapshots";

const spansOf = (fields: string[], selections: SnapshotSelection[]): SnapshotSpans => ({
  fields,
  spans: selections.map((snapshot) => ({
    snapshot,
    start: "2030-01-01T00:00:00Z",
    end: "2030-12-31T23:00:00Z",
    snapshots: 8760,
  })),
});

const weatherYears = spansOf(
  ["period", "weather_year"],
  [
    { period: "2030", weather_year: "2013" },
    { period: "2030", weather_year: "2014" },
    { period: "2040", weather_year: "2014" },
    { period: "2040", weather_year: "2015" },
  ],
);
const horizons = spansOf(
  ["investment_horizon"],
  [{ investment_horizon: "short" }, { investment_horizon: "long" }],
);

describe("snapshot selection", () => {
  it.each([
    {
      spans: weatherYears,
      snapshot: weatherYears.spans[0].snapshot,
      field: "period",
      options: ["2030", "2040"],
    },
    {
      spans: weatherYears,
      snapshot: weatherYears.spans[0].snapshot,
      field: "weather_year",
      options: ["2013", "2014"],
    },
    {
      spans: weatherYears,
      snapshot: weatherYears.spans[3].snapshot,
      field: "weather_year",
      options: ["2014", "2015"],
    },
    {
      spans: horizons,
      snapshot: horizons.spans[1].snapshot,
      field: "investment_horizon",
      options: ["short", "long"],
    },
  ])(
    "offers $field values $options beside the fields before it",
    ({ spans, snapshot, field, options }) => {
      expect(fieldOptions(spans, snapshot, field)).toEqual(options);
    },
  );

  it.each<{
    spans: SnapshotSpans;
    from: SnapshotSelection;
    pick: [string, string];
    to: SnapshotSelection;
  }>([
    {
      spans: weatherYears,
      from: { period: "2030", weather_year: "2014" },
      pick: ["period", "2040"],
      to: { period: "2040", weather_year: "2014" },
    },
    {
      spans: weatherYears,
      from: { period: "2030", weather_year: "2013" },
      pick: ["period", "2040"],
      to: { period: "2040", weather_year: "2014" },
    },
    {
      spans: weatherYears,
      from: { period: "2040", weather_year: "2015" },
      pick: ["weather_year", "2014"],
      to: { period: "2040", weather_year: "2014" },
    },
    {
      spans: horizons,
      from: { investment_horizon: "short" },
      pick: ["investment_horizon", "long"],
      to: { investment_horizon: "long" },
    },
  ])("picks $pick from $from: $to", ({ spans, from, pick: [field, value], to }) => {
    expect(pickSnapshot(spans.spans, from, field, value)).toEqual(to);
  });

  it("fails on a value no snapshot has", () => {
    expect(() => pickSnapshot(horizons.spans, {}, "investment_horizon", "medium")).toThrow(
      "No snapshots have investment_horizon medium",
    );
  });

  it.each([
    ["period", "Investment period"],
    ["weather_year", "Weather year"],
    ["investment_horizon", "Investment horizon"],
  ])("labels the %s field %s", (field, label) => {
    expect(fieldLabel(field)).toBe(label);
  });
});
