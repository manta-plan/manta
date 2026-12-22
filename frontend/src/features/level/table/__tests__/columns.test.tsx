// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { AttributesTable } from "../attributes-table";
import {
  columnSeries,
  columnStatistics,
  filterAndSort,
  filterKind,
  MAX_LISTED_VALUES,
  passes,
  SERIES_VALUE,
  type CellValue,
  type TableColumn,
} from "../columns";
import { formatCell } from "../format";
import { columnVisibility } from "../use-hidden-columns";
import {
  locationColumns,
  memberColumns,
  mixedColumns,
  type ColumnContext,
  type MemberEntry,
} from "../level-columns";
import { ALL_ENTITIES } from "../../level";
import type { Manifest } from "../../../project/lib/record-server/types";
import { OUTPUT, type LocationRow, type MixedRow } from "../table-queries";
import type { ColumnFilter } from "../../level-store";

vi.mock("../../../project/lib/record-data", () => ({
  useShownData: (key: string) => ({
    status: "ready",
    data:
      key === "level-table-entity"
        ? {
            properties: { ctype: "Generator" },
            attributes: ["p_nom", "carrier"].map((name) => ({
              name,
              bus: null,
              value: name === "p_nom" ? "100" : "wind",
              spec: { dims: ["entity"], dtype: name === "p_nom" ? "float" : "string" },
            })),
          }
        : null,
  }),
}));

describe("AttributesTable", () => {
  it("labels the edit action for changeable attributes in Build only", () => {
    const table = (inspect: boolean) =>
      renderToStaticMarkup(
        <AttributesTable
          entity="Wind"
          inspect={inspect}
          results={new Set()}
          hours={1}
          changes={null}
          parentLabel="Base"
          onChange={inspect ? null : vi.fn()}
        />,
      );
    const build = table(false);
    expect(build).toContain('aria-label="Edit p_nom in a draft scenario"');
    expect(build).toContain("Edit</button>");
    expect(build).not.toContain("Edit carrier");
    expect(table(true)).not.toContain("Edit</button>");
  });
});

interface Row {
  id: string;
  n: number | null;
  t: string | null;
}

const column = (kind: TableColumn<Row>["kind"], key: "n" | "t"): TableColumn<Row> => ({
  key,
  header: key,
  kind,
  value: (row) => row[key] as CellValue,
  render: () => null,
});
const rows: Row[] = [
  { id: "a", n: 3, t: "wind" },
  { id: "b", n: null, t: "solar" },
  { id: "c", n: 1, t: "wind" },
  { id: "d", n: 10, t: null },
];
const columns = [column("number", "n"), column("text", "t")];

describe("format", () => {
  it("rounds a cell to what the eye can use, with a dash for none", () => {
    expect(formatCell(null)).toBe("—");
    expect(formatCell(NaN)).toBe("—");
    expect(formatCell(1.2345)).toBe("1.2");
    expect(formatCell(1234.6)).toBe("1,235");
    expect(formatCell(0.0123, 3)).toBe("0.012");
  });
});

describe("filter", () => {
  it("passes a number inside a range, open at either end; not a non-number", () => {
    const range = (min: number | null, max: number | null): ColumnFilter => ({
      kind: "range",
      min,
      max,
    });
    expect(passes(range(2, 5), 3)).toBe(true);
    expect(passes(range(2, 5), 6)).toBe(false);
    expect(passes(range(2, null), 99)).toBe(true);
    expect(passes(range(2, 5), null)).toBe(false);
    expect(passes(range(null, null), null)).toBe(true);
  });

  it("passes listed values, with an empty value as the empty string", () => {
    const filter: ColumnFilter = { kind: "values", values: ["wind", ""] };
    expect(passes(filter, "wind")).toBe(true);
    expect(passes(filter, null)).toBe(true);
    expect(passes(filter, "solar")).toBe(false);
  });

  it.each([
    ["offwind*2050", "offwind-dc-2050", true],
    ["OFFWIND*2050", "DE0 0 offwind-ac-2050 new", true],
    ["offwind*2050", "offwind-dc-2040", false],
    ["2050*offwind", "offwind-dc-2050", false],
    ["wind*wind", "offwind", false],
    ["*2050", "solar-2050", true],
    ["*", "solar", true],
    ["a.c", "abc", false],
  ])("matches the parts of %s in order in %s: %s", (text, value, expected) => {
    expect(passes({ kind: "contains", text }, value)).toBe(expected);
  });

  it("matches a substring without regard to case", () => {
    expect(passes({ kind: "contains", text: "WIN" }, "wind")).toBe(true);
    expect(passes({ kind: "contains", text: "x" }, null)).toBe(false);
    expect(passes({ kind: "contains", text: "" }, null)).toBe(true);
    expect(passes(undefined, null)).toBe(true);
  });

  it("filters rows by every column's filter, hidden columns too", () => {
    const kept = filterAndSort(
      rows,
      columns,
      { t: { kind: "values", values: ["wind"] }, n: { kind: "range", min: 2, max: null } },
      null,
    );
    expect(kept.map((row) => row.id)).toEqual(["a"]);
  });
});

