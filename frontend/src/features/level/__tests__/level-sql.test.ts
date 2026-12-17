// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import { DEFAULT_CARRIER_ROLES } from "../../analyse/lib/carrier-roles";
import { RecordHandle } from "../../project/lib/record-server/handle";
import {
  activeInSql,
  builtInSql,
  periodScopeSql,
  NO_PERIOD,
  entitiesSql,
  hasPeriodsSql,
  inPeriod,
  levelConditions,
  levelCtes,
  membersSql,
  scopeKey,
  selectionCondition,
  spanCondition,
  spanSql,
} from "../level-sql";
import { ALL_ENTITIES } from "../level";

const handle = new RecordHandle("project", "store", "base", new Map());

describe("level SQL", () => {
  it("asks one snapshot whether its struct has a period field", () => {
    expect(hasPeriodsSql("dimensions.snapshot")).toBe(
      "SELECT list_contains(struct_keys(snapshot), 'period') AS periods FROM dimensions.snapshot LIMIT 1",
    );
  });

  it("scopes an entity to the investment period by build year and lifetime", () => {
    expect(entitiesSql(handle, "2040")).toContain("coalesce(s.build_year, 0) <= 2040 AND 2040 <");
  });

  it("gives one-ports PyPSA's sign and branches none", () => {
    expect(entitiesSql(handle, "2030"), "sign is NULL for links, lines and transformers").toMatch(
      /CASE WHEN e\.ctype IN \('Generator', 'StorageUnit', 'Store', 'Load'\)\s+THEN coalesce\(e\.sign, .*\) END AS sign/,
    );
  });

  it("makes every entity active when the period is not a number", () => {
    expect(entitiesSql(handle, "base")).toContain("coalesce(NULL::DOUBLE IS NULL");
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
    const scope = { level: ALL_ENTITIES, period: "2030", timeWindow: null, locations: ["A"] };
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

  it("limits snapshots to the period and the time window", () => {
    expect(spanCondition("snapshot", "2030", null)).toBe("snapshot.period::VARCHAR = '2030'");
    const window = { start: "2030-01-01T00:00:00Z", end: "2030-01-08T00:00:00Z", label: "Week" };
    const condition = spanCondition("snapshot", "2030", window);
    expect(condition).toContain("snapshot.timestep >= '2030-01-01T00:00:00Z'::TIMESTAMP");
    expect(condition).toContain("snapshot.timestep < '2030-01-08T00:00:00Z'::TIMESTAMP");
  });

  it("reads a snapshot over timestep alone by its timestep, with no period", () => {
    expect(spanCondition("snapshot", NO_PERIOD, null)).toBe("true");
    const window = {
      start: "2030-01-01T00:00:00Z",
      end: "2030-01-08T00:00:00Z",
      label: "Week",
      months: [0],
    };
    const condition = spanCondition("snapshot", NO_PERIOD, window);
    expect(condition).toBe(
      "snapshot.timestep >= '2030-01-01T00:00:00Z'::TIMESTAMP AND snapshot.timestep < '2030-01-08T00:00:00Z'::TIMESTAMP AND month(snapshot.timestep) IN (1)",
    );
    expect(condition).not.toContain(".period");
  });

  it("counts every entity as active when the record has no periods", () => {
    expect(entitiesSql(handle, NO_PERIOD)).toContain("coalesce(NULL::DOUBLE IS NULL OR");
    expect(inPeriod(NO_PERIOD)).toBe("");
    expect(inPeriod("2030")).toBe(" in 2030");
  });

  it("keeps only a season's months inside its bounds, and tells windows apart in cache keys", () => {
    const winter = {
      start: "2030-01-01T00:00:00Z",
      end: "2031-01-01T00:00:00Z",
      label: "Winter",
      months: [11, 0, 1],
    };
    expect(spanCondition("snapshot", "2030", winter)).toContain(
      "month(snapshot.timestep) IN (12, 1, 2)",
    );
    const plain = { ...winter, months: undefined };
    const scope = { level: ALL_ENTITIES, period: "2030", timeWindow: winter };
    expect(scopeKey(scope)).not.toBe(scopeKey({ ...scope, timeWindow: plain }));
  });

  it("qualifies every relation with the handle's prefix", () => {
    const scope = { level: ALL_ENTITIES, period: "2030", timeWindow: null };
    const sql = levelCtes({ handle, scope, roles: DEFAULT_CARRIER_ROLES });
    expect(sql).toContain(`${handle.prefix}.properties.entity`);
    expect(sql).toContain(`${handle.prefix}.attribute_summary`);
    expect(sql).toContain(`${handle.prefix}."pypsa-eur".branches`);
    expect(spanSql(handle, "2030", null)).toContain(`${handle.prefix}.dimensions.snapshot`);
  });

  it("keys a scope by level, period, window and locations", () => {
    const a = { level: ALL_ENTITIES, period: "2030", timeWindow: null };
    expect(scopeKey(a)).not.toBe(scopeKey({ ...a, period: "2040" }));
    expect(scopeKey(a)).not.toBe(scopeKey({ ...a, locations: ["x"] }));
  });

  it.each([
    [
      ["2050"],
      "((e.extendable AND e.build_year_unset) OR (e.build_year > 2040 AND e.build_year <= 2050 AND 2050 < e.build_year + e.lifetime))",
    ],
    [
      ["2030"],
      "((e.extendable AND e.build_year_unset) OR (e.build_year = 2030 AND 2030 < e.build_year + e.lifetime))",
    ],
    [
      ["2040"],
      "((e.extendable AND e.build_year_unset) OR (e.build_year > 2030 AND e.build_year <= 2040 AND 2040 < e.build_year + e.lifetime))",
    ],
    [
      ["2030", "2050"],
      "((e.extendable AND e.build_year_unset) OR (e.build_year = 2030 AND 2030 < e.build_year + e.lifetime) OR (e.build_year > 2040 AND e.build_year <= 2050 AND 2050 < e.build_year + e.lifetime))",
    ],
    [
      ["before"],
      "(NOT (e.extendable AND e.build_year_unset) AND e.build_year < 2030 AND 2030 < e.build_year + e.lifetime)",
    ],
    [
      ["before", "2040"],
      "((e.extendable AND e.build_year_unset) OR (e.build_year > 2030 AND e.build_year <= 2040 AND 2040 < e.build_year + e.lifetime) OR (NOT (e.extendable AND e.build_year_unset) AND e.build_year < 2030 AND 2030 < e.build_year + e.lifetime))",
    ],
    [[], "false"],
  ])(
    "matches what is built in %j and still active in it, before the first period apart",
    (selected, condition) => {
      expect(builtInSql(["2030", "2040", "2050"], selected)).toBe(condition);
    },
  );

  it.each([
    [[NO_PERIOD], [NO_PERIOD]],
    [["a", "b"], ["b"]],
    [["2030"], ["2030"]],
  ])(
    "matches every entity for periods %j, as none can be told apart by build year",
    (periods, selected) => {
      expect(builtInSql(periods, selected)).toBe("true");
    },
  );

  it("matches every entity active in a record without periods", () => {
    expect(activeInSql([NO_PERIOD], [NO_PERIOD])).toBe("true");
  });

  it.each(["built", "active"] as const)(
    "matches what is active in the one period of a record with one, for %s",
    (scope) => {
      expect(periodScopeSql(scope, ["2030"], ["2030"])).toBe(
        "(e.build_year <= 2030 AND 2030 < e.build_year + e.lifetime)",
      );
    },
  );

  it("refuses a period the record doesn't have", () => {
    expect(() => builtInSql(["2030", "2040"], ["2050"])).toThrow("2050");
    expect(() => activeInSql(["2030", "2040"], ["2050"])).toThrow("2050");
  });

  it.each([
    [["2040"], "(e.build_year <= 2040 AND 2040 < e.build_year + e.lifetime)"],
    [
      ["2030", "2050"],
      "((e.build_year <= 2030 AND 2030 < e.build_year + e.lifetime) OR (e.build_year <= 2050 AND 2050 < e.build_year + e.lifetime))",
    ],
    [[], "false"],
  ])("matches what is active in %j", (selected, condition) => {
    expect(activeInSql(["2030", "2040", "2050"], selected)).toBe(condition);
  });
});
