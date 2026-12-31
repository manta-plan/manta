// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { afterEach, describe, expect, it, vi } from "vitest";
import { RecordHandle } from "../../../project/lib/record-server/handle";
import { ALL_ENTITIES } from "../../level";
import { baseScope, type QueryContext } from "../../level-sql";
import { busCarrierOrder } from "../graph/graph-data";
import { graphViewBox, labelLines } from "../graph/graph-look";
import {
  ASSET_MIN_SPAN,
  LEVEL_PADDING,
  assetBounds,
  boundsOf,
  cameraBounds,
  locationPoints,
  padBounds,
  recordBounds,
  selectionBounds,
  type Bounds,
  type LngLat,
} from "../map/map-geo";
import {
  LINE_COLOURING_OPTIONS,
  REGION_SHADING_ROWS,
  needsResults,
  rampColor,
  regionShadingLabel,
} from "../map/map-layer-store";
import { lineSql, regionSql } from "../map/map-shading";
import { branchWidth, unlitLineOpacity } from "../map/map-style";
import {
  highlightOf,
  isMissingRelation,
  levelOnlyScope,
  lineEndsOf,
  loadLocationCountries,
  mapSummaryOf,
  mostCommonCountry,
  routePoints,
  type BranchRow,
  type BusRow,
  type Highlight,
} from "../map-graph-data";
import { mapSummaryText } from "../map/map-summary";

const handle = new RecordHandle("project", "store", "rec", new Map());
const context = (shedding: string): QueryContext => ({
  handle,
  scope: { level: ALL_ENTITIES, period: "2030", timeWindow: null },
  roles: { variable: [], shedding },
});

const bus = (name: string, location: string, x: number, y: number, carrier = "AC"): BusRow => ({
  bus: name,
  carrier,
  location,
  x,
  y,
});

const buses = [
  bus("BE0 1 H2", "BE0 1", 4.4, 50.8, "H2"),
  bus("BE0 1", "BE0 1", 4.5, 50.9),
  bus("BE0 2", "BE0 2", 5.1, 50.6),
  bus("BE0 3", "BE0 3", Number.NaN, 50.6),
];

describe("map geometry", () => {
  it("waits for the new entity or level before moving the camera", () => {
    const record: Bounds = [
      [0, 0],
      [10, 10],
    ];
    const level: Bounds = [
      [1, 1],
      [5, 5],
    ];
    const first: Bounds = [
      [2, 2],
      [3, 3],
    ];
    const next: Bounds = [
      [3, 3],
      [4, 4],
    ];
    expect(cameraBounds(first, level, record)).toEqual(first);
    expect(cameraBounds("loading", level, record)).toBeNull();
    expect(cameraBounds(next, level, record)).toEqual(next);
    expect(cameraBounds(null, "loading", record)).toBeNull();
    expect(cameraBounds(null, level, record)).toEqual(level);
    expect(cameraBounds(null, null, record)).toEqual(record);
  });

  it("places a location at the bus named after it, else its first with coordinates", () => {
    const points = locationPoints(buses);
    expect(points.get("BE0 1")).toEqual([4.5, 50.9]);
    expect(points.get("BE0 2")).toEqual([5.1, 50.6]);
    expect(points.has("BE0 3")).toBe(false);
  });

  it("bounds points, and none for no points", () => {
    expect(
      boundsOf([
        [1, 5],
        [3, 2],
      ]),
    ).toEqual([
      [1, 2],
      [3, 5],
    ]);
    expect(boundsOf([])).toBeNull();
  });

  it("frames every part of the regions and buses beyond their outlines", () => {
    const island = (x: number, y: number) => [
      [
        [x, y],
        [x + 1, y],
        [x, y + 1],
        [x, y],
      ],
    ];
    const record = recordBounds(
      [[19, 45]],
      [
        { geometry: { type: "Polygon", coordinates: island(13, 46) } },
        { geometry: { type: "MultiPolygon", coordinates: [island(15, 44), island(16, 41)] } },
      ],
    );
    const expected = padBounds(
      [
        [13, 41],
        [19, 47],
      ],
      0.04,
    );
    expect(record).toEqual(expected);
  });

  it("keeps the bus extent for a record without regions and skips an empty record", () => {
    const points: Bounds = [
      [4, 50],
      [6, 51],
    ];
    expect(recordBounds(points, [])).toEqual(padBounds(points, 0.04));
    expect(recordBounds([], [])).toBeNull();
  });

  it("pads bounds by a share of the larger side, at least min degrees across", () => {
    const [[w, s], [e, n]] = padBounds(
      [
        [0, 0],
        [2, 1],
      ],
      0.5,
    );
    expect([w, s, e, n]).toEqual([-1, -1, 3, 2]);
    const [[w2], [e2]] = padBounds(
      [
        [1, 1],
        [1, 1],
      ],
      0,
      0.08,
    );
    expect(e2 - w2).toBeCloseTo(0.08);
  });

  it("joins the parts of a multilinestring into one route", () => {
    expect(routePoints("LINESTRING(0 0, 1 1)")).toEqual([
      [0, 0],
      [1, 1],
    ]);
    expect(routePoints("MULTILINESTRING((0 0, 1 1), (2 2, 3 3))")).toHaveLength(4);
    expect(routePoints("POINT(1 1)")).toEqual([]);
  });
});

