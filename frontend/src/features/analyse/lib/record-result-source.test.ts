// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it, vi } from "vitest";
import { RecordHandle } from "../../project/lib/record-server/handle";
import { viewRegistrationName } from "../../project/lib/record-server/registrations";
import { resultHandle, runResultSql } from "./record-result-source";

const api = vi.hoisted(() => ({ putRegistration: vi.fn() }));
vi.mock("../../project/lib/record-server/api", () => api);

describe("result reads", () => {
  it("register and read the revision of the result handle they are given", async () => {
    const record = new RecordHandle("project", "store", "base", new Map());
    const handle = resultHandle(record, {
      id: "base/myopic",
      label: "Base case, myopic",
      scenario: "base",
      scenarioLabel: "Base case",
      revision: "solved",
    });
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
