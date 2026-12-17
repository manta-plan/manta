// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import type { LoadedRecord } from "../../../project/store/types";
import { levelPageId, type Level } from "../../level";
import {
  LOCATIONS_ID,
  buildTree,
  busNodeId,
  carrierNodeId,
  countryNodeId,
  ctypeNodeId,
  locationNodeId,
  type TreeNode,
} from "../tree-nodes";
import { NO_SELECTION } from "../../level-store";
import { isMarkedRow, revealStep, shownRowOf } from "../tree-reveal";

const record = { carriers: {}, locations: [], zones: [] } as unknown as LoadedRecord;
const counts = [
  { ctype: "Line", carrier: "AC", entities: 2 },
  { ctype: "Generator", carrier: null, entities: 1 },
  { ctype: "Generator", carrier: "solar", entities: 1 },
  { ctype: "Load", carrier: null, entities: 1 },
];
const locations = [{ location: "BE0 0", entities: 3 }];
const tree = (loaded: Record<string, TreeNode[]> = {}) =>
  buildTree(record, counts, locations, loaded);

const lineFolder = carrierNodeId("Line", "AC");
const entity = (parent: string, name: string): TreeNode => ({
  id: `${parent}/${name}`,
  name,
  kind: "entity",
  level: { kind: "entity", entity: name },
});
const line0: Level = { kind: "entity", entity: "Line 0" };
const linePlace = { ctype: "Line", carrier: "AC" };

describe("revealStep", () => {
  it("reveals a type, carrier or location row that exists", () => {
    expect(revealStep({ kind: "component", ctype: "Line" }, tree(), {}, null)).toEqual({
      kind: "reveal",
      id: ctypeNodeId("Line"),
    });
    expect(revealStep({ kind: "carrier", ctype: "Line", carrier: "AC" }, tree(), {}, null)).toEqual(
      { kind: "reveal", id: lineFolder },
    );
    expect(revealStep({ kind: "location", location: "BE0 0" }, tree(), {}, null)).toEqual({
      kind: "reveal",
      id: locationNodeId("BE0 0"),
    });
  });

  it("is done for a row the tree doesn't have, the roots and no level", () => {
    expect(revealStep({ kind: "component", ctype: "Store" }, tree(), {}, null)).toEqual({
      kind: "done",
    });
    expect(revealStep({ kind: "all-entities" }, tree(), {}, null)).toEqual({ kind: "done" });
    expect(revealStep(null, tree(), {}, null)).toEqual({ kind: "done" });
  });

  it("loads a bus's location first, then reveals the bus", () => {
    const bus: Level = { kind: "bus", bus: "B1", location: "BE0 0" };
    const location = locationNodeId("BE0 0");
    expect(revealStep(bus, tree(), {}, null)).toEqual({ kind: "load", id: location });
    const buses = [{ id: busNodeId("B1", "BE0 0"), name: "B1", kind: "bus" as const }];
    const loaded = { [location]: buses };
    expect(revealStep(bus, tree(loaded), loaded, null)).toEqual({
      kind: "reveal",
      id: busNodeId("B1", "BE0 0"),
    });
    // Loaded, and still not there: nothing more to do.
    const none = { [location]: [] };
    expect(revealStep(bus, tree(none), none, null)).toEqual({ kind: "done" });
    expect(revealStep({ kind: "bus", bus: "B1", location: null }, tree(), {}, null)).toEqual({
      kind: "done",
    });
  });

  it("waits for an entity's place, and gives up when it is unknown", () => {
    expect(revealStep(line0, tree(), {}, undefined)).toEqual({ kind: "wait" });
    expect(revealStep(line0, tree(), {}, null)).toEqual({ kind: "done" });
    expect(revealStep(line0, tree(), {}, { ctype: "Store", carrier: null })).toEqual({
      kind: "done",
    });
  });

  it("loads an entity's carrier folder, then reveals its row", () => {
    expect(revealStep(line0, tree(), {}, linePlace)).toEqual({ kind: "load", id: lineFolder });
    const loaded = { [lineFolder]: [entity(lineFolder, "Line 0"), entity(lineFolder, "Line 1")] };
    expect(revealStep(line0, tree(loaded), loaded, linePlace)).toEqual({
      kind: "reveal",
      id: `${lineFolder}/Line 0`,
    });
  });

  it("reveals the folder's 'more' row when its list stops before the entity", () => {
    const more: TreeNode = { id: `${lineFolder}/more`, name: "1 more", kind: "more" };
    const loaded = { [lineFolder]: [entity(lineFolder, "Line 1"), more] };
    expect(revealStep(line0, tree(loaded), loaded, linePlace)).toEqual({
      kind: "reveal",
      id: more.id,
    });
  });

  it("reveals a failed or empty folder's first row", () => {
    const failed: TreeNode = { id: `${lineFolder}/error`, name: "Failed", kind: "placeholder" };
    const loaded = { [lineFolder]: [failed] };
    expect(revealStep(line0, tree(loaded), loaded, linePlace)).toEqual({
      kind: "reveal",
      id: failed.id,
    });
  });

  it("finds a carrier-less entity under its type, or the type's no-carrier row", () => {
    const loadFolder = ctypeNodeId("Load");
    expect(
      revealStep({ kind: "entity", entity: "L" }, tree(), {}, { ctype: "Load", carrier: null }),
    ).toEqual({ kind: "load", id: loadFolder });
    expect(
      revealStep(
        { kind: "entity", entity: "G" },
        tree(),
        {},
        { ctype: "Generator", carrier: null },
      ),
    ).toEqual({ kind: "load", id: carrierNodeId("Generator", null) });
  });

  it("reveals the type when the carrier has no row of its own", () => {
    expect(
      revealStep({ kind: "entity", entity: "G" }, tree(), {}, { ctype: "Generator", carrier: "x" }),
    ).toEqual({ kind: "reveal", id: ctypeNodeId("Generator") });
  });
});