describe("the box a click flies to", () => {
  const points = new Map<string, LngLat>([
    ["A", [4, 50]],
    ["B", [5, 51]],
    ["C", [6, 50]],
    ["D", [8, 52]],
  ]);
  const branch = (
    entity: string,
    location0: string,
    location1: string,
    ctype = "Line",
  ): BranchRow => ({
    entity,
    ctype,
    carrier: "AC",
    bus0: location0,
    bus1: location1,
    location0,
    location1,
    capacity: null,
    capacity_opt: null,
  });
  const branches = [branch("AB", "A", "B"), branch("CD", "C", "D"), branch("K", "A", "D", "Link")];
  const routes = new Map<string, LngLat[]>([
    [
      "CD",
      [
        [6, 50],
        [7, 49],
        [8, 52],
      ],
    ],
  ]);
  const bounds = (locations: string[], lines: string[]) =>
    selectionBounds({ locations, lines }, points, branches, routes);

  it("is null for an empty selection, or one with no place", () => {
    expect(bounds([], [])).toBeNull();
    expect(bounds(["nowhere"], [])).toBeNull();
  });

  it("frames one location with the far ends of its Lines, as its level did, not its Links", () => {
    expect(bounds(["A"], [])).toEqual(
      padBounds(
        [
          [4, 50],
          [5, 51],
        ],
        LEVEL_PADDING,
      ),
    );
    const alone = selectionBounds({ locations: ["A"], lines: [] }, points, [], null);
    const [[west], [east]] = alone!;
    expect(east - west, "a lone point still gets a size").toBeGreaterThan(0);
  });

  it("frames two locations together", () => {
    expect(bounds(["A", "C"], [])).toEqual(
      padBounds(
        [
          [4, 50],
          [8, 52],
        ],
        LEVEL_PADDING,
      ),
    );
  });

  it("frames a line by its ends, padded like a focused line", () => {
    expect(bounds([], ["AB"])).toEqual(
      padBounds(
        [
          [4, 50],
          [5, 51],
        ],
        0.35,
        0.05,
      ),
    );
  });

  it("frames a line along its route", () => {
    expect(bounds([], ["CD"])).toEqual(
      padBounds(
        [
          [6, 49],
          [8, 52],
        ],
        0.35,
        0.05,
      ),
    );
  });

  it("frames a location and a line together, padded like a line", () => {
    expect(bounds(["B"], ["CD"])).toEqual(
      padBounds(
        [
          [4, 49],
          [8, 52],
        ],
        0.35,
        0.05,
      ),
    );
  });
});

