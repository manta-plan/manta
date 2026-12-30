// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { beforeAll, describe, expect, it, vi } from "vitest";
import { DEFAULT_CARRIER_ROLES } from "../../analyse/lib/carrier-roles";
import { atRecord, createRecord, duckdb, openDuckDb } from "../../analyse/lib/fake-record";
import { RecordHandle } from "../../project/lib/record-server/handle";
import { loadPicked, type PickQuery } from "../chart/chart-sql";
import { ALL_ENTITIES } from "../level";

vi.mock("../../project/lib/record-server/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../project/lib/record-server/client")>()),
  ...(await import("../../analyse/lib/fake-record")).fakeClient,
}));

const handle = new RecordHandle("project", "store", "picked", new Map());

const read = (picks: PickQuery[]) =>
  loadPicked(
    {
      handle,
      scope: { level: ALL_ENTITIES, period: "2030", timeWindow: null },
      roles: DEFAULT_CARRIER_ROLES,
    },
    picks,
  );

const availability: PickQuery = {
  attribute: "p_max_pu",
  dim: "entity",
  subject: "wind",
  bus: null,
};
const output = (bus: string): PickQuery => ({
  attribute: "p",
  dim: "connection",
  subject: "plant",
  bus,
});
const shed: PickQuery = { attribute: "p_shed", dim: "bus", subject: "b2", bus: null };

beforeAll(async () => {
  await openDuckDb();
  createRecord(handle);
  duckdb.run(
    atRecord(
      `CREATE TABLE attributes.snapshot_weighting_generators AS
        SELECT snapshot, 1.0 AS value FROM dimensions.snapshot;
      ALTER TABLE attributes.p_shed ALTER value TYPE DOUBLE`,
      handle,
    ),
  );
  vi.spyOn(handle, "declaredAttributes").mockResolvedValue(new Set(["p", "p_max_pu", "p_shed"]));
});

describe("loadPicked", () => {
  it("reads entity, connection and bus attributes in one query, in pick order", async () => {
    const picks = [availability, output("b1 H2"), shed, output("b2")];
    const alone = await Promise.all(picks.map(async (pick) => (await read([pick]))[0]));
    duckdb.asked.length = 0;
    const together = await read(picks);
    expect(together, "each series has the values it has on its own").toEqual(alone);
    expect(together[2], "the bus attribute's").toEqual([3, 3]);
    expect(together[1], "the two outputs of one link differ").not.toEqual(together[3]);
    expect(together.flat(), "every series has a value at both snapshots").not.toContain(null);
    expect(duckdb.asked, "one query for the values and one for the axis").toHaveLength(2);
  });

  it("leaves a series empty whose attribute the revision doesn't declare, and reads the others", async () => {
    const undeclared: PickQuery = { ...availability, attribute: "p_set" };
    const [missing, values] = await read([undeclared, shed]);
    expect(missing).toEqual([null, null]);
    expect(values).toEqual([3, 3]);
  });
});