describe("sort", () => {
  it("sorts ascending and descending with empties last either way", () => {
    const asc = filterAndSort(rows, columns, {}, { column: "n", direction: "asc" });
    expect(asc.map((row) => row.id)).toEqual(["c", "a", "d", "b"]);
    const desc = filterAndSort(rows, columns, {}, { column: "n", direction: "desc" });
    expect(desc.map((row) => row.id)).toEqual(["d", "a", "c", "b"]);
  });

  it("sorts text naturally (BE2 before BE10)", () => {
    const named = [{ id: "BE10" }, { id: "BE2" }];
    const col: TableColumn<{ id: string }> = {
      key: "id",
      header: "id",
      kind: "text",
      value: (row) => row.id,
      render: () => null,
    };
    expect(
      filterAndSort(named, [col], {}, { column: "id", direction: "asc" }).map((row) => row.id),
    ).toEqual(["BE2", "BE10"]);
  });

  it("keeps the input order with no sort or an unknown column, and does not mutate", () => {
    expect(filterAndSort(rows, columns, {}, null)).toEqual(rows);
    expect(filterAndSort(rows, columns, {}, { column: "zzz", direction: "asc" })).toEqual(rows);
  });
});

describe("filterKind", () => {
  it("filters numbers by range", () => {
    expect(filterKind(columns[0], rows)).toEqual({ kind: "range" });
  });

  it("lists text values by count, then name", () => {
    expect(filterKind(columns[1], rows)).toEqual({
      kind: "values",
      counts: [
        ["wind", 2],
        ["", 1],
        ["solar", 1],
      ],
    });
  });

  it("falls back to Contains past the listing limit for text, not for series", () => {
    const many = Array.from({ length: MAX_LISTED_VALUES + 5 }, (_, i) => ({
      id: String(i),
      n: i,
      t: `v${i}`,
    }));
    expect(filterKind(column("text", "t"), many)).toEqual({ kind: "contains" });
    expect(filterKind(column("series", "t"), many).kind).toBe("values");
  });
});

describe("statistics", () => {
  it("summarises numbers over the rows given, counting missing", () => {
    const stats = columnStatistics(columns[0], rows);
    if (stats.kind !== "number") throw new Error("expected number statistics");
    expect(stats).toMatchObject({ n: 4, min: 1, max: 10, median: 3, unique: 3, missing: 1 });
    expect(stats.mean).toBeCloseTo(14 / 3);
    expect(stats.p25).toBe(2);
    expect(stats.p75).toBe(6.5);
    expect(stats.bins.reduce((a, b) => a + b, 0)).toBe(3);
    expect(stats.bins[stats.bins.length - 1]).toBe(1);
  });

  it("puts equal numbers in the first bin", () => {
    const stats = columnStatistics(columns[0], [{ id: "x", n: 5, t: null }]);
    if (stats.kind !== "number") throw new Error("expected number statistics");
    expect(stats.bins[0]).toBe(1);
  });

  it("says empty when there is no number, and counts the top text values", () => {
    expect(columnStatistics(columns[0], [{ id: "x", n: null, t: null }])).toEqual({
      kind: "empty",
      n: 1,
    });
    expect(columnStatistics(columns[1], rows)).toEqual({
      kind: "text",
      n: 4,
      unique: 3,
      top: [
        ["wind", 2],
        ["solar", 1],
        ["", 1],
      ],
    });
    expect(columnStatistics(columns[1], [rows[0], rows[1]])).toMatchObject({ top: [] });
  });
});

