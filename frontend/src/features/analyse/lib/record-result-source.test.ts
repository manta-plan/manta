// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { beforeEach, describe, expect, it, vi } from "vitest";
import { RecordHandle } from "../../project/lib/record-server/handle";
import { viewRegistrationName } from "../../project/lib/record-server/registrations";
import { BUILT_IN_ELEMENT_SPECS, follow } from "./built-in-element-specs";
import { BUILT_IN_QUERIES } from "./result-queries";
import {
  conditions,
  elementSql,
  queryWeight,
  recordResultSource,
  reproducingSql,
  runResultSql,
} from "./record-result-source";
import { EMPTY_FILTERS } from "./inspect-filters";

const api = vi.hoisted(() => ({
  putRegistration: vi.fn(),
  onSessionOpened: vi.fn(() => () => {}),
}));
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

  it("compile under the carrier roles they are given, not the ones saved since", async () => {
    const handle = new RecordHandle("project", "store", "base", new Map()).withRevision("solved");
    api.putRegistration.mockResolvedValue({
      name: "n",
      prefix: handle.prefix,
      kind: "view",
      views: {},
      manifest: { schema: {} },
    });
    const sqls: string[] = [];
    vi.spyOn(RecordHandle.prototype, "serverQuery").mockImplementation(async (sql: string) => {
      sqls.push(sql);
      return [];
    });

    await runResultSql(handle, "SELECT @shedding_carrier", { variable: [], shedding: "VOLL" });

    expect(sqls.at(-1), "the captured roles reach the SQL").toContain("'VOLL'");
  });
});

describe("the weight of a query", () => {
  const base = BUILT_IN_ELEMENT_SPECS["weekly-power-balance"].query;
  const request = (table: string, groupBy: string[]) => ({
    query: { ...base, table, groupBy },
    filters: EMPTY_FILTERS,
    roles: { variable: [], shedding: "VOLL" },
  });

  it("is least for a per-period table, and most for a time series", () => {
    expect(queryWeight(request("capacity", ["carrier"])), "no snapshots to read").toBe(0);
    expect(queryWeight(request("supply", ["carrier"]))).toBe(1);
    expect(queryWeight(request("supply", ["snapshot", "carrier"]))).toBe(2);
  });
});

describe("element queries", () => {
  const query = BUILT_IN_ELEMENT_SPECS["weekly-power-balance"].query;
  const roles = { variable: [], shedding: "VOLL" };

  it("asked in one turn by readers with handles of the same revision share one request", async () => {
    const record = new RecordHandle("project", "store", "base", new Map());
    api.putRegistration.mockResolvedValue({
      name: "n",
      prefix: record.withRevision("batched").prefix,
      kind: "view",
      views: {},
      manifest: { schema: {} },
    });
    const single = vi
      .spyOn(RecordHandle.prototype, "serverQuery")
      .mockImplementation(async () => []);
    const shared = vi
      .spyOn(RecordHandle.prototype, "serverQueries")
      .mockImplementation(async (sqls: string[]) => sqls.map(() => []));
    single.mockClear();

    await Promise.all(
      [1, 2, 3].map(() =>
        recordResultSource.runQuery(record.withRevision("batched"), {
          query,
          filters: EMPTY_FILTERS,
          roles,
        }),
      ),
    );

    expect(shared, "the three element queries went in one request").toHaveBeenCalledTimes(1);
    expect(shared.mock.calls[0][0]).toHaveLength(3);
    expect(
      single,
      "only the shape of the snapshot and the stored attributes were asked on their own",
    ).toHaveBeenCalledTimes(2);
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

describe("the week and country conditions", () => {
  const query = BUILT_IN_ELEMENT_SPECS["weekly-power-balance"].query;

  it("keep everything while no week or country is picked", () => {
    expect(conditions({ query, filters: EMPTY_FILTERS })).toEqual([
      "CAST(\"bus_carrier\" AS VARCHAR) IN ('AC')",
    ]);
  });

  it("keep the days of the picked week, counted from 1 January", () => {
    const sql = conditions({ query, filters: { ...EMPTY_FILTERS, week: 2 } });
    expect(sql.join(" ")).toContain(
      "(dayofyear(make_date(2000, month(@timestep(snapshot)), day(@timestep(snapshot)))) - 1) // 7 + 1 = 2",
    );
  });

  it("keep the snapshots of the picked month, whatever the year", () => {
    const sql = conditions({
      query: { ...query, where: follow("month") },
      filters: { ...EMPTY_FILTERS, month: 3 },
    });
    expect(sql).toEqual(["month(@timestep(snapshot)) = 3"]);
  });

  it("count the days of a time range in the leap-year-2000 calendar of the labels", () => {
    const sql = conditions({
      query: { ...query, where: follow("time_range") },
      filters: { ...EMPTY_FILTERS, timeRange: [60, 120] },
    });
    expect(sql.join(" "), "a 1 March of any year is day 61").toContain(
      "dayofyear(make_date(2000, month(@timestep(snapshot)), day(@timestep(snapshot)))) BETWEEN 60 AND 120",
    );
  });

  it("keep the picked countries, quoted", () => {
    const sql = conditions({ query, filters: { ...EMPTY_FILTERS, countries: ["DE", "O'N"] } });
    expect(sql).toContain("\"country\" IN ('DE', 'O''N')");
  });
});

describe("the latest period condition", () => {
  const query = BUILT_IN_ELEMENT_SPECS["merit-order-last-period"].query;

  it("reads the record's last period in the query, whichever year that is", () => {
    const sql = conditions({ query, filters: EMPTY_FILTERS }).join(" ");
    expect(sql).toContain(
      'CAST("period" AS VARCHAR) IN ((SELECT max(@period_text(snapshot)) FROM dimensions.snapshot))',
    );
    expect(sql, "no year is written into the built-in element").not.toContain("2050");
  });
});

describe("built-in queries per result", () => {
  it("reads load_shed from a run that stores p_shed and no rows from one that doesn't", async () => {
    const stored: Record<string, string[]> = { shed: ["p", "p_shed"], plain: ["p"] };
    vi.spyOn(RecordHandle.prototype, "serverQuery").mockImplementation(async function (
      this: RecordHandle,
      sql: string,
    ) {
      if (sql.includes("struct_keys(snapshot)")) return [{ periods: true }];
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
