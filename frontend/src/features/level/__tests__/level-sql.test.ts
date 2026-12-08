// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { afterEach, describe, expect, it } from "vitest";
import { setRecordCatalog } from "../../project/lib/record-server/client";
import {
  NO_PERIOD,
  entitiesSql,
  inPeriod,
  levelConditions,
  levelCtes,
  membersSql,
  scopeKey,
  selectionCondition,
  spanCondition,
  spanSql,
  timestepSql,
} from "../level-sql";
import { ALL_ENTITIES } from "../level";

afterEach(() => setRecordCatalog(null));

describe("level SQL", () => {
  it("scopes an entity to the investment period by build year and lifetime", () => {
    expect(entitiesSql("2040")).toContain("coalesce(s.build_year, 0) <= 2040 AND 2040 <");
  });

  it("makes every entity active when the period is not a number", () => {
    expect(entitiesSql("base")).toContain("coalesce(NULL::DOUBLE IS NULL");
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

  it("reads a plain datetime snapshot, with no period, as the timestep itself", () => {
    expect(spanCondition("snapshot", NO_PERIOD, null)).toBe("true");
    const window = {
      start: "2030-01-01T00:00:00Z",
      end: "2030-01-08T00:00:00Z",
      label: "Week",
      months: [0],
    };
    const condition = spanCondition("snapshot", NO_PERIOD, window);
    expect(condition).toBe(
      "snapshot >= '2030-01-01T00:00:00Z'::TIMESTAMP AND snapshot < '2030-01-08T00:00:00Z'::TIMESTAMP AND month(snapshot) IN (1)",
    );
    expect(condition).not.toContain(".period");
    expect(condition).not.toContain(".timestep");
    expect(timestepSql("t.snapshot", NO_PERIOD)).toBe("t.snapshot");
    expect(timestepSql("t.snapshot", "2030")).toBe("t.snapshot.timestep");
  });

  it("counts every entity as active when the record has no periods", () => {
    expect(entitiesSql(NO_PERIOD)).toContain("coalesce(NULL::DOUBLE IS NULL OR");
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

  it("qualifies every relation with the shown catalog, read when the SQL is built", () => {
    const scope = { level: ALL_ENTITIES, period: "2030", timeWindow: null };
    expect(levelCtes(scope)).not.toContain("rec__base.");
    setRecordCatalog("rec__base");
    const sql = levelCtes(scope);
    expect(sql).toContain("rec__base.properties.entity");
    expect(sql).toContain("rec__base.attribute_summary");
    expect(sql).toContain('rec__base."pypsa-eur".branches');
    expect(spanSql("2030", null)).toContain("rec__base.dimensions.snapshot");
  });

  it("keys a scope by level, period, window and locations", () => {
    const a = { level: ALL_ENTITIES, period: "2030", timeWindow: null };
    expect(scopeKey(a)).not.toBe(scopeKey({ ...a, period: "2040" }));
    expect(scopeKey(a)).not.toBe(scopeKey({ ...a, locations: ["x"] }));
  });
});