describe("columnSeries", () => {
  const series = (attribute: string, ctype = "Generator") => ({
    entity: "e",
    ctype,
    attribute,
    bus: null,
    unit: null,
  });
  const col: TableColumn<Row> = {
    ...columns[1],
    kind: "series",
    series: (row) => (row.t ? series(row.t) : null),
  };
  it("counts series and names the one attribute they share", () => {
    expect(columnSeries(col, [rows[0], rows[2], rows[1]])).toEqual({ count: 3, attribute: null });
    expect(columnSeries(col, [rows[0], rows[2]])).toEqual({
      count: 2,
      attribute: "Generator · wind",
    });
    expect(columnSeries(columns[0], rows)).toEqual({ count: 0, attribute: null });
  });
});

// ---- Columns per level

const manifest = {
  attributes: {
    p_nom: { unit: "MW", dtype: "float", dims: ["entity"] },
    p_max_pu: { unit: null, dtype: "float", dims: ["entity", "snapshot"] },
  },
} as unknown as Manifest;

const context = (inspect: boolean): ColumnContext => ({
  level: ALL_ENTITIES,
  inspect,
  hours: 168,
  period: "2030",
  carrier: (carrier) => ({ name: carrier ?? "—", color: null }),
  openLevel: () => {},
  manifest,
  changes: null,
  parentLabel: "base",
  results: new Set(),
  regionOf: () => null,
  openChange: null,
});

const mixed: MixedRow = {
  entity: "gen 1",
  ctype: "Generator",
  carrier: "solar",
  bus: "BE0 0",
  bus1: null,
  location: "BE0 0",
  location1: null,
  cap_attribute: "p_nom",
  capacity: 100,
  capacity_opt: 120,
  status: null,
  geometry: "point",
  profile: "p_max_pu",
  profile_constant: null,
  profile_is_series: true,
  peak: null,
  has_dispatch: true,
};

describe("member output", () => {
  it.each([
    ["Generator", "m.sign * p.value"],
    ["StorageUnit", "greatest(m.sign * p.value, 0)"],
    ["Load", "-m.sign * p.value"],
    ["Link", "p.value"],
    ["Line", "abs(p.value)"],
  ])("counts a %s's power at port 0 as %s", (ctype, output) => {
    expect(OUTPUT[ctype], "one-ports apply their sign, a load's demand counts positive").toBe(
      output,
    );
  });
});

