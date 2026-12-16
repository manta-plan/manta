// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { beforeEach, describe, expect, it, vi } from "vitest";
import { NEGLIGIBLE } from "../../project/lib/negligible";
import type { ViewRegistration } from "../../project/lib/record-server/api";
import { DEFAULT_CARRIER_ROLES } from "../../analyse/lib/carrier-roles";
import { RecordHandle } from "../../project/lib/record-server/handle";
import { statisticsFor } from "../chart/statistics";
import { ALL_ENTITIES } from "../level";
import type { QueryContext, LevelQueryScope } from "../level-sql";
import {
  attributeDim,
  loadAttributeAggregate,
  loadAttributeEach,
  loadAttributeOptions,
  loadAvailable,
  loadAxis,
  loadCapacity,
  loadOptimisedMix,
  loadPicked,
  loadPower,
  levelBusesSql,
  loadSupply,
} from "../chart/chart-sql";

const scope: LevelQueryScope = { level: ALL_ENTITIES, period: "2030", timeWindow: null };

const queries: string[] = [];

function recordHandle(revision: string): RecordHandle {
  const handle = new RecordHandle("project", "store", revision, new Map());
  vi.spyOn(handle, "serverQuery").mockImplementation(async (sql: string) => {
    queries.push(sql);
    return [];
  });
  return handle;
}

const handle = recordHandle("rec");
const query: QueryContext = { handle, scope, roles: DEFAULT_CARRIER_ROLES };
const voll: QueryContext = { ...query, roles: { ...DEFAULT_CARRIER_ROLES, shedding: "VOLL" } };

function declares(attributes: string[]) {
  const schema = { attributes: Object.fromEntries(attributes.map((name) => [name, {}])) };
  vi.spyOn(handle, "register").mockResolvedValue({
    name: "rec",
    prefix: handle.prefix,
    kind: "view",
    views: {},
    manifest: { schema },
  } as unknown as ViewRegistration);
}

beforeEach(() => {
  queries.length = 0;
  declares([]);
});

