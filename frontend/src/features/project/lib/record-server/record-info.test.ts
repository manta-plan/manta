// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import type { StoreReference } from "./api";
import type { AttributeSpec, Manifest } from "./types";
import { baseOf, currencySymbol, forkPoint, rootOf, withCurrencyUnits } from "./record-info";
import { diffRegistrationName, viewRegistrationName } from "./registrations";

const reference = (name: string, kind: string, revision: string, base: string | null) =>
  ({ name, kind, revision, base, label: name, description: null }) satisfies StoreReference;

describe("forkPoint", () => {
  // root ← a ← b (the base case), and a ← c ← d (a scenario made at a)
  const lineage = { a: null, b: "a", c: "a", d: "c" };

  it("is the newest revision both share", () => {
    expect(forkPoint(lineage, "d", "b")).toBe("a");
  });

  it("is the base's own revision when the scenario was made from it", () => {
    expect(forkPoint(lineage, "d", "a")).toBe("a");
  });

  it("is null for revisions that share none", () => {
    expect(forkPoint({ ...lineage, z: null }, "z", "b")).toBeNull();
  });
});

describe("rootOf", () => {
  const lineage = { "1": null, "2": "1", "3": "2" };

  it("is the scenario without a base, even with a child scenario listed first", () => {
    const references = [
      reference("wind", "scenario", "2", "root"),
      reference("root", "scenario", "1", null),
    ];

    expect(rootOf(references, lineage).revision).toBe("1");
  });

  it("finds the base through the lineage in stores written before references had one", () => {
    const references = [
      reference("wind", "scenario", "3", null),
      reference("wind/myopic", "result", "3", null),
      reference("root", "scenario", "2", null),
    ];

    expect(rootOf(references, lineage).revision, "the child's nearest named ancestor is root").toBe(
      "2",
    );
  });

  it("throws unless exactly one scenario has no base", () => {
    const unrelated = { a: null, b: null };
    const two = [reference("x", "scenario", "a", null), reference("y", "scenario", "b", null)];

    expect(() => rootOf(two, unrelated)).toThrow(/exactly one.*has 2: x, y/);
    expect(() => rootOf([reference("r", "result", "a", null)], unrelated)).toThrow(/has 0/);
  });
});

describe("registration names", () => {
  const uuid = "1bad4cfd-1111-4222-8333-444455556666";

  it("name a view by its revision, in what the session accepts", () => {
    expect(viewRegistrationName(uuid)).toMatch(/^[a-z0-9][a-z0-9_-]{0,62}$/);
    expect(viewRegistrationName(uuid)).toBe("v1bad4cfd111142228333444455556666");
  });

  it("name a diff by both revisions, within the 63 characters", () => {
    const name = diffRegistrationName(uuid, "9f9f9f9f-aaaa-4bbb-8ccc-ddddeeeeffff");

    expect(name).toMatch(/^[a-z0-9][a-z0-9_-]{0,62}$/);
    expect(name).toBe("d1bad4cfd111142228333-9f9f9f9faaaa4bbb8ccc");
  });
});

describe("baseOf", () => {
  // 1 ← 2 (the base case), 1 ← 3 ← 4 (a scenario, solved at 5)
  const lineage = { "1": null, "2": "1", "3": "1", "4": "3", "5": "4" };
  const references = [
    reference("base", "scenario", "1", null),
    reference("wind", "scenario", "3", null),
    reference("wind/myopic", "result", "5", null),
  ];

  it("is the named base when the reference has one", () => {
    expect(baseOf(reference("x", "scenario", "3", "other"), references, lineage)).toBe("other");
  });

  it("is the nearest named ancestor when it has none", () => {
    expect(baseOf(references[1], references, lineage)).toBe("base");
    expect(baseOf(references[2], references, lineage)).toBe("wind");
  });

  it("is null for the root", () => {
    expect(baseOf(references[0], references, lineage)).toBeNull();
  });
});

describe("withCurrencyUnits", () => {
  const spec = (unit: string | null) => ({ unit }) as AttributeSpec;
  const manifest = (meta: Record<string, unknown>) =>
    ({
      id: "r",
      version: 1,
      dimensions: { snapshot: { dtype: "datetime", unit: null, description: "" } },
      attributes: {
        capital_cost: spec("currency/MW"),
        marginal_cost: spec("currency/MWh"),
        objective: spec("currency"),
        p_nom: spec("MW"),
        currency_note: spec("currency_code"),
        efficiency: spec(null),
      },
      properties: { entity: { build_cost: spec("currency/MW") } },
      meta,
    }) as Manifest;
  const units = (m: Manifest) =>
    Object.fromEntries(Object.entries(m.attributes).map(([name, s]) => [name, s.unit]));

  it("shows € for the word currency when the manifest names no currency", () => {
    expect(units(withCurrencyUnits(manifest({})))).toEqual({
      capital_cost: "€/MW",
      marginal_cost: "€/MWh",
      objective: "€",
      p_nom: "MW",
      currency_note: "currency_code",
      efficiency: null,
    });
  });

  it("rewrites property units too", () => {
    expect(withCurrencyUnits(manifest({})).properties.entity.build_cost.unit).toBe("€/MW");
  });

  it("uses the symbol of meta.currency when the manifest names one", () => {
    const rewritten = withCurrencyUnits(manifest({ currency: "USD" }));

    expect(rewritten.attributes.capital_cost.unit, "USD reads as $").toBe("$/MW");
  });
});

describe("currencySymbol", () => {
  it("is € without a currency, or with an empty or non-string one", () => {
    expect(currencySymbol(undefined)).toBe("€");
    expect(currencySymbol({})).toBe("€");
    expect(currencySymbol({ currency: " " })).toBe("€");
    expect(currencySymbol({ currency: 978 })).toBe("€");
  });

  it("is the narrow symbol of an ISO 4217 code", () => {
    expect(currencySymbol({ currency: "EUR" })).toBe("€");
    expect(currencySymbol({ currency: "GBP" })).toBe("£");
  });

  it("is the code itself when Intl rejects it", () => {
    expect(currencySymbol({ currency: "euro" }), "a malformed code is shown as given").toBe("euro");
  });
});
