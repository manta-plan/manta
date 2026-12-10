// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { beforeEach, describe, expect, it, vi } from "vitest";
import { RecordHandle } from "../../project/lib/record-server/handle";
import { viewRegistrationName } from "../../project/lib/record-server/registrations";
import { EMPTY_FILTERS } from "./inspect-filters";
import { reproducingSql, runResultSql } from "./record-result-source";

const api = vi.hoisted(() => ({ putRegistration: vi.fn() }));
vi.mock("../../project/lib/record-server/api", () => api);

const record = new RecordHandle("project", "store", "base", new Map());

beforeEach(() => {
  api.putRegistration.mockImplementation(async (_project: string, name: string) => ({
    name,
    prefix: name,
    kind: "view",
    views: {},
    manifest: { schema: {} },
  }));
});

describe("result reads", () => {
  it("register and read the revision of the result handle they are given", async () => {
    const handle = record.withRevision("solved");
    const order: string[] = [];
    api.putRegistration.mockImplementation(async (_project: string, name: string) => {
      order.push(`register ${name}`);
      return { name, prefix: handle.prefix, kind: "view", views: {}, manifest: { schema: {} } };
    });
    const sqls: string[] = [];
    vi.spyOn(RecordHandle.prototype, "serverQuery").mockImplementation(async (sql: string) => {
      order.push("query");
      sqls.push(sql);
      return [];
    });

    await runResultSql(handle, "SELECT * FROM attributes.p");

    expect(order[0], "the result is registered before it is read").toBe(
      `register ${viewRegistrationName("solved")}`,
    );
    expect(api.putRegistration).toHaveBeenCalledWith(
      "project",
      viewRegistrationName("solved"),
      expect.objectContaining({ kind: "view", store: "store", revision: "solved" }),
    );
    expect(sqls.at(-1)).toContain(`${handle.prefix}.attributes.p`);
  });
});

describe("built-in queries per result", () => {
  it("reads load_shed from a run that stores p_shed and no rows from one that doesn't", async () => {
    const stored: Record<string, string[]> = { shed: ["p", "p_shed"], plain: ["p"] };
    vi.spyOn(RecordHandle.prototype, "serverQuery").mockImplementation(async function (
      this: RecordHandle,
      sql: string,
    ) {
      if (sql.includes("typeof(snapshot)"))
        return [{ type: "STRUCT(period BIGINT, timestep TIMESTAMP)" }];
      return sql.includes("attribute_summary")
        ? stored[this.revision].map((attribute) => ({ attribute }))
        : [];
    });
    const sqlFor = (revision: string) =>
      reproducingSql(record.withRevision(revision), {
        query: {
          table: "load_shed",
          aggregate: "sum",
          groupBy: [],
          where: [],
          orderBy: null,
          limit: null,
        },
        filters: EMPTY_FILTERS,
      });

    const [shed, plain] = await Promise.all([sqlFor("shed"), sqlFor("plain")]);

    expect(shed).toContain(`${record.withRevision("shed").prefix}.attributes.p_shed`);
    expect(plain).not.toContain("p_shed");
    expect(plain).toContain("WHERE false");
  });
});