describe("the box that frames an asset", () => {
  const points = new Map<string, LngLat>([
    ["Home", [10, 50]],
    ["West", [9, 50]],
    ["North", [10, 51.5]],
    ["Far", [10, 70]],
    ["Unconnected", [10.2, 49.8]],
  ]);
  const branch = (entity: string, ctype: string, location0: string, location1: string) =>
    ({ entity, ctype, location0, location1 }) as BranchRow;
  const network = [
    branch("L1", "Line", "Home", "West"),
    branch("L2", "Line", "Home", "West"),
    branch("K1", "Link", "North", "Home"),
  ];
  const site: LngLat = [10.05, 50.02];
  const framed = (...at: LngLat[]) => padBounds(boundsOf(at)!, LEVEL_PADDING, ASSET_MIN_SPAN);

  it("frames the site, its bus and the locations its lines and links go to", () => {
    expect(assetBounds(["Home"], [site], points, network)).toEqual(
      framed([10, 50], site, [9, 50], [10, 51.5]),
    );
    expect(assetBounds(["Home"], [], points, network), "an asset without a site").toEqual(
      framed([10, 50], [9, 50], [10, 51.5]),
    );
  });

  it("leaves out the end of a link far longer than the others", () => {
    const withFar = [...network, branch("K2", "Link", "Home", "Far")];
    expect(assetBounds(["Home"], [site], points, withFar)).toEqual(
      assetBounds(["Home"], [site], points, network),
    );
    expect(
      assetBounds(["Home"], [], points, [branch("K2", "Link", "Home", "Far")]),
      "the only connection is kept, however long",
    ).toEqual(framed([10, 50], [10, 70]));
  });

  it("frames the nearest locations when nothing is connected or the bus is virtual", () => {
    const nearest = framed([10, 50], [10.2, 49.8], [9, 50], [10, 51.5]);
    const isolated = new Map([...points].filter(([name]) => name !== "North"));
    expect(
      assetBounds(["Home"], [], isolated, []),
      "Far is over twice as far as the median of the three nearest",
    ).toEqual(framed([10, 50], [10.2, 49.8], [9, 50]));
    expect(assetBounds(["Home"], [], points, null), "branches that failed to load").toEqual(
      nearest,
    );
    expect(assetBounds(["EU"], [[10, 50]], points, network), "a virtual bus has no point").toEqual(
      framed([10, 50], [10.2, 49.8]),
    );
  });

  it("is never narrower than the minimum, so a dense network shows around it", () => {
    const [[west, south], [east, north]] = assetBounds(
      ["Home"],
      [],
      new Map<string, LngLat>([
        ["Home", [10, 50]],
        ["Near", [10.01, 50]],
      ]),
      [branch("L1", "Line", "Home", "Near")],
    )!;
    expect(east - west).toBeGreaterThanOrEqual(ASSET_MIN_SPAN);
    expect(north - south).toBeGreaterThanOrEqual(ASSET_MIN_SPAN);
  });

  it("frames a line or link between locations by its own ends", () => {
    expect(assetBounds(["Home", "West"], [], points, network)).toEqual(framed([10, 50], [9, 50]));
  });

  it("is null for an asset with no place", () => {
    expect(assetBounds(["EU"], [], points, network)).toBeNull();
    expect(assetBounds([], [], new Map(), null)).toBeNull();
  });
});

describe("unlitLineOpacity", () => {
  it("draws the unlit network stronger for an entity than at the other levels", () => {
    expect(unlitLineOpacity("entity")).toBeGreaterThan(unlitLineOpacity("location"));
    expect(unlitLineOpacity("bus")).toBe(unlitLineOpacity("location"));
  });
});

describe("graph helpers", () => {
  it("orders bus carriers by own-named buses first, then by count", () => {
    expect(busCarrierOrder(buses)).toEqual(["AC", "H2"]);
    expect(busCarrierOrder([])).toEqual([]);
  });

  it("keeps the full carrier and neighbouring bus names on separate lines", () => {
    expect(() => labelLines("AC", 0)).toThrow(RangeError);
    expect(labelLines("AC", 8)).toEqual(["AC"]);
    expect(labelLines("Hydrogen Storage", 8)).toEqual(["Hydrogen", " Storage"]);
    expect(labelLines("virtual_relation/5203281:1-220", 27)).toEqual([
      "virtual_relation/",
      "5203281:1-220",
    ]);
  });

  it("wraps an unbroken ID without losing its suffix or splitting a code point", () => {
    expect(labelLines("abc🌍12345", 4)).toEqual(["abc🌍", "1234", "5"]);
  });

  it("fits labels beyond each edge with padding and preserves an already fitting view", () => {
    expect(graphViewBox(660, 400, { x: -9, y: -5, width: 713, height: 427 })).toEqual([
      -19, -15, 733, 447,
    ]);
    expect(graphViewBox(660, 400, { x: 20, y: 10, width: 605, height: 370 })).toEqual([
      0, 0, 660, 400,
    ]);
  });
});

