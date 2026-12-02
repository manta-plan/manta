// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { afterEach, describe, expect, it, vi } from "vitest";
import { RecordScope } from "../../../project/lib/record-server/scope";
import { ALL_ENTITIES } from "../../level";
import { geometryCte, peaksCte, withGeometry } from "../table-queries";

const scope = { level: ALL_ENTITIES, period: "2030", timeWindow: null };
const rs = new RecordScope("project", "store", "base", new Map());

afterEach(() => {
  vi.restoreAllMocks();
});

describe("table queries SQL", () => {
  it("reads geometry from the scope's revision, or an empty relation without the view", () => {
    expect(geometryCte(rs, true)).toContain(`${rs.prefix}."pypsa-eur".entity_geometry`);
    expect(geometryCte(rs, true)).toContain("kind IN ('point', 'route')");
    const without = geometryCte(rs, false);
    expect(without).not.toContain("entity_geometry");
    expect(without).toContain("WHERE false");
  });

  it("makes the peaks CTE empty when the record has no p_set view", () => {
    expect(peaksCte(rs, scope, "members", () => false)).toContain("WHERE false");
  });

  it("scopes load peaks to the period's snapshots and, over entities, to those in the period", () => {
    const sql = peaksCte(rs, scope, "entities", () => true);
    expect(sql).toContain(`${rs.prefix}.attributes.p_set`);
    expect(sql).toContain("m.in_period");
    expect(sql).toContain("a.snapshot.period::VARCHAR = '2030'");
    expect(peaksCte(rs, scope, "members", () => true)).not.toContain("m.in_period");
  });
});

describe("withGeometry", () => {
  it("retries without entity_geometry when the view is missing, warning once", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const serverQuery = vi
      .spyOn(rs, "serverQuery")
      .mockRejectedValueOnce(new Error("Catalog Error: Table manta.entity_geometry does not exist"))
      .mockResolvedValueOnce([1])
      .mockRejectedValueOnce(new Error("Table manta.entity_geometry does not exist"))
      .mockResolvedValueOnce([2]);
    const built: boolean[] = [];
    const build = (geometry: boolean) => (built.push(geometry), "SELECT 1");
    expect(await withGeometry(rs, build)).toEqual([1]);
    expect(await withGeometry(rs, build)).toEqual([2]);
    expect(built).toEqual([true, false, true, false]);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(serverQuery).toHaveBeenCalledTimes(4);
  });

  it("rethrows any other error", async () => {
    const serverQuery = vi
      .spyOn(rs, "serverQuery")
      .mockRejectedValueOnce(new Error("Binder Error"));
    await expect(withGeometry(rs, () => "SELECT 1")).rejects.toThrow("Binder Error");
    expect(serverQuery).toHaveBeenCalledTimes(1);
  });
});
