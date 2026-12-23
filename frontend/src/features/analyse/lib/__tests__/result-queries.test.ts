// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import {
  BUILT_IN_QUERIES,
  checkOutput,
  compileQuerySql,
  resolveSnapshotParts,
  SOLVED_PERIODS,
  solvedPeriodsSql,
} from "../result-queries";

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

describe("the weighting of averages", () => {
  const check = (...names: string[]) =>
    checkOutput(
      ["value", ...names].map((name) => ({ name, type: "DOUBLE" })),
      "power",
    );

  it.each(["duration", "weight"])("reads %s as the weighting, not as a dimension", (name) => {
    expect(check("bus", name)).toMatchObject({ columns: ["bus"], weighting: name, problems: [] });
  });

  it("refuses two weightings", () => {
    expect(check("duration", "weight").problems).toHaveLength(1);
  });
});

describe("built-in queries", () => {
  it.each(BUILT_IN_QUERIES.map((query) => [query.name, query]))(
    "%s reads no snapshot period for a record without investment periods",
    (_name, query) => {
      const without = compileQuerySql(`SELECT * FROM ${query.name}`, "rec", new Set(), false);
      expect(without).not.toMatch(/snapshot\.period/);
      expect(without).not.toContain("@");
      const withPeriods = compileQuerySql(`SELECT * FROM ${query.name}`, "rec", new Set(), true);
      expect(withPeriods).not.toContain("@");
    },
  );

  it.each(BUILT_IN_QUERIES.map((query) => [query.name, query]))(
    "%s selects every column it declares",
    (_name, query) => {
      for (const column of [...query.columns, query.weighting ?? "value"])
        expect(query.sql, `${query.name} declares ${column}`).toMatch(
          new RegExp(`\\b${column}\\b`),
        );
    },
  );

  it("counts every active entity in the one empty period when there are no periods", () => {
    const sql = compileQuerySql("SELECT * FROM capacity", "rec", new Set(), false);
    expect(sql).toContain("y.period IS NULL");
    expect(sql).toContain("SELECT DISTINCT NULL::DOUBLE AS period FROM");
  });
});

describe("the periods a result solved", () => {
  const solved = (stepPeriod: string | null, hasPeriods = true) =>
    compileQuerySql(solvedPeriodsSql(stepPeriod), "rec", new Set(), hasPeriods);

  it("are those of the one period its step selected", () => {
    expect(solved("2050"), "an inherited p of 2030 or 2040 is left out").toContain(
      "AND CAST(snapshot.period AS VARCHAR) = '2050'",
    );
  });

  it("are every period with a p when its step selected none", () => {
    expect(solved(null), "no period is left out").toMatch(/IS NOT NULL ORDER BY 1$/);
    expect(solved(null, false), "a record without periods reads none").not.toMatch(
      /snapshot\.period/,
    );
  });

  it("are written into a query as a list, which may be empty", () => {
    const listed = (periods: string[]) =>
      compileQuerySql(SOLVED_PERIODS, "rec", new Set(), true, undefined, periods);

    expect(listed(["2030", "2040"])).toBe("SELECT unnest(['2030', '2040']::VARCHAR[]) AS period");
    expect(listed([])).toBe("SELECT unnest([]::VARCHAR[]) AS period");
  });
});

describe("an attribute that only some results declare", () => {
  const read = (declared: string[]) =>
    BUILT_IN_QUERIES.filter(({ name }) =>
      /attributes\.(p_shed|marginal_cost_shed)/.test(
        compileQuerySql(`SELECT * FROM ${name}`, "rec", new Set(declared), true),
      ),
    );

  it("is read where the result declares it, and never elsewhere", () => {
    expect(read(["p_shed", "marginal_cost_shed"])).not.toEqual([]);
    expect(read([])).toEqual([]);
  });
});