describe("what the level highlights", () => {
  const branches: BranchRow[] = [
    {
      entity: "L1",
      ctype: "Line",
      carrier: "AC",
      bus0: "BE0 1",
      bus1: "BE0 2",
      location0: "BE0 1",
      location1: "BE0 2",
      capacity: 100,
      capacity_opt: null,
    },
  ];
  const row = { locations: ["BE0 1"], buses: ["BE0 1"], lines: [], members: 3 };

  it("lights everything at the all levels", () => {
    const h = highlightOf(ALL_ENTITIES, row, buses, branches);
    expect(h.all).toBe(true);
    expect(h.lines.has("L1")).toBe(true);
    expect(h.locations.has("BE0 2")).toBe(true);
  });

  it("lights a location's own buses, and a bus's location", () => {
    const loc = highlightOf({ kind: "location", location: "BE0 1" }, row, buses, branches);
    expect([...loc.buses].sort()).toEqual(["BE0 1", "BE0 1 H2"]);
    const one = highlightOf({ kind: "bus", bus: "BE0 2", location: null }, row, buses, branches);
    expect([...one.locations]).toEqual(["BE0 2"]);
  });

  it("lights both ends of a Line entity", () => {
    const h = highlightOf({ kind: "entity", entity: "L1" }, row, buses, branches);
    expect([...h.locations].sort()).toEqual(["BE0 1", "BE0 2"]);
    expect(h.buses.has("BE0 2")).toBe(true);
  });

  it("lights every destination of a Link entity without including nearby lines", () => {
    const link = { ...branches[0], entity: "K1", ctype: "Link", carrier: "DC" };
    const h = highlightOf({ kind: "entity", entity: "K1" }, row, buses, [
      ...branches,
      link,
      { ...link, location1: "BE0 3", bus1: "BE0 3 H2" },
    ]);
    expect([...h.locations].sort()).toEqual(["BE0 1", "BE0 2", "BE0 3"]);
    expect([...h.buses].sort()).toEqual(["BE0 1", "BE0 2", "BE0 3 H2"]);
    expect([...h.lines]).toEqual(["K1"]);
  });

  it("keeps a local Link on its own location", () => {
    const h = highlightOf({ kind: "entity", entity: "local" }, row, buses, branches);
    expect([...h.locations]).toEqual(["BE0 1"]);
    expect(h.lines.size).toBe(0);
  });

  it("lights only the selected locations, their buses and the members' lines, whatever the level", () => {
    const selectionRow = { locations: ["BE0 2"], buses: ["BE0 2"], lines: ["L1"], members: 5 };
    for (const level of [ALL_ENTITIES, { kind: "location", location: "BE0 1" } as const]) {
      const h = highlightOf(level, selectionRow, buses, branches, {
        locations: ["BE0 1", "BE0 2"],
        lines: [],
      });
      expect(h.all, "a selection never lights everything").toBe(false);
      expect([...h.locations].sort()).toEqual(["BE0 1", "BE0 2"]);
      expect([...h.buses].sort()).toEqual(["BE0 1", "BE0 1 H2", "BE0 2"]);
      expect([...h.lines]).toEqual(["L1"]);
      expect(h.members).toBe(5);
    }
    expect(
      highlightOf(ALL_ENTITIES, row, buses, branches, { locations: [], lines: [] }).all,
      "an empty selection is the level's highlight",
    ).toBe(true);
  });

  it("lights a selected line's end locations for the map, not as selected locations", () => {
    const lineRow = { locations: ["BE0 1"], buses: ["BE0 1", "BE0 2"], lines: ["L1"], members: 1 };
    const h = highlightOf(ALL_ENTITIES, lineRow, buses, branches, { locations: [], lines: ["L1"] });
    expect([...h.lines]).toEqual(["L1"]);
    expect([...h.lineEndLocations].sort(), "both ends lit on the map").toEqual(["BE0 1", "BE0 2"]);
    expect(h.locations.size, "the ends are not selected").toBe(0);
    expect(h.buses.size).toBe(0);
  });

  it("lights a selected Link's end locations too", () => {
    const link: BranchRow = { ...branches[0], entity: "K1", ctype: "Link", location1: "BE0 3" };
    const linkRow = { locations: ["BE0 1"], buses: ["BE0 1"], lines: [], members: 1 };
    const h = highlightOf(ALL_ENTITIES, linkRow, buses, [...branches, link], {
      locations: [],
      lines: ["K1"],
    });
    expect([...h.lineEndLocations].sort()).toEqual(["BE0 1", "BE0 3"]);
    expect(h.locations.size).toBe(0);
  });

  it("lights no line ends without a selected line", () => {
    expect(highlightOf(ALL_ENTITIES, row, buses, branches).lineEndLocations.size).toBe(0);
    expect(
      highlightOf(ALL_ENTITIES, row, buses, branches, { locations: ["BE0 2"], lines: [] })
        .lineEndLocations.size,
      "a selected location lights no line's ends",
    ).toBe(0);
  });

  it("lights a selected line and a selected location together", () => {
    const both = highlightOf({ kind: "location", location: "BE0 2" }, row, buses, branches, {
      locations: ["BE0 2"],
      lines: ["L1"],
    });
    expect([...both.locations]).toEqual(["BE0 2"]);
    expect([...both.lines]).toEqual(["L1"]);
    expect([...both.buses]).toEqual(["BE0 2"]);
  });

  it("drops the selection, locations and lines, for what the map frames", () => {
    const scope = {
      level: ALL_ENTITIES,
      period: "2030",
      timeWindow: null,
      locations: ["A"],
      lines: ["L1"],
    };
    expect(levelOnlyScope(scope)).toMatchObject({ locations: [], lines: [] });
    expect(baseScope(scope)).toMatchObject({ locations: [], lines: [] });
  });

  it("drops the level's filters for what the whole map reads", () => {
    const scope = {
      level: { kind: "location" as const, location: "BE0 1" },
      period: "2030",
      timeWindow: null,
      locations: ["BE0 1"],
      filter: { kind: "component" as const, ctype: "Generator" },
    };
    expect(baseScope(scope)).toEqual({
      level: ALL_ENTITIES,
      period: "2030",
      timeWindow: null,
      locations: [],
      lines: [],
      filter: null,
    });
    expect(levelOnlyScope(scope).locations).toEqual([]);
    expect(levelOnlyScope(scope).level).toBe(scope.level);
    // The highlight keeps the cross-tree filter: Generators at a location light only theirs.
    expect(levelOnlyScope(scope).filter).toBe(scope.filter);
  });
});

