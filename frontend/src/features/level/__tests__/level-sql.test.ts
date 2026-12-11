// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import { RecordHandle } from "../../project/lib/record-server/handle";
import {
  entitiesSql,
  inSelection,
  levelConditions,
  levelCtes,
  membersSql,
  scopeKey,
  selectionCondition,
  spanCondition,
  spanSql,
  timestepSql,
  type SnapshotSelection,
} from "../level-sql";
import { ALL_ENTITIES } from "../level";

const handle = new RecordHandle("project", "store", "base", new Map());

describe("level SQL", () => {
  it("makes every entity active when the period is not a number", () => {
    expect(entitiesSql(handle, { period: "base" })).toContain("coalesce(NULL::DOUBLE IS NULL");
  });

  it("filters members by level and selected locations, with values quoted", () => {
    const sql = membersSql({ kind: "carrier", ctype: "Generator", carrier: "it's" }, ["BE0 1"]);
    expect(sql).toContain("in_period");
    expect(sql).toContain("ctype = 'Generator'");
    expect(sql).toContain("carrier IS NOT DISTINCT FROM 'it''s'");
    expect(sql).toContain("list_has_any(locations, ['BE0 1'])");
    expect(membersSql(ALL_ENTITIES)).toBe("SELECT * FROM entities WHERE in_period");
  });

  it("lets selected locations replace a location level's location instead of ANDing it", () => {
    const conditions = levelConditions({ kind: "location", location: "A" }, ["B"]);
    expect(conditions).toEqual(["list_has_any(locations, ['B'])"]);
    expect(
      conditions.some((condition) => condition.includes("'A'")),
      "entities at B need not touch A",
    ).toBe(false);
  });

  it("narrows by the selection as a union of its parts that are set", () => {
    expect(selectionCondition(["A"], []), "locations only").toBe("list_has_any(locations, ['A'])");
    expect(selectionCondition([], ["AC 0", "it's"]), "lines only").toBe(
      "entity IN ('AC 0', 'it''s')",
    );
    expect(selectionCondition(["A", "B"], ["AC 0"]), "both").toBe(
      "(list_has_any(locations, ['A', 'B']) OR entity IN ('AC 0'))",
    );
    expect(selectionCondition([], []), "no selection, no condition").toBeNull();
    expect(levelConditions(ALL_ENTITIES), "nothing changes without a selection").toEqual([]);
  });

  it("lets selected lines replace a location level's location too", () => {
    expect(levelConditions({ kind: "location", location: "A" }, [], null, ["AC 0"])).toEqual([
      "entity IN ('AC 0')",
    ]);
    expect(levelConditions({ kind: "component", ctype: "Line" }, ["B"], null, ["AC 0"])).toEqual([
      "ctype = 'Line'",
      "(list_has_any(locations, ['B']) OR entity IN ('AC 0'))",
    ]);
  });

  it("keys a scope by its selected lines as well as its locations", () => {
    const scope = {
      level: ALL_ENTITIES,
      snapshot: { period: "2030" },
      timeWindow: null,
      locations: ["A"],
    };
    expect(scopeKey({ ...scope, lines: ["AC 0"] })).not.toBe(scopeKey(scope));
  });

  it("keeps non-location narrowing when locations are selected", () => {
    const conditions = levelConditions({ kind: "component", ctype: "Generator" }, ["A", "B"], {
      kind: "location",
      location: "C",
    });
    expect(conditions, "generators at A or B; the cross-filter's location is replaced").toEqual([
      "ctype = 'Generator'",
      "list_has_any(locations, ['A', 'B'])",
    ]);
  });

  it.each<{
    snapshot: SnapshotSelection;
    timestep: string;
    fields: string[];
    year: string | null;
    phrase: string;
  }>([
    { snapshot: {}, timestep: "t.snapshot", fields: [], year: null, phrase: "" },
    {
      snapshot: { period: "2030" },
      timestep: "t.snapshot.timestep",
      fields: [`t.snapshot."period"::VARCHAR = '2030'`],
      year: "2030",
      phrase: " in 2030",
    },
    {
      snapshot: { period: "2030", weather_year: "2013" },
      timestep: "t.snapshot.timestep",
      fields: [
        `t.snapshot."period"::VARCHAR = '2030'`,
        `t.snapshot."weather_year"::VARCHAR = '2013'`,
      ],
      year: "2030",
      phrase: " in 2030, 2013",
    },
    {
      snapshot: { investment_horizon: "it's long" },
      timestep: "t.snapshot.timestep",
      fields: [`t.snapshot."investment_horizon"::VARCHAR = 'it''s long'`],
      year: null,
      phrase: " in it's long",
    },
  ])(
    "scopes a $snapshot snapshot to its fields and window",
    ({ snapshot, timestep, fields, year, phrase }) => {
      expect(timestepSql("t.snapshot", snapshot)).toBe(timestep);
      expect(spanCondition("t.snapshot", snapshot, null)).toBe(fields.join(" AND ") || "true");
      const window = {
        start: "2030-01-01T00:00:00Z",
        end: "2030-01-08T00:00:00Z",
        label: "Week",
        months: [0],
      };
      expect(spanCondition("t.snapshot", snapshot, window)).toBe(
        [
          ...fields,
          `${timestep} >= '2030-01-01T00:00:00Z'::TIMESTAMP`,
          `${timestep} < '2030-01-08T00:00:00Z'::TIMESTAMP`,
          `month(${timestep}) IN (1)`,
        ].join(" AND "),
      );
      expect(entitiesSql(handle, snapshot)).toContain(
        year === null
          ? "coalesce(NULL::DOUBLE IS NULL OR"
          : `coalesce(s.build_year, 0) <= ${year} AND ${year} <`,
      );
      expect(inSelection(snapshot)).toBe(phrase);
    },
  );

  it("keeps only a season's months inside its bounds, and tells windows apart in cache keys", () => {
    const winter = {
      start: "2030-01-01T00:00:00Z",
      end: "2031-01-01T00:00:00Z",
      label: "Winter",
      months: [11, 0, 1],
    };
    expect(spanCondition("snapshot", { period: "2030" }, winter)).toContain(
      "month(snapshot.timestep) IN (12, 1, 2)",
    );
    const plain = { ...winter, months: undefined };
    const scope = { level: ALL_ENTITIES, snapshot: { period: "2030" }, timeWindow: winter };
    expect(scopeKey(scope)).not.toBe(scopeKey({ ...scope, timeWindow: plain }));
  });

  it("qualifies every relation with the handle's prefix", () => {
    const scope = { level: ALL_ENTITIES, snapshot: { period: "2030" }, timeWindow: null };
    const sql = levelCtes({ handle, scope });
    expect(sql).toContain(`${handle.prefix}.properties.entity`);
    expect(sql).toContain(`${handle.prefix}.attribute_summary`);
    expect(sql).toContain(`${handle.prefix}."pypsa-eur".branches`);
    expect(spanSql(handle, { period: "2030" }, null)).toContain(
      `${handle.prefix}.dimensions.snapshot`,
    );
  });

  it("keys a scope by level, snapshot selection, window and locations", () => {
    const a = { level: ALL_ENTITIES, snapshot: { period: "2030" }, timeWindow: null };
    expect(scopeKey(a)).not.toBe(
      scopeKey({ ...a, snapshot: { period: "2030", weather_year: "2013" } }),
    );
    expect(scopeKey(a)).not.toBe(scopeKey({ ...a, locations: ["x"] }));
  });
});
