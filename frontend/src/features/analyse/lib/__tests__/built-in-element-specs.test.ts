// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import { BUILT_IN_DASHBOARDS } from "../../data/dashboards";
import { GRID_COLUMNS, isNumberItem, itemColumns, itemHeight } from "../dashboard-layout";
import { BUILT_IN_ELEMENT_SPECS } from "../built-in-element-specs";
import { tablePlaceholders } from "../custom-query";
import { queryTableInfo } from "../record-result-source";
import { BUILT_IN_QUERIES } from "../result-queries";

const specs = Object.entries(BUILT_IN_ELEMENT_SPECS);

describe("the built-in elements", () => {
  it.each(specs)("%s asks for a table and columns that exist", (id, { query }) => {
    const table = BUILT_IN_QUERIES.find((candidate) => candidate.name === query.table);
    expect(table, `${id} reads the table ${query.table}`).toBeDefined();

    const followed: string[] = tablePlaceholders(queryTableInfo(table!));
    const columns = [
      ...query.groupBy,
      ...query.where
        .filter(
          (condition) => !("placeholder" in condition && followed.includes(condition.placeholder)),
        )
        .map((condition) => condition.column),
    ];
    for (const column of columns)
      expect(table?.columns, `${id} uses ${column}, which ${query.table} lacks`).toContain(column);
  });

  it.each(specs.filter(([, spec]) => spec.overlay))(
    "%s has an overlay of connections over a table that exists",
    (id, { overlay, chart }) => {
      expect(chart, `${id} overlays a map`).toBe("map");
      const table = BUILT_IN_QUERIES.find((candidate) => candidate.name === overlay!.table);
      expect(table, `${id} overlays the table ${overlay!.table}`).toBeDefined();
      expect(overlay!.groupBy, `${id} overlays the two ends of a connection`).toHaveLength(2);
      for (const column of [...overlay!.groupBy, ...overlay!.where.map((one) => one.column)])
        expect(table?.columns, `${id} overlays ${column}, which the table lacks`).toContain(column);
    },
  );

  it.each(specs.filter(([, spec]) => spec.chart === "map" && spec.query.groupBy.length === 2))(
    "%s draws lines between the ends of its connections",
    (id, { query }) => {
      expect(["location", "location0"], `${id} starts a connection`).toContain(query.groupBy[0]);
      expect(query.groupBy[1], `${id} ends a connection`).toBe("location1");
    },
  );

  it("are all there for every element a built-in dashboard lists", () => {
    const listed = BUILT_IN_DASHBOARDS.flatMap((dashboard) =>
      dashboard.tabs.flatMap((tab) =>
        tab.items.flatMap((item) => (item.kind === "preset" ? [item.elementId] : [])),
      ),
    );

    for (const id of listed) expect(BUILT_IN_ELEMENT_SPECS, `${id} has no spec`).toHaveProperty(id);
  });

  it("lines up the numbers of a built-in dashboard in rows that fill the grid", () => {
    for (const dashboard of BUILT_IN_DASHBOARDS)
      for (const tab of dashboard.tabs) {
        let run: number[] = [];
        const close = () => {
          const total = run.reduce((sum, columns) => sum + columns, 0);
          expect(total % GRID_COLUMNS, `${tab.label} leaves a row of numbers part empty`).toBe(0);
          run = [];
        };
        for (const item of tab.items)
          if (isNumberItem(item)) run.push(itemColumns(item));
          else if (run.length > 0) close();
        if (run.length > 0) close();
      }
  });

  it("pairs built-in visuals in full rows of equal height", () => {
    for (const dashboard of BUILT_IN_DASHBOARDS) {
      for (const tab of dashboard.tabs) {
        let used = 0;
        let height = null;
        for (const item of tab.items) {
          if (used === 0) height = itemHeight(item);
          expect(itemHeight(item), item.id).toBe(height);
          used += itemColumns(item);
          expect(used, item.id).toBeLessThanOrEqual(GRID_COLUMNS);
          if (used === GRID_COLUMNS) used = 0;
        }
        expect(used, tab.label).toBe(0);
      }
    }
  });

  it("keeps the capacity chart next to its table and the weekly timeline full width", () => {
    const items = BUILT_IN_DASHBOARDS.flatMap((dashboard) =>
      dashboard.tabs.flatMap((tab) => tab.items),
    );
    const find = (id: string) =>
      items.find((item) => item.kind === "preset" && item.elementId === id)!;
    expect(itemColumns(find("capacity-per-period"))).toBe(6);
    expect(itemColumns(find("capacity-per-period-table"))).toBe(6);
    expect(itemColumns(find("weekly-power-balance"))).toBe(GRID_COLUMNS);
  });

  it("draws the merit order from the carriers and quantities of merit_order", () => {
    const { chart, query } = BUILT_IN_ELEMENT_SPECS["merit-order-last-period"];
    expect(chart).toBe("merit-order");
    expect(query.groupBy).toEqual(["carrier", "quantity"]);
  });

  it("draws the price violins from a price per snapshot and location", () => {
    const { chart, query } = BUILT_IN_ELEMENT_SPECS["price-violin-last-period"];
    expect(chart).toBe("violin");
    expect(query.groupBy).toEqual(["snapshot", "location"]);
  });

  it("counts run of river, hydro, nuclear and coal in the last period's capacity totals", () => {
    const carriersOf = (id: string) =>
      BUILT_IN_ELEMENT_SPECS[id].query.where.flatMap((condition) =>
        "values" in condition && condition.column === "carrier" ? condition.values : [],
      );
    expect(carriersOf("installed-renewables-last-period")).toEqual(
      expect.arrayContaining(["ror", "hydro", "solar rooftop"]),
    );
    expect(carriersOf("generation-capacity-last-period")).toEqual(
      expect.arrayContaining(["nuclear", "coal", "hydro"]),
    );
  });
});

describe("the elements of the last period", () => {
  it("name no year in their titles", () => {
    for (const [id, spec] of Object.entries(BUILT_IN_ELEMENT_SPECS)) {
      if (!id.endsWith("-last-period")) continue;
      expect(JSON.stringify(spec), `${id} follows the record's last period`).not.toMatch(
        /\b2050\b/,
      );
    }
  });
});