describe("layer shading", () => {
  it("has a query for every region shading and line colouring, in the handle's revision", () => {
    for (const { options } of REGION_SHADING_ROWS) {
      for (const option of options) {
        for (const withResults of [false, true]) {
          const { sql } = regionSql(context("load"), option.id, withResults);
          expect(sql.length).toBeGreaterThan(0);
          // Every relation is qualified; none is bare.
          expect(sql.replaceAll(handle.prefix, "rec")).not.toMatch(
            /FROM (attributes|properties|manta)\./,
          );
        }
      }
    }
    for (const option of LINE_COLOURING_OPTIONS)
      expect(lineSql(handle, option.id, true).sql).toContain("e.entity AS key");
  });

  it("reads the optimised capacity only with results", () => {
    expect(regionSql(context("load"), "generator-capacity", false).sql).not.toContain(
      "capacity_opt",
    );
    expect(regionSql(context("load"), "generator-capacity", true).sql).toContain(
      "coalesce(e.capacity_opt, e.capacity)",
    );
    expect(regionSql(context("load"), "generator-capacity", true).unit).toBe("MW, optimised");
    expect(lineSql(handle, "capacity", false).unit).toBe("MVA");
  });

  it.each(["generator-capacity", "generator-utilisation"] as const)(
    "leaves the shedding generators out of %s",
    (shading) => {
      expect(regionSql(context("VOLL"), shading, true).sql).toContain(
        "e.carrier IS DISTINCT FROM 'VOLL'",
      );
    },
  );

  it("reads storage volume from max_hours through the attribute summary", () => {
    expect(regionSql(context("load"), "storage-volume", false).sql).toContain(
      `${handle.prefix}.attribute_summary`,
    );
  });

  it("marks the shadings that need run results", () => {
    expect(needsResults("generator-utilisation")).toBe(true);
    expect(needsResults("generator-capacity")).toBe(false);
    expect(needsResults("loading")).toBe(true);
    expect(regionShadingLabel("bus-price")).toBe("Bus · Mean price");
  });

  it("runs the colour ramp through viridis, from dark purple to yellow", () => {
    expect(rampColor(0)).toBe("#440154");
    expect(rampColor(0.25), "the dev/color.png stop for -0.5").toBe("#3b528b");
    expect(rampColor(0.5), "the dev/color.png stop for 0").toBe("#21908c");
    expect(rampColor(0.75), "the dev/color.png stop for 0.5").toBe("#5dc863");
    expect(rampColor(0.125), "halfway between the first two stops").toBe("#402a70");
    expect(rampColor(1)).toBe("#fde725");
  });

  it("clamps the colour ramp to its ends", () => {
    expect(rampColor(-1)).toBe(rampColor(0));
    expect(rampColor(5)).toBe(rampColor(1));
    expect(rampColor(Number.NaN), "no value reads as the low end").toBe(rampColor(0));
  });
});

