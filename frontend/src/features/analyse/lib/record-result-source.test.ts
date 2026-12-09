// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it, vi } from "vitest";
import { RecordHandle } from "../../project/lib/record-server/handle";
import { viewRegistrationName } from "../../project/lib/record-server/registrations";
import { BUILT_IN_QUERIES } from "./result-queries";
import { elementSql, runResultSql } from "./record-result-source";
import { EMPTY_FILTERS } from "./inspect-filters";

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

describe("the SQL of a query over snapshots", () => {
  const prices = BUILT_IN_QUERIES.find((query) => query.name === "prices")!;
  const sqlAt = (resolution?: "day" | "week") =>
    elementSql(prices, {
      query: {
        table: "prices",
        aggregate: "avg",
        groupBy: ["snapshot"],
        where: [],
        orderBy: null,
        limit: null,
        resolution,
      },
      filters: EMPTY_FILTERS,
    });

  it("groups by the day or the week's Monday when asked, ordered by the group's first snapshot", () => {
    expect(sqlAt()).toContain("'%-d %b %H:%M'");
    expect(sqlAt("day")).toContain("strftime(@timestep(snapshot), '%-d %b') AS x");
    expect(sqlAt("week")).toContain("date_trunc('week', @timestep(snapshot))");
    expect(sqlAt("week")).toContain("epoch(min(@timestep(snapshot)))");
    expect(sqlAt(), "each snapshot is its own group").toContain("epoch(any_value(");
  });

  it("ignores the resolution when the X axis isn't the snapshot", () => {
    const sql = elementSql(prices, {
      query: {
        table: "prices",
        aggregate: "avg",
        groupBy: ["bus"],
        where: [],
        orderBy: null,
        limit: null,
        resolution: "day",
      },
      filters: EMPTY_FILTERS,
    });

    expect(sql).not.toContain("'%-d %b')");
  });
});
