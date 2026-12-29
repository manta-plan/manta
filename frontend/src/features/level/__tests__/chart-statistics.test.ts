// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import type { Level } from "../level";
import { carrierSeries, statisticsFor } from "../chart/statistics";
import {
  aggregationsFor,
  attributeOptions,
  busResultSeries,
  pickInfos,
  RESULT_ATTRIBUTES,
} from "../chart/attributes";
import type { Manifest } from "../../project/lib/record-server/types";

const labels = (level: Level, inspect: boolean) =>
  statisticsFor(level, inspect).map((s) => s.label);

describe("statistics per level", () => {
  it("has none on a single entity", () => {
    expect(statisticsFor({ kind: "entity", entity: "g" }, true)).toEqual([]);
  });

  it("shows only inputs in Build and defaults to run results in Inspect", () => {
    const level: Level = { kind: "all-entities" };
    const build = statisticsFor(level, false);
    const inspect = statisticsFor(level, true);
    expect(inspect[0].result).toBe(true);
    expect(inspect.filter((s) => !s.result).map((s) => s.label)).toEqual(build.map((s) => s.label));
    expect(inspect).toContainEqual(
      expect.objectContaining({ label: "Starting load vs renewables", result: false }),
    );
    expect(inspect).toContainEqual(
      expect.objectContaining({ label: "Actual load vs renewables", result: true }),
    );
  });

  it("drops capacity by carrier on a carrier level", () => {
    const level: Level = { kind: "carrier", ctype: "Generator", carrier: "solar" };
    expect(
      statisticsFor(level, false).some((s) => s.label === "Starting capacity by carrier"),
    ).toBe(false);
    expect(
      statisticsFor({ kind: "component", ctype: "Generator" }, false).some(
        (s) => s.label === "Starting capacity by carrier",
      ),
    ).toBe(true);
  });

  it("gives location levels their bus charts, with a price below All locations", () => {
    expect(labels({ kind: "all-locations" }, true)).not.toContain("Bus price");
    expect(labels({ kind: "location", location: "BE0" }, true)).toContain("Bus price");
    expect(labels({ kind: "bus", bus: "b", location: null }, true)).toContain("Bus price");
  });

  it.each<Level>([
    { kind: "all-entities" },
    { kind: "all-locations" },
    { kind: "location", location: "BE0" },
    { kind: "bus", bus: "b", location: null },
  ])("charts load shedding as a run result at $kind", (level) => {
    expect(statisticsFor(level, true).find((s) => s.label === "Load shedding")?.result).toBe(true);
  });

  it.each<{ level: Level; label: string }>([
    { level: { kind: "all-entities" }, label: "Electricity balance" },
    { level: { kind: "all-locations" }, label: "Electricity balance" },
    { level: { kind: "location", location: "BE0" }, label: "Electricity balance" },
    { level: { kind: "bus", bus: "b", location: null }, label: "Energy balance" },
  ])(
    "charts the $label at $level.kind as a run result, not the generators alone",
    ({ level, label }) => {
      const statistics = statisticsFor(level, true);
      expect(statistics.find((s) => s.label === label)?.result).toBe(true);
      const shown = statistics.map((s) => s.label);
      expect(shown, "the generator-only dispatch is replaced").not.toContain("Dispatch by carrier");
      expect(shown, "the generator-only dispatch is replaced").not.toContain("Dispatch");
    },
  );

  it("keeps a component level's own dispatch", () => {
    expect(labels({ kind: "component", ctype: "Generator" }, true)).toContain("Dispatch");
    expect(labels({ kind: "component", ctype: "Generator" }, true)).not.toContain(
      "Electricity balance",
    );
  });

  it("keeps labels unique within a level", () => {
    const levels: Level[] = [
      { kind: "all-entities" },
      { kind: "component", ctype: "Generator" },
      { kind: "component", ctype: "Line" },
      { kind: "all-locations" },
    ];
    for (const level of levels) {
      const bases = statisticsFor(level, true).map((s) => s.label);
      expect(new Set(bases).size).toBe(bases.length);
    }
  });
});

