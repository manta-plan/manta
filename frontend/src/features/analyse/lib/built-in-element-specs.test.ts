// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import { BUILT_IN_DASHBOARDS } from "../data/dashboards";
import { BUILT_IN_ELEMENT_SPECS } from "./built-in-element-specs";
import { BUILT_IN_QUERIES } from "./result-queries";

const specs = Object.entries(BUILT_IN_ELEMENT_SPECS);

describe("the built-in elements", () => {
  it.each(specs)("%s asks for a table and columns that exist", (id, { query }) => {
    const table = BUILT_IN_QUERIES.find((candidate) => candidate.name === query.table);
    expect(table, `${id} reads the table ${query.table}`).toBeDefined();

    const columns = [...query.groupBy, ...query.where.map((condition) => condition.column)];
    for (const column of columns)
      expect(table?.columns, `${id} uses ${column}, which ${query.table} lacks`).toContain(column);
  });

  it("are all there for every element a built-in dashboard lists", () => {
    const listed = BUILT_IN_DASHBOARDS.flatMap((dashboard) =>
      dashboard.tabs.flatMap((tab) =>
        tab.items.flatMap((item) => (item.kind === "preset" ? [item.elementId] : [])),
      ),
    );

    for (const id of listed) expect(BUILT_IN_ELEMENT_SPECS, `${id} has no spec`).toHaveProperty(id);
  });

  it("draws the merit order from the carriers and quantities of merit_order", () => {
    const { chart, query } = BUILT_IN_ELEMENT_SPECS["merit-order-2050"];
    expect(chart).toBe("merit-order");
    expect(query.groupBy).toEqual(["carrier", "quantity"]);
  });

  it("draws the price violins from a price per snapshot and bus", () => {
    const { chart, query } = BUILT_IN_ELEMENT_SPECS["price-violin-2050"];
    expect(chart).toBe("violin");
    expect(query.groupBy).toEqual(["snapshot", "bus"]);
  });
});
