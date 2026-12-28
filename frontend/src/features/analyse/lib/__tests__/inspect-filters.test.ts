// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import { queryFilteredBy, type CustomQuery } from "../custom-query";
import {
  EMPTY_FILTERS,
  NO_MATCH,
  activeDimensions,
  combineFilters,
  controlAvailable,
  fittingControl,
  parseWeek,
  toggleSelection,
  monthLabel,
  weekDays,
  weekLabel,
} from "../inspect-filters";
import { BUILT_IN_ELEMENT_SPECS } from "../built-in-element-specs";
import { locationConditions } from "../element-sql";
import { filterItems, itemFilteredBy, tabFilters, elementsUsing } from "../tab-filters";
import { newFilterItem, presetItem, type FilterItem, type ElementSetItem } from "../element-sets";

const filterItem = (patch: Partial<FilterItem>): FilterItem => ({ ...newFilterItem(), ...patch });

type Followed = "period" | "locations" | "carriers";

const query = (placeholders: Followed[]): CustomQuery => ({
  table: "supply",
  aggregate: "sum",
  groupBy: ["carrier"],
  where: placeholders.map((placeholder) => ({
    column: placeholder === "locations" ? "location" : placeholder.replace(/s$/, ""),
    placeholder,
  })),
  orderBy: null,
  limit: null,
});

describe("combineFilters", () => {
  it("keeps everything when no filter has picked", () => {
    expect(combineFilters([])).toEqual(EMPTY_FILTERS);
    expect(combineFilters([{ dimension: "carrier", selection: null }])).toEqual(EMPTY_FILTERS);
  });

  it("maps each dimension to its own filter", () => {
    const combined = combineFilters([
      { dimension: "period", selection: ["2030"] },
      { dimension: "carrier", selection: ["solar", "gas"] },
      { dimension: "country", selection: ["DE"] },
      { dimension: "location", selection: ["North"] },
      { dimension: "bus_carrier", selection: ["AC"] },
    ]);
    expect(combined).toEqual({
      period: "2030",
      carriers: ["solar", "gas"],
      countries: ["DE"],
      locations: ["North"],
      busCarriers: ["AC"],
      timeRange: null,
      week: null,
      month: null,
    });
    expect(activeDimensions(combined)).toEqual([
      "period",
      "location",
      "country",
      "carrier",
      "bus_carrier",
    ]);
  });

  it("keeps nothing when a filter has picked none", () => {
    expect(combineFilters([{ dimension: "carrier", selection: [] }]).carriers).toEqual([NO_MATCH]);
    expect(combineFilters([{ dimension: "period", selection: [] }]).period).toBe(NO_MATCH);
  });

  it("applies two filters on one dimension together", () => {
    const both = combineFilters([
      { dimension: "carrier", selection: ["solar", "gas"] },
      { dimension: "carrier", selection: ["gas", "coal"] },
    ]);
    expect(both.carriers).toEqual(["gas"]);
    const disjoint = combineFilters([
      { dimension: "carrier", selection: ["solar"] },
      { dimension: "carrier", selection: ["coal"] },
    ]);
    expect(disjoint.carriers).toEqual([NO_MATCH]);
    const periods = combineFilters([
      { dimension: "period", selection: ["2030"] },
      { dimension: "period", selection: ["2040"] },
    ]);
    expect(periods.period).toBe(NO_MATCH);
  });

  it("applies filters on different dimensions together", () => {
    const combined = combineFilters([
      { dimension: "carrier", selection: ["solar"] },
      { dimension: "country", selection: ["DE"] },
    ]);
    expect(activeDimensions(combined)).toEqual(["country", "carrier"]);
  });
});

