// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../../../../api/manta";
import { RecordHandle } from "../../../project/lib/record-server/handle";
import { viewRegistrationName } from "../../../project/lib/record-server/registrations";
import { BUILT_IN_ELEMENT_SPECS, follow } from "../built-in-element-specs";
import { BUILT_IN_QUERIES, SOLVED_PERIODS } from "../result-queries";
import { conditions, elementSql } from "../element-sql";
import { queryWeight, recordResultSource, reproducingSql } from "../record-result-source";
import { runResultSql } from "../result-sql";
import { EMPTY_FILTERS } from "../inspect-filters";

const api = vi.hoisted(() => ({
  putRegistration: vi.fn(),
  onSessionOpened: vi.fn(() => () => {}),
  getResultSelection: vi.fn(),
}));
vi.mock("../../../project/lib/record-server/api", () => api);

const client = vi.hoisted(() => ({ serverQuery: vi.fn() }));
vi.mock("../../../project/lib/record-server/client", async (original) => ({
  ...(await original<object>()),
  serverQuery: client.serverQuery,
}));

const record = new RecordHandle("project", "store", "base", new Map());

const registration = (name: string, attributes: string[] = ["p"]) => ({
  name,
  prefix: name,
  kind: "view",
  views: { attributes },
  manifest: { schema: { attributes: Object.fromEntries(attributes.map((name) => [name, {}])) } },
});

beforeEach(() => {
  api.putRegistration.mockImplementation(async (_project: string, name: string) =>
    registration(name),
  );
  api.getResultSelection.mockReset().mockResolvedValue({ selection: null });
});