describe("revealStep by country", () => {
  const twoCountries = new Map([
    ["BE0 0", "HR"],
    ["SI0 0", "SI"],
  ]);
  const byCountry = (loaded: Record<string, TreeNode[]> = {}) =>
    buildTree(
      record,
      counts,
      [...locations, { location: "SI0 0", entities: 1 }],
      loaded,
      twoCountries,
    );
  const pathTo = (nodes: TreeNode[], id: string): string[] | null => {
    for (const node of nodes) {
      if (node.id === id) return [id];
      const below = node.children ? pathTo(node.children, id) : null;
      if (below) return [node.id, ...below];
    }
    return null;
  };

  it("marks only the country matching the full selection on Locations", () => {
    const [, locations] = byCountry();
    const [croatia, slovenia] = locations.children!;
    const selected = { locations: ["BE0 0"], lines: [] };
    expect(isMarkedRow(croatia, LOCATIONS_ID, selected)).toBe(true);
    expect(isMarkedRow(slovenia, LOCATIONS_ID, selected)).toBe(false);
    expect(isMarkedRow(croatia, LOCATIONS_ID, NO_SELECTION)).toBe(false);
    expect(isMarkedRow(croatia, LOCATIONS_ID, { ...selected, lines: ["AC 1"] })).toBe(false);
    expect(isMarkedRow(croatia, null, selected)).toBe(false);
  });

  it("reveals a location through Locations and its country", () => {
    const location = locationNodeId("BE0 0");
    expect(revealStep({ kind: "location", location: "BE0 0" }, byCountry(), {}, null)).toEqual({
      kind: "reveal",
      id: location,
    });
    expect(pathTo(byCountry(), location), "the row's parents, opened to reveal it").toEqual([
      LOCATIONS_ID,
      countryNodeId("HR"),
      location,
    ]);
  });

  it("loads a bus's location under its country, then reveals the bus", () => {
    const bus: Level = { kind: "bus", bus: "B1", location: "SI0 0" };
    const location = locationNodeId("SI0 0");
    expect(revealStep(bus, byCountry(), {}, null)).toEqual({ kind: "load", id: location });
    const loaded = {
      [location]: [{ id: busNodeId("B1", "SI0 0"), name: "B1", kind: "bus" as const }],
    };
    expect(revealStep(bus, byCountry(loaded), loaded, null)).toEqual({
      kind: "reveal",
      id: busNodeId("B1", "SI0 0"),
    });
    expect(pathTo(byCountry(loaded), busNodeId("B1", "SI0 0"))).toEqual([
      LOCATIONS_ID,
      countryNodeId("SI"),
      location,
      busNodeId("B1", "SI0 0"),
    ]);
  });

  it("keeps the location directly under Locations with one country", () => {
    const oneCountry = buildTree(record, counts, locations, {}, new Map([["BE0 0", "HR"]]));
    expect(pathTo(oneCountry, locationNodeId("BE0 0"))).toEqual([
      LOCATIONS_ID,
      locationNodeId("BE0 0"),
    ]);
  });
});