describe("controls", () => {
  it("offers a slider only for an ordered dimension, and multi-select only for unordered ones", () => {
    expect(controlAvailable("period", "slider")).toBe(true);
    expect(controlAvailable("period", "multi")).toBe(false);
    expect(controlAvailable("carrier", "slider")).toBe(false);
    expect(controlAvailable("country", "multi")).toBe(true);
    expect(controlAvailable("location", "dropdown")).toBe(true);
  });

  it("falls back to a control that fits", () => {
    expect(fittingControl("period", "multi")).toBe("slider");
    expect(fittingControl("carrier", "slider")).toBe("multi");
    expect(fittingControl("carrier", "dropdown")).toBe("dropdown");
  });
});

describe("locationConditions", () => {
  it("writes nothing without a location or country filter", () => {
    expect(locationConditions(EMPTY_FILTERS)).toEqual([]);
  });

  it("filters by the picked locations and quotes their names", () => {
    expect(locationConditions({ ...EMPTY_FILTERS, locations: ["A", "O'Neil"] })).toEqual([
      "location IN ('A', 'O''Neil')",
    ]);
  });

  it("filters by the locations of the picked countries through their buses' country property", () => {
    const [condition] = locationConditions({ ...EMPTY_FILTERS, countries: ["DE", "FR"] });
    expect(condition).toContain("b.country IN ('DE', 'FR')");
    expect(condition).toContain("manta.bus_location");
  });

  it("holds both when both are set", () => {
    expect(
      locationConditions({ ...EMPTY_FILTERS, locations: ["A"], countries: ["DE"] }),
    ).toHaveLength(2);
  });
});

describe("what an element follows", () => {
  it("lists the dimensions its placeholders read, the locations' country with the locations", () => {
    expect(queryFilteredBy(query(["period", "carriers"]))).toEqual(["period", "carrier"]);
    expect(queryFilteredBy(query(["locations"]))).toEqual(["location", "country"]);
    expect(queryFilteredBy(query([]))).toEqual([]);
  });

  const custom = (placeholders: Followed[]): ElementSetItem => ({
    id: crypto.randomUUID(),
    kind: "custom",
    mode: "builder",
    sql: "",
    title: "",
    subtitle: "",
    query: query(placeholders),
    chart: "bar",
    mapViewState: {} as never,
  });

  it("counts the elements of a tab that use a dimension", () => {
    const items = [custom(["carriers"]), custom(["period"]), custom(["locations", "carriers"])];
    expect(elementsUsing(items, "carrier")).toBe(2);
    expect(elementsUsing(items, "country")).toBe(1);
    expect(elementsUsing(items, "period")).toBe(1);
  });

  it("leaves notes, filters and unknown built-ins out", () => {
    const items: ElementSetItem[] = [
      { id: "n", kind: "note", text: "" },
      filterItem({}),
      presetItem("not-a-element"),
    ];
    expect(items.map(itemFilteredBy)).toEqual([[], [], []]);
  });
});

describe("tabFilters", () => {
  const carrier = filterItem({ dimension: "carrier", selection: ["solar"] });
  const country = filterItem({ dimension: "country", selection: null });
  const items: ElementSetItem[] = [carrier, country, { id: "n", kind: "note", text: "" }];

  it("starts from each filter's default", () => {
    expect(tabFilters(items, {}).carriers).toEqual(["solar"]);
    expect(tabFilters(items, {}).countries).toEqual([]);
  });

  it("follows what the visitor picked over the default, including all values", () => {
    expect(tabFilters(items, { [carrier.id]: ["gas"] }).carriers).toEqual(["gas"]);
    expect(tabFilters(items, { [carrier.id]: null }).carriers).toEqual([]);
    expect(tabFilters(items, { [country.id]: ["DE"] }).countries).toEqual(["DE"]);
  });

  it("finds the filter elements of a tab", () => {
    expect(filterItems(items)).toEqual([carrier, country]);
  });

  it("keeps the days that every time filter keeps", () => {
    const combined = combineFilters([
      { dimension: "time", selection: ["10", "200"] },
      { dimension: "time", selection: ["50", "300"] },
    ]);
    expect(combined.timeRange).toEqual([50, 200]);
    expect(activeDimensions(combined)).toEqual(["time"]);
    expect(combineFilters([{ dimension: "time", selection: null }]).timeRange).toBeNull();
  });
});

