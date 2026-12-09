// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it, vi } from "vitest";
import { RecordHandle } from "../../project/lib/record-server/handle";
import { viewRegistrationName } from "../../project/lib/record-server/registrations";
import { BUILT_IN_ELEMENT_SPECS } from "./built-in-element-specs";
import { EMPTY_FILTERS } from "./inspect-filters";
import { conditions, runResultSql } from "./record-result-source";

const api = vi.hoisted(() => ({ putRegistration: vi.fn() }));
vi.mock("../../project/lib/record-server/api", () => api);

describe("result reads", () => {
  it("register and read the revision of the result handle they are given", async () => {
    const record = new RecordHandle("project", "store", "base", new Map());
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

describe("the week and country conditions", () => {
  const query = BUILT_IN_ELEMENT_SPECS["weekly-power-balance"].query;

  it("keep everything while no week or country is picked", () => {
    expect(conditions({ query, filters: EMPTY_FILTERS })).toEqual([
      "CAST(\"bus_carrier\" AS VARCHAR) IN ('AC')",
    ]);
  });

  it("keep the days of the picked week, counted from 1 January", () => {
    const sql = conditions({ query, filters: { ...EMPTY_FILTERS, week: 2 } });
    expect(sql).toContain("(dayofyear(@timestep(snapshot)) - 1) // 7 + 1 = 2");
  });

  it("keep the picked countries, quoted", () => {
    const sql = conditions({ query, filters: { ...EMPTY_FILTERS, countries: ["DE", "O'N"] } });
    expect(sql).toContain("\"country\" IN ('DE', 'O''N')");
  });
});