describe("shownRowOf", () => {
  const row = (data: TreeNode) => ({ id: data.id, data });
  const rows = [
    row({ id: "entities", name: "Entities", kind: "category", level: { kind: "all-entities" } }),
    row({ ...entity("bus:B1@BE0 0", "Line 0") }),
    row({ id: "c/more", name: "more", kind: "more", level: { kind: "component", ctype: "Line" } }),
  ];

  it("finds a shown row of the page's level", () => {
    expect(shownRowOf(rows, levelPageId(line0))).toBe("bus:B1@BE0 0/Line 0");
    expect(shownRowOf(rows, null)).toBe("entities");
  });

  it("finds the row from the page id as the router hands it over, URI-decoded", () => {
    expect(shownRowOf(rows, "entity:Line 0")).toBe("bus:B1@BE0 0/Line 0");
  });

  it("skips 'more' rows and levels not shown", () => {
    expect(shownRowOf(rows, levelPageId({ kind: "component", ctype: "Line" }))).toBeNull();
    expect(shownRowOf(rows, levelPageId({ kind: "entity", entity: "Line 1" }))).toBeNull();
  });
});

describe("isMarkedRow", () => {
  const location = (name: string): TreeNode => ({
    id: locationNodeId(name),
    name,
    kind: "location",
    level: { kind: "location", location: name },
  });
  const rows = ["BE0 0", "BE0 1", "BE0 2"].map(location);

  it("marks every location row selected on the map, and only those", () => {
    const marked = rows.filter((row) =>
      isMarkedRow(row, null, { locations: ["BE0 0", "BE0 2"], lines: [] }),
    );
    expect(
      marked.map((row) => row.name),
      "two selected locations mark two rows",
    ).toEqual(["BE0 0", "BE0 2"]);
  });

  it("marks the open level's row, with or without a selection", () => {
    const pageId = levelPageId({ kind: "location", location: "BE0 1" });
    expect(isMarkedRow(rows[1], pageId, NO_SELECTION)).toBe(true);
    expect(isMarkedRow(rows[1], pageId, { locations: ["BE0 0"], lines: [] })).toBe(true);
    expect(isMarkedRow(rows[0], pageId, NO_SELECTION)).toBe(false);
  });

  it("marks a selected line's entity row, wherever it sits, and no other entity row", () => {
    const selection = { locations: [], lines: ["AC 0"] };
    expect(isMarkedRow(entity(lineFolder, "AC 0"), null, selection)).toBe(true);
    expect(isMarkedRow(entity(busNodeId("B1", "BE0 0"), "AC 0"), null, selection)).toBe(true);
    expect(isMarkedRow(entity(lineFolder, "AC 1"), null, selection)).toBe(false);
    expect(isMarkedRow(rows[0], null, selection), "a line marks no location row").toBe(false);
  });

  it("does not mark a bus row at a selected location, or a row without a level", () => {
    const bus: TreeNode = {
      id: busNodeId("B1", "BE0 0"),
      name: "B1",
      kind: "bus",
      level: { kind: "bus", bus: "B1", location: "BE0 0" },
    };
    expect(isMarkedRow(bus, null, { locations: ["BE0 0"], lines: [] })).toBe(false);
    expect(
      isMarkedRow({ id: "x", name: "x", kind: "category" }, null, {
        locations: ["x"],
        lines: ["x"],
      }),
    ).toBe(false);
  });
});