describe("branchWidth", () => {
  it("draws an unlit line at 1.5 px whatever its capacity", () => {
    expect(branchWidth(false, 0, null)).toBe(1.5);
    expect(branchWidth(false, 50_000, null), "capacity widens only lit lines").toBe(1.5);
  });

  it("widens a lit line with capacity from 2 px, capped at 7 px", () => {
    expect(branchWidth(true, 0, null)).toBe(2);
    expect(branchWidth(true, 4000, null)).toBe(4);
    expect(branchWidth(true, 50_000, null), "a very large line stays at the cap").toBe(7);
  });

  it("widens a coloured line with its ramp position, from 2 to 6 px", () => {
    expect(branchWidth(true, 50_000, 0), "colouring ignores lit and capacity").toBe(2);
    expect(branchWidth(false, 0, 0.5)).toBe(4);
    expect(branchWidth(false, 0, 1)).toBe(6);
  });
});

describe("isMissingRelation", () => {
  it("is true only for a missing manta.entity_geometry", () => {
    expect(
      isMissingRelation(
        new Error("Catalog Error: Table with name entity_geometry does not exist!"),
      ),
    ).toBe(true);
    expect(isMissingRelation(new Error("Query timed out"))).toBe(false);
    expect(isMissingRelation(new Error("Table with name bus does not exist"))).toBe(false);
  });
});

describe("map summary", () => {
  const branch = (
    entity: string,
    location0: string,
    location1: string,
    ctype = "Line",
  ): BranchRow => ({
    entity,
    ctype,
    carrier: "AC",
    bus0: location0,
    bus1: location1,
    location0,
    location1,
    capacity: null,
    capacity_opt: null,
  });
  const branches = [
    branch("L1", "BE0 1", "BE0 2"),
    branch("L2", "BE0 2", "BE0 3"),
    branch("K1", "BE0 1", "BE0 3", "Link"),
  ];
  const highlight = (lines: string[], locations: string[], members = 4): Highlight => ({
    all: false,
    locations: new Set(locations),
    buses: new Set(locations),
    lines: new Set(lines),
    lineEndLocations: new Set(),
    members,
  });

  it("counts far line ends the level doesn't highlight", () => {
    expect([...lineEndsOf(highlight(["L1", "L2"], ["BE0 2"]), branches)].sort()).toEqual([
      "BE0 1",
      "BE0 3",
    ]);
    expect(lineEndsOf({ ...highlight(["L1"], []), all: true }, branches).size).toBe(0);
    // Links aren't lines.
    expect(lineEndsOf(highlight(["K1"], []), branches).size).toBe(0);
  });

  it("summarises buses, lines and sited entities", () => {
    const summary = mapSummaryOf(
      { kind: "location", location: "BE0 2" },
      highlight(["L1"], ["BE0 2"], 202),
      buses,
      branches,
      [],
    );
    expect(summary).toEqual({
      buses: 1,
      allBuses: 4,
      lineEnds: 1,
      lines: 1,
      allLines: 2,
      located: 0,
      members: 202,
    });
    expect(mapSummaryText(summary, true)).toBe(
      "1 of 4 buses, 1 line ends · 1 of 2 lines · 0 of 202 entities have their own location",
    );
  });

  it("counts only the selection when only a line is selected, not its lit end locations", () => {
    const lineRow = { locations: ["BE0 1"], buses: ["BE0 1", "BE0 2"], lines: ["L1"], members: 1 };
    const h = highlightOf(ALL_ENTITIES, lineRow, buses, branches, { locations: [], lines: ["L1"] });
    expect(mapSummaryOf(ALL_ENTITIES, h, buses, branches, null)).toMatchObject({
      buses: 0,
      lines: 1,
      lineEnds: 2,
      members: 1,
    });
  });

  it("counts every line for All entities, one member for an entity, no siting without geometry", () => {
    const all = mapSummaryOf(
      { kind: "all-entities" },
      { ...highlight([], []), all: true },
      buses,
      branches,
      null,
    );
    expect(all).toMatchObject({ lines: 2, allLines: 2, located: null });
    expect(mapSummaryText(all, true)).toBe("0 of 4 buses · 2 of 2 lines");
    const one = mapSummaryOf({ kind: "entity", entity: "L1" }, highlight([], []), buses, null, [
      { entity: "L1", ctype: "Line", carrier: null, location: null, lon: 0, lat: 0 },
    ]);
    expect(one).toMatchObject({ members: 1, located: 1, allLines: 0 });
    expect(mapSummaryText(one, false)).toContain(
      "1 of 1 entities have their own location; siting hidden",
    );
    expect(mapSummaryText(one, true)).toContain("; dashed lines join them to their bus");
  });
});

