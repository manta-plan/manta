// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import { PLACEHOLDER_COLUMNS, queryFilteredBy, type CustomQuery } from "./custom-query";
import {
  EMPTY_FILTERS,
  NO_MATCH,
  activeDimensions,
  combineFilters,
  controlAvailable,
  fittingControl,
  type FieldFilter,
  type FieldTotal,
  type FilterDimension,
  type FilterSelection,
} from "./inspect-filters";
import { busConditions } from "./record-result-source";
import { fieldTotals, filterItems, itemFilteredBy, tabFilters, elementsUsing } from "./tab-filters";
import {
  newFilterItem,
  presetItem,
  upgradeItem,
  type FilterItem,
  type ElementSetItem,
} from "./element-sets";

const value = (picked: string): FieldFilter => ({ mode: "value", value: picked });

const filterItem = (patch: Partial<FilterItem>): FilterItem => ({ ...newFilterItem(), ...patch });

/** A placeholder by name; `period` and `weather_year` follow that snapshot field. */
type Followed = "snapshot" | "buses" | "carriers" | "period" | "weather_year" | "all but period";

const query = (placeholders: Followed[]): CustomQuery => ({
  table: "supply",
  aggregate: "sum",
  groupBy: ["carrier"],
  where: placeholders.map((followed) => {
    if (followed === "all but period")
      return { column: "snapshot", placeholder: "snapshot", except: ["period"] };
    return followed === "buses" || followed === "carriers" || followed === "snapshot"
      ? { column: PLACEHOLDER_COLUMNS[followed], placeholder: followed }
      : { column: followed, placeholder: "snapshot" };
  }),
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
      { dimension: "snapshot:period", selection: ["2030"] },
      { dimension: "snapshot:weather_year", selection: ["2009"] },
      { dimension: "carrier", selection: ["solar", "gas"] },
      { dimension: "country", selection: ["DE"] },
      { dimension: "bus", selection: ["North"] },
    ]);
    expect(combined).toEqual({
      snapshot: { period: value("2030"), weather_year: value("2009") },
      carriers: ["solar", "gas"],
      countries: ["DE"],
      buses: ["North"],
    });
    expect(activeDimensions(combined)).toEqual([
      "snapshot:period",
      "snapshot:weather_year",
      "bus",
      "country",
      "carrier",
    ]);
  });

  it("keeps nothing when a filter has picked none", () => {
    expect(combineFilters([{ dimension: "carrier", selection: [] }]).carriers).toEqual([NO_MATCH]);
    expect(
      combineFilters([{ dimension: "snapshot:weather_year", selection: [] }]).snapshot,
    ).toEqual({ weather_year: value(NO_MATCH) });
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
      { dimension: "snapshot:period", selection: ["2030"] },
      { dimension: "snapshot:period", selection: ["2040"] },
      { dimension: "snapshot:weather_year", selection: ["2009"] },
    ]);
    expect(periods.snapshot, "each field is combined on its own").toEqual({
      period: value(NO_MATCH),
      weather_year: value("2009"),
    });
  });

  it.each<[FilterSelection, FilterSelection, FieldFilter]>([
    ["sum", "sum", { mode: "sum" }],
    ["average", null, { mode: "average" }],
    ["sum", "average", value(NO_MATCH)],
    [["2030"], "sum", value(NO_MATCH)],
  ])("combines snapshot field filters picking %j and %j", (first, second, combined) => {
    const filters = combineFilters([
      { dimension: "snapshot:period", selection: first },
      { dimension: "snapshot:period", selection: second },
    ]);
    expect(filters.snapshot).toEqual({ period: combined });
  });

  it("refuses a total on a dimension without", () => {
    expect(() => combineFilters([{ dimension: "carrier", selection: "sum" }])).toThrow();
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
  it.each<[FilterDimension, boolean, boolean]>([
    ["snapshot:period", true, false],
    ["snapshot:planning_horizon", true, false],
    ["carrier", false, true],
    ["country", false, true],
  ])(
    "offers a slider only for an ordered dimension, multi-select only for unordered ones: %s",
    (dimension, slider, multi) => {
      expect(controlAvailable(dimension, "slider")).toBe(slider);
      expect(controlAvailable(dimension, "multi")).toBe(multi);
      expect(controlAvailable(dimension, "dropdown")).toBe(true);
    },
  );

  it("falls back to a control that fits", () => {
    expect(fittingControl("snapshot:weather_year", "multi")).toBe("slider");
    expect(fittingControl("carrier", "slider")).toBe("multi");
    expect(fittingControl("carrier", "dropdown")).toBe("dropdown");
  });
});

