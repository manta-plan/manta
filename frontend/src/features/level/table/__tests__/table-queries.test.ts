// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { afterEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_CARRIER_ROLES } from "../../../analyse/lib/carrier-roles";
import { RecordHandle } from "../../../project/lib/record-server/handle";
import { ALL_ENTITIES } from "../../level";
import { geometryCte, peaksCte, withGeometry } from "../table-queries";

const scope = { level: ALL_ENTITIES, period: "2030", timeWindow: null };
const handle = new RecordHandle("project", "store", "base", new Map());
const context = { handle, scope, roles: DEFAULT_CARRIER_ROLES };

afterEach(() => {
  vi.restoreAllMocks();
});

describe("table queries SQL", () => {
  it("reads geometry from the handle's revision, or an empty relation without the view", () => {
    expect(geometryCte(handle, true)).toContain(`${handle.prefix}."pypsa-eur".entity_geometry`);
    expect(geometryCte(handle, true)).toContain("kind IN ('point', 'route')");
    const without = geometryCte(handle, false);
    expect(without).not.toContain("entity_geometry");
    expect(without).toContain("WHERE false");
  });

  it("makes the peaks CTE empty when the record has no p_set view", () => {
    expect(peaksCte(context, "members", () => false)).toContain("WHERE false");
  });

  it("scopes load peaks to the period's snapshots and, over entities, to those in the period", () => {
    const sql = peaksCte(context, "entities", () => true);
    expect(sql).toContain(`${handle.prefix}.attributes.p_set`);
    expect(sql).toContain("m.in_period");
    expect(sql).toContain("a.snapshot.period::VARCHAR = '2030'");
    expect(peaksCte(context, "members", () => true)).not.toContain("m.in_period");
  });
});

describe("withGeometry", () => {
  it("retries without entity_geometry when the view is missing, warning once", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(handle, "serverQuery")
      .mockRejectedValueOnce(new Error("Catalog Error: Table manta.entity_geometry does not exist"))
      .mockResolvedValueOnce([1])
      .mockRejectedValueOnce(new Error("Table manta.entity_geometry does not exist"))
      .mockResolvedValueOnce([2]);
    const built: boolean[] = [];
    const build = (geometry: boolean) => (built.push(geometry), "SELECT 1");
    expect(await withGeometry(handle, build)).toEqual([1]);
    expect(await withGeometry(handle, build)).toEqual([2]);
    expect(built).toEqual([true, false, true, false]);
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it("rethrows any other error", async () => {
    const serverQuery = vi
      .spyOn(handle, "serverQuery")
      .mockRejectedValueOnce(new Error("Binder Error"));
    await expect(withGeometry(handle, () => "SELECT 1")).rejects.toThrow("Binder Error");
    expect(serverQuery).toHaveBeenCalledTimes(1);
  });
});