describe("toggleSelection", () => {
  const values = ["AC", "H2", "heat"];

  it("switches a value off from all of them", () => {
    expect(toggleSelection(values, null, "H2")).toEqual(["AC", "heat"]);
  });

  it("switches a value on in the order of the values", () => {
    expect(toggleSelection(values, ["heat"], "AC")).toEqual(["AC", "heat"]);
  });

  it("is all of them, null, once every value is on", () => {
    expect(toggleSelection(values, ["AC", "H2"], "heat")).toBeNull();
  });

  it("can switch the last value off", () => {
    expect(toggleSelection(values, ["AC"], "AC")).toEqual([]);
  });
});

describe("the month filter", () => {
  it("is one month, and a second month that differs keeps nothing", () => {
    expect(combineFilters([{ dimension: "month", selection: ["3"] }]).month).toBe(3);
    expect(
      combineFilters([
        { dimension: "month", selection: ["3"] },
        { dimension: "month", selection: ["4"] },
      ]).month,
    ).toBe(0);
  });

  it("keeps nothing for a month that is not one", () => {
    expect(combineFilters([{ dimension: "month", selection: ["13"] }]).month).toBe(0);
    expect(combineFilters([{ dimension: "month", selection: ["x"] }]).month).toBe(0);
  });

  it("is off when not asked for, and active when it is", () => {
    expect(combineFilters([{ dimension: "month", selection: null }]).month).toBeNull();
    expect(activeDimensions(combineFilters([{ dimension: "month", selection: ["3"] }]))).toEqual([
      "month",
    ]);
  });

  it("names a month in English", () => {
    expect(monthLabel(1)).toBe("January");
    expect(monthLabel(12)).toBe("December");
  });
});

describe("the week filter", () => {
  it("is one week, and a second week that differs keeps nothing", () => {
    expect(combineFilters([{ dimension: "week", selection: ["12"] }]).week).toBe(12);
    expect(
      combineFilters([
        { dimension: "week", selection: ["12"] },
        { dimension: "week", selection: ["13"] },
      ]).week,
    ).toBe(0);
  });

  it("keeps nothing for a week that is not one", () => {
    expect(combineFilters([{ dimension: "week", selection: ["x"] }]).week).toBe(0);
    expect(combineFilters([{ dimension: "week", selection: ["54"] }]).week).toBe(0);
  });

  it("is off when not asked for, and active when it is", () => {
    expect(combineFilters([{ dimension: "week", selection: null }]).week).toBeNull();
    expect(activeDimensions(combineFilters([{ dimension: "week", selection: ["3"] }]))).toEqual([
      "week",
    ]);
  });

  it("takes a slider or a dropdown, not chips or a range", () => {
    expect(controlAvailable("week", "slider")).toBe(true);
    expect(controlAvailable("week", "dropdown")).toBe(true);
    expect(controlAvailable("week", "multi")).toBe(false);
    expect(controlAvailable("week", "range")).toBe(false);
    expect(fittingControl("week", "multi")).toBe("slider");
  });

  it("counts weeks from 1 January and ends with the year's last days", () => {
    expect(weekDays(1)).toEqual([1, 7]);
    expect(weekDays(2)).toEqual([8, 14]);
    expect(weekDays(53)).toEqual([365, 366]);
    expect(weekLabel(2)).toBe("Week 2 · Jan 8 – Jan 14");
    expect(parseWeek(["7"])).toBe(7);
  });
});

describe("the weekly electricity balance", () => {
  const query = BUILT_IN_ELEMENT_SPECS["weekly-power-balance"].query;

  it("follows the week, the countries and the carriers, and keeps the AC buses", () => {
    expect(queryFilteredBy(query).sort()).toEqual(["carrier", "country", "period", "week"]);
    expect(query.where).toContainEqual({ column: "bus_carrier", values: ["AC"] });
  });
});