describe("busConditions", () => {
  it("writes nothing without a bus or country filter", () => {
    expect(busConditions(EMPTY_FILTERS)).toEqual([]);
  });

  it("filters by the picked buses and quotes their names", () => {
    expect(busConditions({ ...EMPTY_FILTERS, buses: ["A", "O'Neil"] })).toEqual([
      "bus IN ('A', 'O''Neil')",
    ]);
  });

  it("filters by the buses of the picked countries through their country property", () => {
    const [condition] = busConditions({ ...EMPTY_FILTERS, countries: ["DE", "FR"] });
    expect(condition).toContain("b.country IN ('DE', 'FR')");
    expect(condition).toContain("manta.bus_location");
  });

  it("holds both when both are set", () => {
    expect(busConditions({ ...EMPTY_FILTERS, buses: ["A"], countries: ["DE"] })).toHaveLength(2);
  });
});

describe("what an element follows", () => {
  it.each<[Followed[], string[], FilterDimension[]]>([
    [["period", "carriers"], ["period"], ["snapshot:period", "carrier"]],
    [["buses"], ["period"], ["bus", "country"]],
    [[], ["period"], []],
    [["snapshot"], [], []],
    [["snapshot"], ["period", "weather_year"], ["snapshot:period", "snapshot:weather_year"]],
    [["weather_year"], ["planning_horizon"], ["snapshot:weather_year"]],
    [["all but period"], ["period", "weather_year"], ["snapshot:weather_year"]],
    [["all but period"], ["period"], []],
    [["all but period"], ["planning_horizon"], ["snapshot:planning_horizon"]],
  ])(
    "lists the dimensions %j reads on a record with fields %j, the buses' country with the buses",
    (followed, fields, dimensions) => {
      expect(queryFilteredBy(query(followed), fields)).toEqual(dimensions);
    },
  );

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
    const items = [
      custom(["carriers"]),
      custom(["period"]),
      custom(["buses", "carriers"]),
      custom(["snapshot"]),
    ];
    const fields = ["period", "weather_year"];
    expect(elementsUsing(items, "carrier", fields)).toBe(2);
    expect(elementsUsing(items, "country", fields)).toBe(1);
    expect(elementsUsing(items, "snapshot:period", fields)).toBe(2);
    expect(elementsUsing(items, "snapshot:weather_year", fields)).toBe(1);
  });

  it.each<[string, [string, Followed[]][], FieldTotal[]]>([
    ["no element", [], ["sum", "average"]],
    [
      "energies and costs",
      [
        ["supply", ["period"]],
        ["carrier_costs", ["snapshot"]],
      ],
      ["sum", "average"],
    ],
    ["a price", [["prices", ["period"]]], ["average"]],
    [
      "a price among energies",
      [
        ["supply", ["snapshot"]],
        ["prices", ["snapshot"]],
      ],
      ["average"],
    ],
    [
      "a price that leaves the period out",
      [
        ["supply", ["snapshot"]],
        ["prices", ["all but period"]],
      ],
      ["sum", "average"],
    ],
    [
      "a price the filter doesn't narrow",
      [
        ["supply", ["period"]],
        ["prices", ["carriers"]],
      ],
      ["sum", "average"],
    ],
  ])("offers a period filter over %s the totals %j", (_name, elements, totals) => {
    const items = elements.map(([table, followed]) => {
      const item = custom(followed);
      return { ...item, query: { ...query(followed), table } } as ElementSetItem;
    });
    expect(fieldTotals(items, "snapshot:period", ["period"])).toEqual(totals);
  });

  it("reads a saved legacy period placeholder and period filter as the period field's", () => {
    const legacy = {
      ...custom([]),
      query: { ...query([]), where: [{ column: "period", placeholder: "period" }] },
    } as unknown as ElementSetItem;
    expect(upgradeItem(legacy)).toEqual({ ...legacy, query: query(["period"]) });
    const filter = filterItem({ dimension: "period" as FilterDimension, control: "slider" });
    expect(upgradeItem(filter).dimension).toBe("snapshot:period");
    expect(tabFilters([upgradeItem({ ...filter, selection: ["2030"] })], {}).snapshot).toEqual({
      period: value("2030"),
    });
    expect(
      tabFilters([upgradeItem(filter)], {}).snapshot,
      "a saved filter on all periods starts on the first (the default)",
    ).toEqual({});
  });

  it("leaves notes, filters and unknown built-ins out", () => {
    const items: ElementSetItem[] = [
      { id: "n", kind: "note", text: "" },
      filterItem({}),
      presetItem("not-a-element"),
    ];
    expect(items.map((item) => itemFilteredBy(item, ["period"]))).toEqual([[], [], []]);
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
});
