// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it, vi } from "vitest";
import { RecordScope } from "../../project/lib/record-server/scope";
import { viewRegistrationName } from "../../project/lib/record-server/registrations";
import { resultScope, runResultSql } from "./record-result-source";

const api = vi.hoisted(() => ({ putRegistration: vi.fn() }));
vi.mock("../../project/lib/record-server/api", () => api);

describe("result reads", () => {
  it("register and read the revision of the result scope they are given", async () => {
    const record = new RecordScope("project", "store", "base", new Map());
    const scope = resultScope(record, {
      id: "base/myopic",
      label: "Base case, myopic",
      scenario: "base",
      scenarioLabel: "Base case",
      revision: "solved",
    });
    const order: string[] = [];
    api.putRegistration.mockImplementation(async (_project: string, name: string) => {
      order.push(`register ${name}`);
      return { name, prefix: scope.prefix, kind: "view", views: {}, manifest: { schema: {} } };
    });
    const sqls: string[] = [];
    vi.spyOn(RecordScope.prototype, "serverQuery").mockImplementation(async (sql: string) => {
      order.push("query");
      sqls.push(sql);
      return [];
    });

    await runResultSql(scope, "SELECT * FROM attributes.p");

    expect(order[0], "the result is registered before it is read").toBe(
      `register ${viewRegistrationName("solved")}`,
    );
    expect(api.putRegistration).toHaveBeenCalledWith(
      "project",
      viewRegistrationName("solved"),
      expect.objectContaining({ kind: "view", store: "store", revision: "solved" }),
    );
    expect(sqls.at(-1)).toContain(`${scope.prefix}.attributes.p`);
  });
});