describe("carrier series", () => {
  const look = (carrier: string | null) => ({ name: carrier ?? "(none)", color: "#000" });

  it("drops a carrier of solver noise and keeps one with a real value, largest first", () => {
    const series = carrierSeries(
      new Map([
        ["H2", [1e-7, -1e-7, null]],
        ["wind", [0.5, 2, null]],
        ["solar", [0, 0.001, 0]],
      ]),
      look,
      1e-3,
    );
    expect(
      series.map((s) => s.name),
      "noise below NEGLIGIBLE goes, before the GW scale makes everything small",
    ).toEqual(["wind", "solar"]);
    expect(series[0].values, "kept series are scaled").toEqual([0.5e-3, 2e-3, null]);
  });

  it("stacks load shed on top, under its own name and colour", () => {
    const lists = new Map([
      ["Load shedding", [5]],
      ["wind", [1]],
    ]);
    const shed = carrierSeries(lists, look, 1).at(-1)!;
    expect(shed.name).toBe("Load shedding");
    expect(shed.color, "not the project's carrier look").not.toBe(look("Load shedding").color);
  });
});

describe("attribute options", () => {
  const manifest = {
    attributes: {
      p_max_pu: { unit: "per unit", dims: ["entity"] },
      p: { unit: "MW", dims: ["connection"] },
      marginal_price: { unit: "EUR/MWh", dims: ["bus"] },
    },
  } as unknown as Manifest;

  it("lists inputs first, then results greyed in Build, adding results the level's types would have", () => {
    const options = attributeOptions(
      [{ ctype: "Generator", attribute: "p_max_pu", n: 3 }],
      ["Generator"],
      false,
      manifest,
      false,
    );
    expect(options.map((o) => o.id)).toEqual(["Generator · p_max_pu", "Generator · p"]);
    expect(options[1]).toMatchObject({ result: true, available: false, n: 0, dim: "connection" });
    expect(attributeOptions([], ["Generator"], false, manifest, true)[0].available).toBe(false);
  });

  it("picks only stored bus results and reads both series for the selected bus", () => {
    const rows = [
      { ctype: "Bus", attribute: "marginal_price", n: 1 },
      { ctype: "Bus", attribute: "v_ang", n: 1 },
      { ctype: "Generator", attribute: "p_shed", n: 1 },
    ];
    const bus = "BE0 AC";
    const picks = () => busResultSeries(bus, rows, manifest);
    expect(picks().map((pick) => pick.attribute)).toEqual(["marginal_price"]);
    rows.push({ ctype: "Bus", attribute: "p_shed", n: 1 });
    const infos = pickInfos(picks(), manifest);
    expect(infos.map((info) => info.unit)).toEqual(["EUR/MWh", "MW"]);
    expect(infos.map((info) => info.query)).toEqual([
      { attribute: "marginal_price", dim: "bus", subject: bus, bus: null },
      { attribute: "p_shed", dim: "bus", subject: bus, bus: null },
    ]);
    expect(busResultSeries(bus, [], manifest)).toEqual([]);
    const result = {
      ...manifest,
      attributes: {
        ...manifest.attributes,
        p_shed: { ...manifest.attributes.marginal_price, unit: "kW" },
      },
    };
    expect(busResultSeries(bus, rows, result).at(-1)?.unit).toBe("kW");
  });

  it("adds a bus price at location levels", () => {
    const options = attributeOptions([], [], true, manifest, true);
    expect(options).toEqual([expect.objectContaining({ id: "Bus · marginal_price", dim: "bus" })]);
  });

  it("defaults to a stored result series when inspecting a run", () => {
    const rows = [
      { ctype: "Generator", attribute: "efficiency", n: 2 },
      { ctype: "Generator", attribute: "p", n: 2 },
    ];
    const firstAvailable = (inspect: boolean) =>
      attributeOptions(rows, ["Generator"], false, manifest, inspect).find(
        (item) => item.available,
      );

    expect(firstAvailable(true)?.attribute).toBe("p");
    expect(firstAvailable(false)?.attribute).toBe("efficiency");
  });

  it("does not sum per unit values or prices", () => {
    expect(aggregationsFor("MW")).toEqual(["sum", "mean", "all", "each"]);
    expect(aggregationsFor("per unit")).toEqual(["mean", "all", "each"]);
    expect(aggregationsFor("EUR/MWh")).toEqual(["mean", "all", "each"]);
  });

  it("gives each picked series a colour in pick order and flags results", () => {
    const infos = pickInfos(
      [
        { entity: "g1", ctype: "Generator", attribute: "p_max_pu", bus: null, unit: null },
        { entity: "g2", ctype: "Generator", attribute: "p", bus: "b", unit: null },
      ],
      manifest,
    );
    expect(infos[0]).toMatchObject({ label: "p_max_pu · g1", unit: "per unit", result: false });
    expect(infos[1]).toMatchObject({ result: true, unit: "MW" });
    expect(infos[1].query).toMatchObject({ dim: "connection", bus: "b" });
    expect(infos[0].color).not.toBe(infos[1].color);
    expect(RESULT_ATTRIBUTES.has("p")).toBe(true);
  });
});
