// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_CARRIER_ROLES,
  carrierRoles,
  completeCarrierRoles,
  parseCarrierList,
  resolveCarrierRoles,
  setCarrierRoles,
} from "./carrier-roles";
import { BUILT_IN_QUERIES, compileQuerySql } from "./result-queries";

describe("parseCarrierList", () => {
  it("trims names and drops empty and repeated ones", () => {
    expect(parseCarrierList(" onwind, solar ,, solar,ror ")).toEqual(["onwind", "solar", "ror"]);
  });
});

describe("completeCarrierRoles", () => {
  it("reads what is missing or malformed as the default", () => {
    expect(completeCarrierRoles(undefined)).toEqual(DEFAULT_CARRIER_ROLES);
    expect(completeCarrierRoles({ variable: [1] as unknown as string[], shedding: " " })).toEqual(
      DEFAULT_CARRIER_ROLES,
    );
  });

  it("keeps a stored setting, including an empty list of variable carriers", () => {
    expect(completeCarrierRoles({ variable: [], shedding: "VOLL" })).toEqual({
      variable: [],
      shedding: "VOLL",
    });
  });
});

describe("resolveCarrierRoles", () => {
  it("writes the shedding carrier as a quoted string and the variable carriers as a list", () => {
    const sql = "WHERE carrier = @shedding_carrier AND carrier IN @variable_carriers";
    expect(resolveCarrierRoles(sql, { variable: ["wind", "pv"], shedding: "unserved" })).toBe(
      "WHERE carrier = 'unserved' AND carrier IN ('wind', 'pv')",
    );
  });

  it("escapes a quote in a name", () => {
    expect(resolveCarrierRoles("@shedding_carrier", { variable: [], shedding: "o'clock" })).toBe(
      "'o''clock'",
    );
  });

  it("writes no variable carriers as a list nothing is in", () => {
    expect(
      resolveCarrierRoles("carrier IN @variable_carriers", { variable: [], shedding: "x" }),
    ).toBe("carrier IN (NULL)");
  });
});

describe("the carriers a project sets", () => {
  beforeEach(() => {
    const stored = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => stored.get(key) ?? null,
      setItem: (key: string, value: string) => void stored.set(key, value),
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  it("start as the PyPSA-Eur defaults, and follow what is saved, per project", () => {
    expect(carrierRoles("p1")).toEqual(DEFAULT_CARRIER_ROLES);
    setCarrierRoles("p1", { variable: ["wind"], shedding: "VOLL" });
    expect(carrierRoles("p1")).toEqual({ variable: ["wind"], shedding: "VOLL" });
    expect(carrierRoles("p2"), "another project keeps the defaults").toEqual(DEFAULT_CARRIER_ROLES);
  });

  it("hands out the same object until the setting changes", () => {
    expect(carrierRoles("p3")).toBe(carrierRoles("p3"));
  });
});

describe("built-in queries with carrier markers", () => {
  const marked = BUILT_IN_QUERIES.filter((query) =>
    /@(shedding_carrier|variable_carriers)/.test(query.sql),
  );

  it("are the ones that depend on the setting", () => {
    expect(marked.map((query) => query.name)).toEqual(
      expect.arrayContaining([
        "electricity_shares",
        "residual_load",
        "shedding_balance",
        "unserved_energy",
        "unserved_share",
        "variable_curtailment",
        "variable_curtailment_share",
      ]),
    );
  });

  it.each(marked.map((query) => [query.name]))(
    "%s compiles with the project's carriers",
    (name) => {
      const sql = compileQuerySql(`SELECT * FROM ${name}`, "rec", undefined, true, {
        variable: ["wind"],
        shedding: "VOLL",
      });
      expect(sql).not.toContain("@");
      expect(sql, `${name} reads the project's carriers`).toMatch(/'wind'|'VOLL'/);
      expect(sql, `${name} keeps no PyPSA-Eur name of its own`).not.toMatch(/'onwind'|= 'load'/);
    },
  );
});