describe("result reads", () => {
  it("register and read the revision of the result handle they are given", async () => {
    const handle = record.withRevision("solved");
    const order: string[] = [];
    api.putRegistration.mockImplementation(async (_project: string, name: string) => {
      order.push(`register ${name}`);
      return registration(name);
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
    expect(queryWeight(request("supply", ["carrier"]))).toBe(2);
    expect(queryWeight(request("supply", ["snapshot", "carrier"]))).toBe(3);
  });
});

describe("element queries", () => {
  const query = BUILT_IN_ELEMENT_SPECS["average-price-per-period"].query;
  const roles = { variable: [], shedding: "VOLL" };

  it("asked in one turn by readers with handles of the same revision share one request", async () => {
    vi.restoreAllMocks();
    const record = new RecordHandle("project", "store", "base", new Map());
    client.serverQuery.mockReset().mockImplementation(async () => []);
    const shared = vi
      .spyOn(RecordHandle.prototype, "serverQueries")
      .mockImplementation(async (sqls: string[]) => sqls.map(() => []));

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
      client.serverQuery,
      "only the shape of the snapshot and the solved periods were asked on their own",
    ).toHaveBeenCalledTimes(2);
  });

  it("return values in full precision", async () => {
    const rows = [
      { x: "2030", s: "wind", value: 3.0949271, o: 1 },
      { x: "2030", s: "gas", value: 1234.5678, o: 1 },
    ];
    vi.spyOn(RecordHandle.prototype, "serverQuery").mockImplementation(async (sql: string) =>
      sql.includes(" AS value") ? rows : [],
    );
    vi.spyOn(RecordHandle.prototype, "serverQueries").mockImplementation(async (sqls: string[]) =>
      sqls.map(() => rows),
    );

    const result = await recordResultSource.runQuery(record.withRevision("precise"), {
      query: { ...query, groupBy: ["period", "bus_carrier"] },
      filters: EMPTY_FILTERS,
      roles,
    });

    expect(
      Object.fromEntries(result.series.map((item) => [item.name, item.values])),
      "values reach the table and the CSV unrounded",
    ).toEqual({ gas: [1234.5678], wind: [3.0949271] });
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

describe("the step per snapshot", () => {
  it.each([
    ["energy_balance", "sum", ["carrier"], false, "adding energies up needs no step between"],
    ["energy_balance", "sum", ["snapshot", "carrier"], true, "a value per snapshot is asked for"],
    ["energy_balance", "max", ["carrier"], true, "the largest snapshot needs each one's total"],
    ["energy_balance", "avg", ["carrier"], true, "the average is over snapshots, not rows"],
    ["power_balance", "sum", ["carrier"], true, "power averages over the hours"],
  ] as const)("of %s by %s over %j: %s", (table, aggregate, groupBy, expected, reason) => {
    const sql = elementSql(
      BUILT_IN_QUERIES.find((query) => query.name === table)!,
      {
        query: { table, aggregate, groupBy: [...groupBy], where: [], orderBy: null, limit: null },
        filters: EMPTY_FILTERS,
      },
    );

    expect(sql.includes("sum(value) AS v"), reason).toBe(expected);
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

  it("reads the last period the result solved in the query, whichever year that is", () => {
    const sql = conditions({ query, filters: EMPTY_FILTERS }).join(" ");
    expect(sql).toContain(
      `CAST("period" AS VARCHAR) IN ((SELECT max(period) FROM (${SOLVED_PERIODS})))`,
    );
    expect(sql, "no year is written into the built-in element").not.toContain("2050");
  });
});

describe("built-in queries per result", () => {
  it("read p_shed from a run that declares it and no rows from one that doesn't", async () => {
    const declared: Record<string, string[]> = { shed: ["p", "p_shed"], plain: ["p"] };
    api.putRegistration.mockImplementation(
      async (_project: string, name: string, request: { revision: string }) =>
        registration(name, declared[request.revision]),
    );
    vi.spyOn(RecordHandle.prototype, "serverQuery").mockImplementation(async (sql: string) =>
      sql.includes("struct_keys(snapshot)") ? [{ periods: true }] : [],
    );
    const sqlFor = (revision: string) =>
      reproducingSql(record.withRevision(revision), {
        query: {
          table: "unserved_energy",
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

describe("the periods a result solved", () => {
  it("are those of the period its step selected, asked once and only by SQL that reads them", async () => {
    const handle = record.withRevision("dispatched");
    api.getResultSelection.mockResolvedValue({ selection: { period: 2050 } });
    vi.spyOn(RecordHandle.prototype, "serverQuery").mockImplementation(async (sql: string) =>
      sql.includes("struct_keys(snapshot)")
        ? [{ periods: true }]
        : [{ period: "2030" }, { period: "2040" }, { period: "2050" }],
    );

    await runResultSql(handle, "SELECT * FROM attributes.p");
    expect(api.getResultSelection, "SQL that reads no solved period asks nothing").not.toBeCalled();

    await recordResultSource.loadSolvedPeriods(handle);
    expect(
      await recordResultSource.loadSolvedPeriods(handle),
      "the p inherited in 2030 and 2040 is left out",
    ).toEqual(["2050"]);

    expect(api.getResultSelection, "the selection is read once per result").toHaveBeenCalledTimes(
      1,
    );
    expect(api.getResultSelection).toHaveBeenCalledWith("project", "store", "dispatched");
  });

  it("are read once from the dispatch, and written into the elements as a list", async () => {
    const handle = record.withRevision("listed");
    const sqls: string[] = [];
    vi.spyOn(RecordHandle.prototype, "serverQuery").mockImplementation(async (sql: string) => {
      sqls.push(sql);
      if (sql.includes("struct_keys(snapshot)")) return [{ periods: true }];
      return sql.startsWith("SELECT DISTINCT") ? [{ period: "2030" }, { period: "2040" }] : [];
    });
    const { query } = BUILT_IN_ELEMENT_SPECS["merit-order-last-period"];

    const shown = await Promise.all([
      reproducingSql(handle, { query, filters: EMPTY_FILTERS }),
      reproducingSql(handle, { query, filters: { ...EMPTY_FILTERS, timeRange: [1, 31] } }),
    ]);

    expect(
      sqls.filter((sql) => sql.startsWith("SELECT DISTINCT")),
      "the dispatch is scanned for its periods once",
    ).toHaveLength(1);
    for (const sql of shown) expect(sql).toContain("unnest(['2030', '2040']::VARCHAR[])");
  });

  it.each([
    ["no reference holds the revision", new ApiError(404, "No reference matches"), 1],
    ["no step matches the revision", new ApiError(409, "No run step matches"), 1],
    ["the backend fails", new ApiError(502, "Bad gateway"), 2],
    ["the network fails", new TypeError("Failed to fetch"), 2],
  ])("are all those with dispatch when %s", async (name, error, requests) => {
    const handle = record.withRevision(name);
    api.getResultSelection.mockRejectedValue(error);
    vi.spyOn(RecordHandle.prototype, "serverQuery").mockImplementation(async (sql: string) =>
      sql.includes("struct_keys(snapshot)")
        ? [{ periods: true }]
        : [{ period: "2030" }, { period: "2050" }],
    );

    await recordResultSource.loadSolvedPeriods(handle);
    expect(
      await recordResultSource.loadSolvedPeriods(handle),
      "no period with dispatch is left out",
    ).toEqual(["2030", "2050"]);
    expect(
      api.getResultSelection,
      "only a failure that may pass is asked again",
    ).toHaveBeenCalledTimes(requests);
  });
});
