// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { beforeEach, describe, expect, it, vi } from "vitest";
import { RecordHandle } from "../../project/lib/record-server/handle";
import { ALL_ENTITIES } from "../level";
import type { LevelQueryScope } from "../level-sql";
import {
  attributeDim,
  loadAttributeAggregate,
  loadAttributeEach,
  loadAttributeOptions,
  loadAvailable,
  loadAxis,
  loadOptimisedMix,
  loadPicked,
  loadPower,
} from "../chart/chart-sql";

const scope: LevelQueryScope = { level: ALL_ENTITIES, period: "2030", timeWindow: null };

const queries: string[] = [];

function recordHandle(revision: string): RecordHandle {
  const handle = new RecordHandle("project", "store", revision, new Map());
  vi.spyOn(handle, "serverQuery").mockImplementation(async (sql: string) => {
    queries.push(sql);
    return [];
  });
  return handle;
}

const handle = recordHandle("rec");

beforeEach(() => {
  queries.length = 0;
});

describe("chart SQL", () => {
  it("picks where an attribute sits from the manifest's dims", () => {
    expect(attributeDim(["entity", "connection"])).toBe("connection");
    expect(attributeDim(["bus"])).toBe("bus");
    expect(attributeDim(["bus", "entity"])).toBe("entity");
    expect(attributeDim(undefined)).toBe("entity");
  });

  it("reads the axis from the period's snapshots in the handle's revision", async () => {
    await loadAxis(handle, scope);
    expect(queries[0]).toContain(`${handle.prefix}.dimensions.snapshot`);
    expect(queries[0]).toContain(`${handle.prefix}.attributes.snapshot_weighting_generators`);
    expect(queries[0]).toContain("snapshot.period::VARCHAR = '2030'");
  });

  it("qualifies every relation with the prefix of the handle it is given", async () => {
    await loadAvailable(handle, scope, { optimised: false, vreOnly: true, byCarrier: true });
    expect(queries[0]).toContain(`${handle.prefix}.attribute_summary`);
    expect(queries[0]).toContain(`${handle.prefix}.attributes."p_max_pu"`);
    const other = recordHandle("other");
    await loadAvailable(other, scope, {
      optimised: false,
      vreOnly: true,
      byCarrier: true,
    });
    expect(queries[1]).toContain(`${other.prefix}.attribute_summary`);
    expect(queries[1]).not.toContain(handle.prefix);
  });

  it("starts every read from the level's CTEs and joins the span", async () => {
    await loadAttributeAggregate(
      handle,
      scope,
      { ctype: "Generator", attribute: "p_max_pu", dim: "entity", optimised: false },
      "weighted",
    );
    const sql = queries[0];
    expect(sql).toMatch(/WITH entities AS/);
    expect(sql).toContain("span AS");
    expect(sql).toContain("FROM span t CROSS JOIN keys k");
    expect(sql).toContain("capacity AS weight");
  });

  it("weights by optimised capacity in a run result", async () => {
    await loadAttributeAggregate(
      handle,
      scope,
      { ctype: "Generator", attribute: "p_max_pu", dim: "entity", optimised: true },
      "mean",
    );
    expect(queries[0]).toContain("coalesce(capacity_opt, capacity) AS weight");
    expect(queries[0]).toContain("avg(v.value)");
  });

  it("orders the options by columns, and keeps ORDER BY on selected columns with GROUP BY ALL", async () => {
    await loadAttributeOptions(handle, scope, true);
    const sql = queries.find((q) => q.includes("GROUP BY ALL"))!;
    expect(sql).toContain("ORDER BY 1, 2");
    expect(queries.some((q) => q.includes(`${handle.prefix}."pypsa-eur".bus_location`))).toBe(true);
  });

  it("returns nothing for Each when no series is found, without a second read", async () => {
    expect(
      await loadAttributeEach(
        handle,
        scope,
        { ctype: "Load", attribute: "p_set", dim: "entity", optimised: false },
        12,
      ),
    ).toEqual([]);
    expect(queries).toHaveLength(1);
    expect(queries[0]).toContain("LIMIT 12");
  });

  it("makes a connection attribute's join pick the entity's own end", async () => {
    await loadPicked(handle, scope, [
      { attribute: "p", dim: "connection", subject: "G 1", bus: null },
    ]);
    expect(queries[0]).toContain("c.connection.port = 0");
    expect(queries[0]).toContain("'G 1'");
  });

  it("quotes names into the optimised mix query", async () => {
    await loadOptimisedMix(
      handle,
      { ...scope, level: { kind: "bus", bus: "it's", location: null } },
      "capacity",
      "bus",
    );
    expect(queries[0]).toContain("'it''s'");
  });

  it("counts power as the table does: a storage unit's discharge, a line's flow in absolute value", async () => {
    await loadPower(handle, scope, ["StorageUnit", "Line", "Generator"], { byCarrier: true });
    const sql = queries.at(-1)!;
    expect(sql).toContain("WHEN m.ctype = 'StorageUnit' THEN greatest(p.value, 0)");
    expect(sql).toContain("WHEN m.ctype = 'Line' THEN abs(p.value)");
    expect(sql).toContain("WHEN m.ctype = 'Generator' THEN p.value");
  });
});
