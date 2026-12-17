// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import {
  BUILT_IN_QUERIES,
  checkOutput,
  compileQuerySql,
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

  it("gives load and dispatch the carrier of the bus they sit on", () => {
    for (const name of ["load", "dispatch"]) {
      const query = BUILT_IN_QUERIES.find((candidate) => candidate.name === name);
      expect(query?.columns, `${name} columns`).toContain("bus_carrier");
      expect(query?.sql, `${name} sql`).toContain("g.bus_carrier");
    }
  });

  it("counts every active entity in the one empty period when there are no periods", () => {
    const sql = compileQuerySql("SELECT * FROM capacity", "rec", new Set(), false);
    expect(sql).toContain("y.period IS NULL");
    expect(sql).toContain("SELECT DISTINCT NULL::DOUBLE AS period FROM");
  });

  it.each(["capacity_factor", "merit_order"])("%s leaves the shedding carrier out", (name) => {
    const sql = compileQuerySql(`SELECT * FROM ${name}`, "rec", new Set(), false);
    expect(sql, "these read generators only").toContain("carrier IS DISTINCT FROM 'load'");
  });

  it.each(["capacity", "shedding_balance", "carrier_costs", "component_costs"])(
    "%s leaves out the shedding generators, not other components of their carrier",
    (name) => {
      const sql = compileQuerySql(`SELECT * FROM ${name}`, "rec", new Set(), false);
      expect(sql, "only a generator stands for load shedding").toContain(
        "NOT (e.ctype = 'Generator' AND e.carrier IS NOT DISTINCT FROM 'load')",
      );
      expect(sql, "the carrier alone decides nothing").not.toContain("carrier IS DISTINCT FROM");
    },
  );

  const sqlOf = (name: string) => BUILT_IN_QUERIES.find((query) => query.name === name)!.sql;
  const INJECTION =
    "CASE WHEN e.ctype IN ('Generator', 'StorageUnit', 'Store', 'Load') THEN coalesce(e.sign, CASE WHEN e.ctype = 'Load' THEN -1 ELSE 1 END) * p.value ELSE -p.value END AS p";

  it.each(["supply", "load", "dispatch", "capture_price", "unserved_energy", "unserved_share"])(
    "%s reads flows as bus injection, with PyPSA's sign",
    (name) => {
      expect(sqlOf(name), `${name} scales a shedding generator's kW by its sign`).toContain(
        INJECTION,
      );
      expect(sqlOf(name), `${name} keeps PyPSA's p as p_raw`).toContain("p.value AS p_raw");
    },
  );

  it.each([
    ["withdrawal", "-g.p * t.duration / 1e6 AS value"],
    ["load", "-g.p / 1e3 AS value"],
    ["demand_weighted_price", "sum(-l.p * t.duration) AS weight"],
    ["merit_order", "-g.p / 1e3 AS demand"],
    ["residual_load", "sum(-g.p) / 1e3 AS gw"],
    ["cost_per_mwh", "sum(-g.p * t.duration) AS mwh"],
    ["unserved_share", "sum(-p) AS mw"],
  ])("%s counts a load's demand as its negative injection", (name, demand) => {
    expect(sqlOf(name), `${name} negates the load's injection`).toContain(demand);
  });

  it("counts a link's merit-order demand at its input, where it draws power", () => {
    expect(sqlOf("merit_order"), "a link draws where its injection is negative").toContain(
      "WHERE g.p < 0 AND ob.carrier <> g.bus_carrier",
    );
  });

  it.each(["energy_balance", "power_balance", "energy_flow"])(
    "%s signs one-ports by type, so a link's port 0 stays at -p",
    (name) => {
      expect(sqlOf(name), `${name} takes -p for links`).toMatch(
        /CASE WHEN \w+\.ctype IN \('Generator', 'StorageUnit', 'Store', 'Load'\)[\s\S]*?ELSE -p\.value END/,
      );
      expect(sqlOf(name), `${name} decides by type, not port`).not.toMatch(
        /ctype = 'Link' THEN -p/,
      );
    },
  );

  it.each(["component_costs", "carrier_costs", "lcoe"])(
    "%s charges marginal cost on the unsigned dispatch, a storage unit's on p_dispatch",
    (name) => {
      const sql = sqlOf(name);
      const [dispatch] = sql.match(/dispatch AS \([\s\S]*?FROM attributes\.p_dispatch pd/)!;
      expect(dispatch, `${name} charges the rest on raw p`).toContain(
        "p.value * t.objective_weight AS mwh",
      );
      expect(dispatch, `${name} never charges a storage unit's net p`).toContain(
        "entity_site.ctype IN ('Generator', 'Store', 'Link')",
      );
      expect(sql, `${name} Opex reads the dispatch`).toContain(
        "sum(coalesce(c.by_series, 0) + coalesce(mk.value, 0) * coalesce(c.other_mwh, 0))",
      );
    },
  );

  it.each([
    "curtailment",
    "variable_curtailment",
    "capacity_factor",
    "merit_order",
    "residual_load",
  ])("%s compares power with the most the capacity can inject", (name) => {
    expect(sqlOf(name), `${name} signs available power as it signs p`).toMatch(
      /n\.max_injection_mw \* (coalesce\()?pu\.value/,
    );
    expect(sqlOf(name), `${name} reads no unsigned capacity`).not.toContain(
      "JOIN attributes.p_nom_opt",
    );
  });

  it.each(["capacity", "capacity_factor", "shedding_balance", "energy_capacity", "storage_level"])(
    "%s sums capacity as a size in one unit",
    (name) => {
      expect(sqlOf(name), `${name} takes the magnitude of the sign`).toContain(
        "abs(coalesce(e.sign",
      );
    },
  );

  it("keeps a storage unit's utilisation in the unit's own power and capacity", () => {
    expect(sqlOf("utilisation"), "raw p over p_nom_opt").toContain(
      "greatest(d.sign * g.p_raw, 0) / c.mw",
    );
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

describe("load shed", () => {
  const compile = (name: string, declared: string[], hasPeriods = true) =>
    compileQuerySql(`SELECT * FROM ${name}`, "rec", new Set(declared), hasPeriods, {
      variable: [],
      shedding: "VOLL",
    });

  it.each(["unserved_energy", "unserved_share", "shedding_balance"])(
    "%s adds p_shed, where the result declares it, to the shedding generators' output",
    (name) => {
      const declared = compile(name, ["p_shed"]);
      expect(declared.match(/rec\.attributes\.p_shed/g), "p_shed is read once").toHaveLength(1);
      const plain = compile(name, []);
      expect(plain, "an undeclared p_shed is never read").not.toContain("p_shed");
      for (const sql of [declared, plain])
        expect(sql, "the shedding generators count in either").toContain("carrier = 'VOLL'");
    },
  );

  it.each([
    "supply",
    "dispatch",
    "energy_balance",
    "power_balance",
    "electricity_shares",
    "energy_flow",
  ])("%s counts all shed load once, as the carrier Load shedding", (name) => {
    const sql = compile(name, ["p_shed"]);
    expect(sql.match(/rec\.attributes\.p_shed/g), "p_shed is read once").toHaveLength(1);
    expect(sql, "p_shed takes the shared carrier name").toContain("'Load shedding'");
    expect(sql, "only generators of the shedding carrier are shed load").toMatch(
      /\.ctype = 'Generator' AND \w\.carrier IS NOT DISTINCT FROM 'VOLL'/,
    );
  });

  it("reads p_shed only at the dispatched snapshots, as it is stored as 0 at the others", () => {
    expect(compile("energy_balance", ["p_shed"])).toContain(
      "FROM rec.attributes.p_shed WHERE snapshot IN (SELECT snapshot FROM rec.attributes.p)",
    );
  });

  it.each(["capture_price", "revenue", "lcoe"])("%s leaves the shedding generators out", (name) => {
    expect(compile(name, ["p_shed"]), "shed load earns no price").toMatch(
      /NOT \(g\.ctype = 'Generator' AND g\.carrier IS NOT DISTINCT FROM 'VOLL'\)/,
    );
  });

  it("charges the shedding generators as load shedding", () => {
    expect(compile("carrier_costs", [])).toContain(
      "CASE WHEN (entity_site.ctype = 'Generator' AND entity_site.carrier IS NOT DISTINCT FROM 'VOLL') THEN 'Load shedding' ELSE entity_site.carrier END AS carrier, 'Opex'",
    );
  });

  it.each(["component_costs", "carrier_costs", "cost_per_mwh"])(
    "%s charges p_shed at the cost of its bus and period",
    (name) => {
      const period = (hasPeriods: boolean) =>
        compile(name, ["p_shed", "marginal_cost_shed"], hasPeriods);
      expect(period(true), "one cost per period, or one for all").toContain(
        "rec.attributes.marginal_cost_shed c ON c.bus = s.bus AND (c.period IS NULL OR c.period = s.snapshot.period)",
      );
      expect(period(false)).toContain("(c.period IS NULL OR c.period = NULL::DOUBLE)");
      expect(period(true)).toContain("sum(c.value * s.value * t.objective_weight)");
      expect(compile(name, ["p_shed"]), "an undeclared cost is never read").not.toContain(
        "attributes.marginal_cost_shed",
      );
    },
  );
});
