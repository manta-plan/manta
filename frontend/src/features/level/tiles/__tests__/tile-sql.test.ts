// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import { RecordHandle } from "../../../project/lib/record-server/handle";
import { ALL_ENTITIES, ALL_LOCATIONS, type Level } from "../../level";
import type { QueryContext, LevelQueryScope } from "../../level-sql";
import { inputParts, inputsSql, resultParts, resultsSql } from "../tile-sql";

const handle = new RecordHandle("project", "store", "base", new Map());
const query = (scope: LevelQueryScope): QueryContext => ({ handle, scope });

const generators: Level = { kind: "component", ctype: "Generator" };
const window = { start: "2030-01-01T00:00:00Z", end: "2030-01-08T00:00:00Z", label: "Week" };

describe("tile parts by level", () => {
  it("reads volumes and load at the overview levels, and locations at All locations", () => {
    expect(inputParts(ALL_ENTITIES, false)).toMatchObject({
      volumes: true,
      load: true,
      locations: false,
    });
    expect(inputParts(ALL_LOCATIONS, false)).toMatchObject({
      volumes: true,
      load: true,
      locations: true,
    });
  });

  it("reads only a type's own figures", () => {
    expect(inputParts(generators, false)).toMatchObject({
      volumes: false,
      load: false,
      capacityFactor: true,
    });
    expect(inputParts(generators, true).capacityFactor).toBe(false);
    expect(inputParts({ kind: "component", ctype: "Store" }, false)).toMatchObject({
      volumes: true,
      storeEfficiency: true,
    });
    expect(inputParts({ kind: "component", ctype: "Load" }, false).load).toBe(true);
  });

  it("reads the entity itself at an entity level", () => {
    expect(inputParts({ kind: "entity", entity: "g1" }, false).entity).toBe(true);
  });

  it("has result parts only at type, carrier and entity levels", () => {
    expect(resultParts(ALL_ENTITIES)).toBeNull();
    expect(resultParts(generators)).toEqual({ generators: true, stores: false });
    expect(resultParts({ kind: "component", ctype: "Store" })).toEqual({
      generators: false,
      stores: true,
    });
    expect(resultParts({ kind: "entity", entity: "g1" })).toEqual({
      generators: false,
      stores: false,
    });
  });
});

describe("tile SQL", () => {
  const scope = { level: generators, period: "2030", timeWindow: window };

  it("is one query that starts from the level's CTEs", () => {
    const sql = inputsSql(query(scope), "load", inputParts(generators, false));
    expect(sql.startsWith("WITH entities AS")).toBe(true);
    expect(sql).toContain("members AS");
    expect(sql).toContain("span AS");
    expect(sql.match(/\nSELECT /g)).toHaveLength(1);
  });

  it("weights the window and the period's hours by the snapshot weighting", () => {
    const sql = inputsSql(query(scope), "load", inputParts(generators, false));
    expect(sql).toContain("snapshot_weighting_generators");
    expect(sql).toContain("span_hours");
    expect(sql).toContain("period_hours");
    expect(sql).toContain("coalesce(w.value, 1)");
  });

  it("limits the capacity factor profile to the time window", () => {
    const sql = inputsSql(query(scope), "load", inputParts(generators, false));
    expect(sql).toContain("snapshot.timestep >= '2030-01-01T00:00:00Z'::TIMESTAMP");
    expect(sql).toContain("pu_mean");
  });

  it("leaves out parts a level does not show", () => {
    const sql = inputsSql(
      query({ ...scope, level: ALL_ENTITIES }),
      "load",
      inputParts(ALL_ENTITIES, false),
    );
    expect(sql).toContain("load_points");
    expect(sql).not.toContain("pu_mean");
    expect(sql).not.toContain("location_zones");
    expect(
      inputsSql(
        query({ ...scope, level: ALL_LOCATIONS }),
        "load",
        inputParts(ALL_LOCATIONS, false),
      ),
    ).toContain("location_zones");
  });

  it("quotes values and honours selected locations", () => {
    const sql = inputsSql(
      query({
        level: { kind: "carrier", ctype: "Generator", carrier: "it's" },
        period: "2030",
        timeWindow: null,
        locations: ["BE0 1"],
      }),
      "load",
      inputParts(generators, false),
    );
    expect(sql).toContain("carrier IS NOT DISTINCT FROM 'it''s'");
    expect(sql).toContain("list_has_any(locations, ['BE0 1'])");
  });

  it("builds the result query from the flow at each member's bus", () => {
    const sql = resultsSql(query(scope), "load", resultParts(generators)!);
    expect(sql).toContain("a.connection.entity");
    expect(sql).toContain("marginal_price");
    expect(sql).not.toContain("attributes.e a");
    expect(
      resultsSql(
        query({ ...scope, level: { kind: "component", ctype: "Store" } }),
        "load",
        resultParts({ kind: "component", ctype: "Store" })!,
      ),
    ).toContain("attributes.e");
  });

  it("reads one-port flow and generation times the member's sign", () => {
    const sql = resultsSql(query(scope), "load", resultParts(generators)!);
    expect(sql, "flows count what enters the bus: one-ports sign × p, other ports −p").toContain(
      "CASE WHEN m.ctype IN ('Generator', 'StorageUnit', 'Store', 'Load') THEN coalesce(m.sign, CASE WHEN m.ctype = 'Load' THEN -1 ELSE 1 END) * a.value ELSE -a.value END AS v",
    );
    expect(sql, "a shedding generator's kW is scaled before the tile sums it").toContain(
      "g.sign * a.value AS value",
    );
    expect(sql, "curtailment subtracts it from capacity in the same unit").toContain(
      "sign * coalesce(capacity_opt, capacity) AS cap",
    );
  });

  it("sums capacities in MW, whatever unit a member is rated in", () => {
    const sql = inputsSql(query(scope), "load", inputParts(generators, false));
    expect(sql, "a sign of 1e-3 turns kW into MW and a negative one keeps the size").toContain(
      "abs(coalesce(sign, 1)) * capacity AS capacity",
    );
    expect(sql, "the totals read the converted members").toMatch(/AS actual,[\s\S]*?FROM rated m/);
  });

  it("leaves the shedding generators out of both sides of the capacity factor", () => {
    const plant = /ctype <> 'Generator' OR \w+\.carrier IS DISTINCT FROM 'VOLL'/g;
    const estimated = inputsSql(query(scope), "VOLL", inputParts(generators, false));
    expect(estimated.match(plant), "capacity by carrier, and the p_max_pu estimate").toHaveLength(
      2,
    );
    const solved = resultsSql(query(scope), "VOLL", resultParts(generators)!);
    expect(solved.match(plant), "flows, and generation").toHaveLength(2);
  });

  it("qualifies every relation with the handle's prefix", () => {
    const parts = inputParts(ALL_LOCATIONS, false);
    const inputs = { ...scope, level: ALL_LOCATIONS };
    const sql = inputsSql(query(inputs), "load", parts);
    expect(sql).toContain(`${handle.prefix}.attribute_summary`);
    expect(sql).toContain(`${handle.prefix}."pypsa-eur".location_zones`);
    expect(sql).toContain(`${handle.prefix}.attributes.snapshot_weighting_generators`);
    expect(resultsSql(query(scope), "load", resultParts(generators)!)).toContain(
      `${handle.prefix}.attributes.p`,
    );
  });
});