describe("chart SQL", () => {
  it.each([
    ["Starting available generation by carrier", "carrier, sign * capacity AS cap"],
    [
      "Actual available generation by carrier",
      "carrier, sign * coalesce(capacity_opt, capacity) AS cap",
    ],
  ])("loads %s from its selected capacity in Inspect", async (label, capacity) => {
    const statistic = statisticsFor(ALL_ENTITIES, true).find((item) => item.label === label)!;
    await statistic.load({
      ...query,
      carrier: () => ({ name: "solar", color: "blue" }),
      priceUnit: "EUR/MWh",
    });
    expect(queries.some((sql) => sql.includes(capacity))).toBe(true);
  });

  it("picks where an attribute sits from the manifest's dims", () => {
    expect(attributeDim(["entity", "connection"])).toBe("connection");
    expect(attributeDim(["bus"])).toBe("bus");
    expect(attributeDim(["bus", "entity"])).toBe("entity");
    expect(attributeDim(undefined)).toBe("entity");
  });

  it("reads the axis from the period's snapshots in the handle's revision", async () => {
    await loadAxis(query);
    expect(queries[0]).toContain(`${handle.prefix}.dimensions.snapshot`);
    expect(queries[0]).toContain(`${handle.prefix}.attributes.snapshot_weighting_generators`);
    expect(queries[0]).toContain("snapshot.period::VARCHAR = '2030'");
  });

  it("qualifies every relation with the prefix of its handle", async () => {
    await loadAvailable(query, { optimised: false, vreOnly: true, byCarrier: true });
    expect(queries[0]).toContain(`${handle.prefix}.attribute_summary`);
    expect(queries[0]).toContain(`${handle.prefix}.attributes."p_max_pu"`);
  });

  it("starts every read from the level's CTEs and joins the span", async () => {
    await loadAttributeAggregate(
      query,
      { ctype: "Generator", attribute: "p_max_pu", dim: "entity", optimised: false },
      "weighted",
    );
    const sql = queries[0];
    expect(sql).toMatch(/WITH entities AS/);
    expect(sql).toContain("span AS");
    expect(sql).toContain("FROM span t CROSS JOIN keys k");
    expect(sql).toContain("capacity AS weight");
  });

  it("weights by optimised capacity in a run result", async () => {
    await loadAttributeAggregate(
      query,
      { ctype: "Generator", attribute: "p_max_pu", dim: "entity", optimised: true },
      "mean",
    );
    expect(queries[0]).toContain("coalesce(capacity_opt, capacity) AS weight");
    expect(queries[0]).toContain("avg(v.value)");
  });

  it("orders the options by columns, and keeps ORDER BY on selected columns with GROUP BY ALL", async () => {
    await loadAttributeOptions(query, true);
    const sql = queries.find((q) => q.includes("GROUP BY ALL"))!;
    expect(sql).toContain("ORDER BY 1, 2");
    expect(queries.some((q) => q.includes(`${handle.prefix}."pypsa-eur".bus_location`))).toBe(true);
  });

  it("returns nothing for Each when no series is found, without a second read", async () => {
    expect(
      await loadAttributeEach(
        query,
        { ctype: "Load", attribute: "p_set", dim: "entity", optimised: false },
        12,
      ),
    ).toEqual([]);
    expect(queries).toHaveLength(1);
    expect(queries[0]).toContain("LIMIT 12");
  });

  it("makes a connection attribute's join pick the entity's own end", async () => {
    await loadPicked(query, [{ attribute: "p", dim: "connection", subject: "G 1", bus: null }]);
    expect(queries[0]).toContain("c.connection.port = 0");
    expect(queries[0]).toContain("'G 1'");
  });

  it("lets selected locations replace a location level's own location for its buses", () => {
    const sql = levelBusesSql(
      {
        ...query,
        scope: { ...scope, level: { kind: "location", location: "A" }, locations: ["A", "B"] },
      },
      false,
    );
    expect(sql, "buses at A and B, from the selection").toContain("b.location IN ('A', 'B')");
    expect(sql, "the level's location is not ANDed on top").not.toContain("b.location = 'A'");
    expect(
      levelBusesSql(
        { ...query, scope: { ...scope, level: { kind: "location", location: "A" } } },
        false,
      ),
      "without a selection the level's location applies",
    ).toContain("b.location = 'A'");
  });

  it("takes no bus for a selected line, not its end buses", () => {
    const at = { ...scope, level: { kind: "location" as const, location: "A" } };
    const lineOnly = levelBusesSql({ ...query, scope: { ...at, lines: ["AC 0"] } }, false);
    expect(lineOnly, "the line's end buses stay out").not.toContain("manta.branches");
    expect(lineOnly, "no bus at all").toContain("AND false");
    expect(lineOnly, "a selected line replaces the level's location").not.toContain(
      "b.location = 'A'",
    );
    expect(
      levelBusesSql({ ...query, scope: { ...at, locations: ["B"], lines: ["AC 0"] } }, false),
      "the selected locations' buses only",
    ).toContain("AND b.location IN ('B')");
  });

  it("quotes names into the optimised mix query", async () => {
    await loadOptimisedMix(
      { ...query, scope: { ...scope, level: { kind: "bus", bus: "it's", location: null } } },
      "capacity",
      "bus",
    );
    expect(queries[0]).toContain("'it''s'");
  });

  it("drops groups whose summed capacity or output is solver noise, not only zero", async () => {
    declares(["p_shed"]);
    await loadCapacity(query, { ctypes: ["Generator"], by: "carrier", optimised: true });
    await loadOptimisedMix(query, "capacity", "ctype");
    await loadOptimisedMix(query, "output", "bus");
    expect(queries.at(-1), "the output mix stacks the shed load").toContain("p_shed");
    for (const sql of queries) {
      expect(sql, "each group's sum is held to the NEGLIGIBLE threshold").toContain(
        `> ${NEGLIGIBLE}`,
      );
      expect(sql, "no group filter keeps any sum above exactly zero").not.toMatch(
        /HAVING sum\(.*\) > 0(?![.\d])/,
      );
    }
  });

  it("sums one-port power times its sign while keeping line and transformer flow magnitudes", async () => {
    await loadPower(query, ["StorageUnit", "Line", "Generator"], { byCarrier: true });
    const sql = queries.at(-1)!;
    expect(sql, "lines and transformers count by magnitude").toContain(
      "CASE WHEN m.ctype IN ('Line', 'Transformer') THEN abs(p.value)",
    );
    expect(sql, "a shedding generator's kW is scaled by its sign").toContain(
      "WHEN m.ctype IN ('Generator', 'StorageUnit', 'Store', 'Load') THEN m.sign * p.value",
    );
    expect(sql).toContain("sum(p) AS v");
  });

  it("counts optimised output at a one-port's sign and a link's outputs at -p", async () => {
    await loadOptimisedMix(query, "output", "ctype");
    expect(queries.at(-1), "the sign is applied before the sum and its threshold").toContain(
      "greatest(CASE WHEN m.ctype = 'Link' THEN -p.value ELSE m.sign * p.value END, 0) AS p",
    );
  });

  it.each([
    ["the supply", () => loadSupply(query)],
    ["the dispatch by bus", () => loadOptimisedMix(query, "output", "bus")],
  ])("reads p_shed into %s only where the result declares it", async (_name, load) => {
    const shedView = `${handle.prefix}.attributes."p_shed"`;
    await load();
    expect(queries.join("\n"), "an undeclared view is never read").not.toContain(shedView);
    declares(["p_shed"]);
    await load();
    expect(queries.at(-1)).toContain(shedView);
    expect(queries.at(-1)).toContain("bus_location");
  });

  it.each([
    [
      "available generation",
      () => loadAvailable(voll, { optimised: true, vreOnly: false, byCarrier: true }),
    ],
    ["capacity", () => loadCapacity(voll, { ctypes: null, by: "carrier", optimised: true })],
    ["the capacity mix", () => loadOptimisedMix(voll, "capacity", "ctype")],
  ])(
    "leaves the shedding generators, and no load of their carrier, out of %s",
    async (_name, load) => {
      await load();
      expect(queries.at(-1), "only a generator of the carrier is shed load").toMatch(
        /\((\w+)\.ctype <> 'Generator' OR \1\.carrier IS DISTINCT FROM 'VOLL'\)/,
      );
    },
  );

  it("stacks the shed load per bus, weighted by snapshot hours", async () => {
    declares(["p_shed"]);
    await loadOptimisedMix(query, "output", "bus-ctype");
    const sql = queries.at(-1)!;
    expect(sql).toContain("SELECT s.bus, 'Load shedding', 'Load shedding', s.snapshot, s.value");
    expect(sql).toContain("sum(m.p * coalesce(w.value, 1))");
  });

  it.each([
    ["the supply", () => loadSupply(voll)],
    ["the load shed alone", () => loadSupply(voll, true)],
    ["the dispatch by component", () => loadOptimisedMix(voll, "output", "ctype")],
  ])("counts the shedding generators as load shed in %s", async (_name, load) => {
    await load();
    expect(queries.at(-1)).toContain(
      "CASE WHEN (m.ctype <> 'Generator' OR m.carrier IS DISTINCT FROM 'VOLL') THEN m.carrier ELSE 'Load shedding' END AS carrier",
    );
  });
});