describe("loadLocationCountries", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("maps each location to its buses' most common country, in the handle's revision", async () => {
    const serverQuery = vi.spyOn(handle, "serverQuery").mockResolvedValueOnce([
      { location: "HR0 1", country: "HR", buses: 3 },
      { location: "HR0 1", country: "SI", buses: 1 },
      { location: "SI0 1", country: "SI", buses: 2 },
    ]);
    const countries = await loadLocationCountries(handle);
    expect(countries).toEqual(
      new Map([
        ["HR0 1", "HR"],
        ["SI0 1", "SI"],
      ]),
    );
    const sql = String(serverQuery.mock.calls[0][0]);
    expect(sql, "reads the revision's views").toContain(handle.name("manta.bus_location"));
    expect(sql).toContain(handle.name("properties.bus"));
    expect(sql, "counts buses per location and country").toContain(
      "GROUP BY bl.location, b.country",
    );
    expect(sql, "skips virtual buses").toContain("NOT bl.virtual");
    expect(sql, "skips empty countries").toContain("b.country <> ''");
  });

  it("is empty when no bus has a country", async () => {
    vi.spyOn(handle, "serverQuery").mockResolvedValueOnce([]);
    expect(await loadLocationCountries(handle)).toEqual(new Map());
  });

  it("is empty, not an error, when properties.bus has no country column", async () => {
    vi.spyOn(handle, "serverQuery").mockRejectedValueOnce(
      new Error('Binder Error: Referenced column "country" not found in FROM clause!'),
    );
    expect(await loadLocationCountries(handle)).toEqual(new Map());
  });

  it("is empty when DuckDB names the missing column on the bus table", async () => {
    vi.spyOn(handle, "serverQuery").mockRejectedValueOnce(
      new Error('Binder Error: Table "b" does not have a column named "country"'),
    );
    expect(await loadLocationCountries(handle)).toEqual(new Map());
  });

  it("throws any other failure, so the read shows as an error", async () => {
    vi.spyOn(handle, "serverQuery").mockRejectedValueOnce(new Error("Query timed out"));
    await expect(loadLocationCountries(handle)).rejects.toThrow("Query timed out");
  });
});

describe("mostCommonCountry", () => {
  it("breaks an even split by the code first in alphabetical order", () => {
    const evenSplit = [
      { location: "L", country: "SI", buses: 2 },
      { location: "L", country: "HR", buses: 2 },
    ];
    expect(mostCommonCountry(evenSplit), "HR before SI, whatever the row order").toEqual(
      new Map([["L", "HR"]]),
    );
    expect(mostCommonCountry([...evenSplit].reverse())).toEqual(new Map([["L", "HR"]]));
  });

  it("prefers more buses over the alphabet", () => {
    expect(
      mostCommonCountry([
        { location: "L", country: "HR", buses: 1 },
        { location: "L", country: "SI", buses: 2 },
      ]),
    ).toEqual(new Map([["L", "SI"]]));
  });

  it("is empty with no rows", () => {
    expect(mostCommonCountry([])).toEqual(new Map());
  });
});
