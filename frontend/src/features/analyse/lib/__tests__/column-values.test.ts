// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { RecordHandle } from "../../../project/lib/record-server/handle";
import * as carrierRoles from "../carrier-roles";
import { createRecord, duckdb, FOUR_SNAPSHOTS, openDuckDb } from "../fake-record";
import { EMPTY_FILTERS } from "../inspect-filters";
import { loadColumnValues } from "../column-values";
import { recordResultSource } from "../record-result-source";
import { runResultSql } from "../result-sql";
import { BUILT_IN_QUERIES, type ResultQuery } from "../result-queries";

vi.mock("../../../project/lib/record-server/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../project/lib/record-server/client")>()),
  ...(await import("../fake-record")).fakeClient,
}));
vi.mock(
  "../../../project/lib/record-server/api",
  async () => (await import("../fake-record")).fakeApi,
);

const record = new RecordHandle("project", "store", "base", new Map());
const unread = record.withRevision("unread");
const charted = record.withRevision("charted");

const labelsOf = ({ columns, hourly }: ResultQuery) =>
  columns.filter((column) => (hourly ? hourly.labels.includes(column) : column !== "snapshot"));
const listed = BUILT_IN_QUERIES.filter(
  (query) => (query.hourly || query.total?.table === "energy") && labelsOf(query).length > 0,
);

beforeAll(async () => {
  vi.spyOn(carrierRoles, "carrierRoles").mockReturnValue({
    variable: ["onwind", "solar"],
    shedding: "VOLL",
  });
  await openDuckDb();
  for (const handle of [unread, charted]) {
    createRecord(handle, {
      ...FOUR_SNAPSHOTS,
      power: "CASE entity WHEN 'roof' THEN 0 WHEN 'idle' THEN NULL ELSE n * (-1) ** id END",
      missing: "entity IN ('spare', 'town')",
    });
    await recordResultSource.loadPeriods(handle);
  }
  for (const query of listed)
    await recordResultSource.runQuery(charted, {
      query: {
        table: query.name,
        aggregate: query.kind === "static" ? "avg" : "sum",
        groupBy: labelsOf(query).slice(0, 1),
        where: [],
        orderBy: null,
        limit: null,
      },
      filters: EMPTY_FILTERS,
    });
});

beforeEach(() => {
  duckdb.asked.length = 0;
  duckdb.filled.length = 0;
});

describe.each([
  ["before any chart has read it", unread],
  ["once charts have filled the browser's tables", charted],
])("the labels of a column in a result, %s", (_, handle) => {
  it.each(listed.map((query) => [query.name, query] as const))(
    "are those of the rows of %s",
    async (name, query) => {
      let count = 0;
      for (const column of labelsOf(query)) {
        const rows = await runResultSql<{ v: string }>(
          handle,
          `SELECT DISTINCT "${column}" AS v FROM ${name} WHERE "${column}" IS NOT NULL ORDER BY 1`,
        );

        count += rows.length;
        expect(await loadColumnValues(handle, name, column), column).toEqual(
          rows.map(({ v }) => v),
        );
      }
      expect(count, "there are labels to compare").toBeGreaterThan(0);
      expect(duckdb.filled, "a list fills no table").toEqual([]);
    },
  );
});

describe("a list of labels", () => {
  it.each([
    ["energy_balance", unread],
    ["power_balance", charted],
  ])("of %s is read without the power", async (name, handle) => {
    const carriers = await loadColumnValues(handle, name, "carrier");

    expect(carriers, "a carrier without a value or with zeros only is listed").toEqual(
      expect.arrayContaining(["nuclear", "solar", "Load shedding"]),
    );
    expect(carriers, "a carrier that was never dispatched is not").not.toContain("OCGT");
    expect(duckdb.asked).toHaveLength(1);
    expect(duckdb.asked[0]).not.toContain("attributes.p ");
  });

  it.each([
    ["the session while the browser lacks a table", unread, 1],
    ["the browser's tables once they are there", charted, 0],
  ])("that depends on other values comes from %s", async (_, handle, requests) => {
    await loadColumnValues(handle, "capacity_factor", "carrier");

    expect(duckdb.asked).toHaveLength(requests);
  });
});
