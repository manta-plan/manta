// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import {
  BUILT_IN_QUERIES,
  builtInQuery,
  compileQuerySql,
  isAvailable,
  queriesFor,
  resolveSnapshotParts,
} from "./result-queries";

describe("resolveSnapshotParts", () => {
  const sql =
    "@period_text(s.snapshot) @period_num(snapshot) @period_prefix(snapshot) @timestep(snapshot)";

  it("reads the parts of a snapshot struct when the record has investment periods", () => {
    expect(resolveSnapshotParts(sql, true)).toBe(
      "CAST(s.snapshot.period AS VARCHAR) snapshot.period CAST(snapshot.period AS VARCHAR) || ' · ' snapshot.timestep",
    );
  });

  it("reads a plain timestamp as the timestep, with the empty period, when it has none", () => {
    expect(resolveSnapshotParts(sql, false)).toBe("'' NULL::DOUBLE '' snapshot");
  });
});

describe("built-in queries", () => {
  it.each(BUILT_IN_QUERIES.map((query) => [query.name, query]))(
    "%s reads no snapshot field for a record without investment periods",
    (_name, query) => {
      const without = compileQuerySql(`SELECT * FROM ${query.name}`, "rec", undefined, false);
      expect(without).not.toMatch(/snapshot\.(period|timestep)/);
      expect(without).not.toContain("@");
      const withPeriods = compileQuerySql(`SELECT * FROM ${query.name}`, "rec", undefined, true);
      expect(withPeriods).not.toContain("@");
    },
  );

  it("counts every active entity in the one empty period when there are no periods", () => {
    const sql = compileQuerySql("SELECT * FROM capacity", "rec", undefined, false);
    expect(sql).toContain("y.period IS NULL");
    expect(sql).toContain("SELECT DISTINCT NULL::DOUBLE AS period FROM");
  });
});

describe("queries a result can answer", () => {
  const loadShed = builtInQuery("load_shed")!;

  it.each([
    [new Set(["p", "p_shed"]), true],
    [new Set(["p"]), false],
  ])("lists load_shed only where p_shed is stored (%o)", (stored, available) => {
    expect(isAvailable(loadShed, stored)).toBe(available);
    expect(isAvailable(builtInQuery("dispatch")!, stored)).toBe(true);
  });

  it("swaps only a query whose raw table is missing for one with no rows", () => {
    const queries = queriesFor(new Set(["p"]));
    const sql = compileQuerySql("SELECT * FROM load_shed", "rec", queries);
    expect(sql).not.toContain("p_shed");
    expect(sql).toContain("WHERE false");
    expect(queries.filter((query) => query.name !== "load_shed")).toEqual(
      BUILT_IN_QUERIES.filter((query) => query.name !== "load_shed"),
    );
  });
});
