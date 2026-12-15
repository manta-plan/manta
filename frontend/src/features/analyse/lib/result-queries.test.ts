// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import {
  BUILT_IN_QUERIES,
  builtInQuery,
  checkOutput,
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

  it("reads the timestep field, with the empty period, when it has none", () => {
    expect(resolveSnapshotParts(sql, false)).toBe("'' NULL::DOUBLE '' snapshot.timestep");
  });
});

describe("checkOutput", () => {
  const snapshotProblem = (type: string) =>
    checkOutput(
      [
        { name: "snapshot", type },
        { name: "value", type: "DOUBLE" },
      ],
      "power",
    ).problems.some((problem) => problem.startsWith("`snapshot`"));

  it.each([
    "STRUCT(timestep TIMESTAMP)",
    "STRUCT(period BIGINT, timestep TIMESTAMP)",
    'STRUCT("period" BIGINT, "timestep" TIMESTAMP)',
  ])("accepts a snapshot of type %s", (type) => {
    expect(snapshotProblem(type)).toBe(false);
  });

  it.each(["TIMESTAMP", "STRUCT(timestep TIMESTAMP, period BIGINT)"])(
    "refuses a snapshot of type %s",
    (type) => {
      expect(snapshotProblem(type)).toBe(true);
    },
  );
});

describe("built-in queries", () => {
  it.each(BUILT_IN_QUERIES.map((query) => [query.name, query]))(
    "%s reads no snapshot period for a record without investment periods",
    (_name, query) => {
      const without = compileQuerySql(`SELECT * FROM ${query.name}`, "rec", undefined, false);
      expect(without).not.toMatch(/snapshot\.period/);
      expect(without).not.toContain("@");
      const withPeriods = compileQuerySql(`SELECT * FROM ${query.name}`, "rec", undefined, true);
      expect(withPeriods).not.toContain("@");
    },
  );

  it.each(BUILT_IN_QUERIES.map((query) => [query.name, query]))(
    "%s selects every column it declares",
    (_name, query) => {
      for (const column of query.columns)
        expect(query.sql, `${query.name} declares ${column}`).toMatch(
          new RegExp(`\\b${column}\\b`),
        );
    },
  );

  it("gives load and dispatch the carrier of the bus they sit on", () => {
    for (const name of ["load", "dispatch"]) {
      const query = BUILT_IN_QUERIES.find((candidate) => candidate.name === name);
      expect(query?.columns, `${name} columns`).toContain("bus_carrier");
      expect(query?.sql, `${name} sql`).toContain("g.bus_carrier");
    }
  });

  it("counts every active entity in the one empty period when there are no periods", () => {
    const sql = compileQuerySql("SELECT * FROM capacity", "rec", undefined, false);
    expect(sql).toContain("y.period IS NULL");
    expect(sql).toContain("SELECT DISTINCT NULL::DOUBLE AS period FROM");
  });

  it("leaves the shedding carrier out of capacity, capacity factor, merit order and capex", () => {
    for (const name of ["capacity", "capacity_factor", "merit_order", "capex"]) {
      const sql = BUILT_IN_QUERIES.find((query) => query.name === name)?.sql;
      if (sql === undefined) continue;
      expect(sql, `${name} excludes the shedding generators`).toContain(
        "IS DISTINCT FROM @shedding_carrier",
      );
    }
    const compiled = compileQuerySql("SELECT * FROM capacity", "rec", undefined, false);
    expect(compiled).toContain("IS DISTINCT FROM 'load'");
  });

  it("takes the cost of a carrier's generators only into its LCOE", () => {
    const sql = BUILT_IN_QUERIES.find((query) => query.name === "lcoe")!.sql;
    expect(sql, "lcoe filters COSTS to generators").toContain("WHERE component = 'Generator'");
  });

  it("reads a share with no qualifying generation as zero, not missing", () => {
    const sql = BUILT_IN_QUERIES.find((query) => query.name === "electricity_shares")!.sql;
    expect(sql.match(/coalesce\(sum\(value\) FILTER/g), "both shares default to 0").toHaveLength(2);
  });
});

describe("queries a result can answer", () => {
  const loadShed = builtInQuery("load_shed")!;

  it.each([
    [new Set(["p", "p_shed"]), true],
    [new Set(["p"]), false],
  ])("lists load_shed only where p_shed is declared (%o)", (declared, available) => {
    expect(isAvailable(loadShed, declared)).toBe(available);
    expect(isAvailable(builtInQuery("dispatch")!, declared)).toBe(true);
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