describe("columns per level", () => {
  it("gives a mixed level its entity columns, capacity and profile; Inspect adds results", () => {
    const build = mixedColumns(context(false), [mixed]);
    expect(build.map((c) => c.key)).toEqual([
      "entity",
      "ctype",
      "carrier",
      "location",
      "bus",
      "geolocated",
      "capacity",
      "profile",
    ]);
    const inspect = mixedColumns(context(true), [mixed]);
    expect(inspect.slice(0, 3).map((c) => c.key)).toEqual(["entity", "optimised", "dispatch"]);
    expect(inspect.filter((c) => c.source === "result").map((c) => c.key)).toEqual([
      "optimised",
      "dispatch",
    ]);
    expect(columnVisibility(inspect, [], []).hidden).toEqual(
      new Set(["Capacity", "p_max_pu / p_set"]),
    );
    expect(columnVisibility(build, [], []).hidden.size).toBe(0);
  });

  it("remembers restored Inspect inputs separately from Build and other levels", () => {
    const inspect = mixedColumns(context(true), [{ ...mixed, status: "candidate" }]);
    const saved = ["Carrier", "Capacity"];
    const initial = columnVisibility(inspect, saved, ["Demand p_set"]);
    expect(initial.hidden).toEqual(new Set([...saved, "Status", "p_max_pu / p_set"]));
    const restored = initial.preferences(
      [...initial.hidden].filter((header) => header !== "Capacity"),
    );
    expect(restored.saved).toEqual(saved);
    expect(restored.visibleInputs).toEqual(["Demand p_set", "Capacity"]);
    const reopened = columnVisibility(inspect, restored.saved, restored.visibleInputs);
    expect(reopened.hidden.has("Capacity")).toBe(false);
    expect(reopened.preferences([...reopened.hidden, "Capacity"]).visibleInputs).toEqual([
      "Demand p_set",
    ]);
    const all = reopened.preferences([]);
    expect(columnVisibility(inspect, all.saved, all.visibleInputs).hidden.size).toBe(0);
    expect(
      columnVisibility(mixedColumns(context(false), [mixed]), all.saved, all.visibleInputs).hidden,
    ).toEqual(new Set(["Capacity"]));
  });

  it("shows a component's optimised values and dispatch ahead of its input attributes", () => {
    const entry: MemberEntry = {
      ...mixed,
      energy: 100,
      values: new Map(
        ["p", "p_max_pu"].map((attribute) => [
          attribute,
          [{ entity: mixed.entity, attribute, bus: mixed.bus, constant: null, is_series: true }],
        ]),
      ),
    };
    const members = memberColumns(
      { ...context(true), results: new Set(["p"]) },
      [entry],
      "Generator",
    );
    expect(members.filter((c) => c.source === "result").map((c) => c.key)).toEqual([
      "optimised",
      "energy",
      "result:p",
    ]);
    expect(members.filter((c) => c.source === "input").map((c) => c.key)).toEqual(
      expect.arrayContaining(["attr:p_nom", "attr:p_max_pu"]),
    );
  });

  it("reads a load's capacity as its peak, and a series profile as a chip value", () => {
    const [capacity, profile] = mixedColumns(context(false), [mixed]).slice(-2);
    expect(capacity.headerHelp).toContain("peak demand");
    expect(capacity.value(mixed)).toBe(100);
    expect(capacity.value({ ...mixed, ctype: "Load", peak: 55 })).toBe(55);
    expect(profile.value(mixed)).toBe(SERIES_VALUE);
    expect(profile.series?.(mixed)).toMatchObject({ entity: "gen 1", attribute: "p_max_pu" });
    const constant = { ...mixed, profile_is_series: false, profile_constant: "0.9" };
    expect(profile.series?.(constant)).toBeNull();
    expect(profile.value(constant)).toBe("0.9");
  });

  it("explains input status separately from optimised capacity across entity tables", () => {
    const candidate = { ...mixed, status: "candidate", capacity: 0 };
    const load = { ...mixed, ctype: "Load", status: null, capacity_opt: null };
    const inspect = mixedColumns(context(true), [candidate, load]);
    const status = inspect.find((column) => column.key === "status")!;
    const result = inspect.find((column) => column.key === "optimised")!;
    expect(status.value(candidate)).toBe("candidate");
    expect(status.value(load)).toBeNull();
    for (const term of ["existing", "estimate", "candidate", "Loads"]) {
      expect(status.headerHelp).toContain(term);
    }
    expect(result.header).toBe("Optimised capacity");
    expect(result.headerHelp).toContain("Total capacity");
    expect(result.value(candidate)).toBe(120);
    expect(result.value(load)).toBeNull();

    const entries = [{ ...candidate, energy: null, values: new Map() }];
    const build = memberColumns(context(false), entries, "Generator");
    expect(build.find((column) => column.key === "status")?.headerHelp).toBe(status.headerHelp);
    const members = memberColumns(context(true), entries, "Generator");
    expect(members.find((column) => column.key === "optimised")?.headerHelp).toBe(
      result.headerHelp,
    );
  });

  it("shows no Status column unless some row has one, and Geolocated reads site or route", () => {
    expect(mixedColumns(context(false), [mixed]).some((c) => c.key === "status")).toBe(false);
    const withStatus = mixedColumns(context(false), [{ ...mixed, status: "existing" }]);
    expect(withStatus.some((c) => c.key === "status")).toBe(true);
    const geo = withStatus.find((c) => c.key === "geolocated")!;
    expect(geo.value(mixed)).toBe("site");
    expect(geo.value({ ...mixed, geometry: "route" })).toBe("route");
    expect(geo.value({ ...mixed, geometry: null })).toBeNull();
  });

  it("makes a location table with a region, buses count and, on Inspect, the price and shed series", () => {
    const location: LocationRow = {
      location: "BE0 0",
      buses: [{ bus: "BE0 0", carrier: "AC" }],
      entities: 4,
      located: 2,
      gen_capacity: 10,
      gen_capacity_opt: 12,
      peak_demand: 5,
      lines: 1,
      demand_load: "load 1",
      price_bus: "BE0 0",
      shed_bus: "BE0 0",
    };
    const build = locationColumns(context(false));
    expect(build.map((c) => c.key)).not.toContain("marginal_price");
    expect(build.find((c) => c.key === "buses")!.value(location)).toBe(1);
    expect(build.find((c) => c.key === "demand")!.series?.(location)).toMatchObject({
      entity: "load 1",
      attribute: "p_set",
    });
    const inspect = locationColumns(context(true));
    expect(inspect.slice(0, 4).map((c) => [c.key, c.source])).toEqual([
      ["location", undefined],
      ["gen_capacity_opt", "result"],
      ["marginal_price", "result"],
      ["p_shed", "result"],
    ]);
    expect(columnVisibility(inspect, [], []).hidden).toEqual(
      new Set(["Gen. capacity [MW]", "Peak demand [MW]", "Demand p_set"]),
    );
    expect(inspect.find((c) => c.key === "marginal_price")!.series?.(location)).toMatchObject({
      ctype: "Bus",
      attribute: "marginal_price",
    });
    const shed = inspect.find((c) => c.key === "p_shed")!;
    expect(shed.header).toBe("p_shed [MW]");
    expect(shed.series?.(location)).toMatchObject({
      ctype: "Bus",
      attribute: "p_shed",
      unit: "MW",
    });
    expect(shed.series?.({ ...location, shed_bus: null })).toBeNull();
  });

  it("gives a members table's number columns a cell edit that names the entity and prefills its value", () => {
    const manifestWith = {
      attributes: {
        p_nom: { unit: "MW", dtype: "float", dims: ["entity"] },
        p_max_pu: { unit: null, dtype: "float", dims: ["entity", "snapshot"] },
        carrier: { dtype: "string", dims: ["entity"] },
      },
    } as unknown as Manifest;
    const entry = (): MemberEntry => ({
      ...mixed,
      cap_attribute: "p_nom",
      energy: null,
      values: new Map([
        [
          "p_nom",
          [{ entity: "gen 1", attribute: "p_nom", bus: null, constant: "100", is_series: false }],
        ],
        [
          "p_max_pu",
          [
            {
              entity: "gen 1",
              attribute: "p_max_pu",
              bus: null,
              constant: "0.8",
              is_series: true,
            },
          ],
        ],
        [
          "carrier",
          [{ entity: "gen 1", attribute: "carrier", bus: null, constant: "x", is_series: false }],
        ],
      ]),
    });
    const entries = [entry()];
    const columns = memberColumns(
      { ...context(false), manifest: manifestWith },
      entries,
      "Generator",
    );
    const pNom = columns.find((c) => c.key === "attr:p_nom")!;
    expect(pNom.edit?.(entries[0])).toEqual({
      attribute: "p_nom",
      value: "100",
      series: false,
      target: {
        kind: "entity",
        entity: "gen 1",
        ctype: "Generator",
        carrier: "solar",
        location: "BE0 0",
      },
    });
    const profile = columns.find((c) => c.key === "attr:p_max_pu")!;
    expect(profile.edit?.(entries[0])).toMatchObject({
      attribute: "p_max_pu",
      series: true,
      value: null,
    });
    expect(
      columns.find((c) => c.key === "attr:carrier")!.edit,
      "a label is not editable",
    ).toBeUndefined();
    expect(
      columns.find((c) => c.key === "entity")!.edit,
      "an entity column is not editable",
    ).toBeUndefined();
  });
});
