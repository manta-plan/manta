// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it, vi } from "vitest";
import { DEFAULT_CARRIER_ROLES } from "../../analyse/lib/carrier-roles";
import type { ViewRegistration } from "../../project/lib/record-server/api";
import { RecordHandle } from "../../project/lib/record-server/handle";
import { ALL_ENTITIES } from "../level";
import { loadEntityDims, loadMemberRows, loadMixedRows } from "../table/table-queries";
import { loadInputs } from "../tiles/tile-queries";
import { inputParts } from "../tiles/tile-sql";

const scope = { level: ALL_ENTITIES, period: "2030", timeWindow: null };
const roles = DEFAULT_CARRIER_ROLES;

/** A revision whose schema declares `properties` of the entity dim, and the SQL read from it. */
function revisionDeclaring(properties: string[]) {
  const handle = new RecordHandle("project", "store", "revision", new Map());
  const entity = Object.fromEntries(properties.map((name) => [name, {}]));
  vi.spyOn(handle, "register").mockResolvedValue({
    manifest: { schema: { properties: { entity } } },
  } as unknown as ViewRegistration);
  const serverQuery = vi.spyOn(handle, "serverQuery").mockResolvedValue([{}]);
  return { handle, sql: () => serverQuery.mock.calls[0][0] };
}

const statusReads: [string, (handle: RecordHandle) => Promise<unknown>][] = [
  ["loadInputs", (handle) => loadInputs({ handle, scope, roles }, inputParts(ALL_ENTITIES, false))],
  ["loadMixedRows", (handle) => loadMixedRows({ handle, scope, roles }, () => true)],
  ["loadMemberRows", (handle) => loadMemberRows({ handle, scope, roles })],
  ["loadEntityDims", (handle) => loadEntityDims(handle, "g1")],
];

describe("optional entity properties", () => {
  it.each([
    { subject: "entity", declared: ["asset_status"] },
    { subject: "bus", declared: [] },
  ])("declaredProperties($subject) is $declared", async ({ subject, declared }) => {
    const { handle } = revisionDeclaring(["asset_status"]);
    expect([...(await handle.declaredProperties(subject))]).toEqual(declared);
  });

  describe.each(statusReads)("%s", (_name, read) => {
    it.each([
      { properties: ["asset_status"], expected: "p.asset_status::VARCHAR AS status" },
      { properties: [], expected: "NULL::VARCHAR AS status" },
    ])("reads the status as $expected", async ({ properties, expected }) => {
      const { handle, sql } = revisionDeclaring(properties);
      await read(handle);
      expect(sql(), "the column is named only where the revision declares it").toContain(expected);
    });
  });

  it.each([
    {
      properties: ["technology_group"],
      group: "p.technology_group::VARCHAR",
      geometry: "NULL::VARCHAR",
    },
    { properties: ["geometry"], group: "NULL::VARCHAR", geometry: "p.geometry::VARCHAR" },
  ])("loadEntityDims checks each property: $properties", async (example) => {
    const { handle, sql } = revisionDeclaring(example.properties);
    await loadEntityDims(handle, "g1");
    expect(sql()).toContain(`${example.group} AS technology_group`);
    expect(sql(), "a blank geometry reads as none").toContain(
      `nullif(trim(${example.geometry}), '') AS geometry`,
    );
  });
});
