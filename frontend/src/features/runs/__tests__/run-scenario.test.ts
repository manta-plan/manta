// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import type { Revision } from "../../project/lib/record-server/types";
import { inspectResultName, runScenarioText } from "../run-scenario";

const scenarios = [
  { name: "base", label: "Base case" },
  { name: "high", label: "High cost" },
];

describe("inspectResultName", () => {
  const run = {
    id: "11223344-0000-4000-8000-000000000000",
    scenario: "base",
    storeUrl: "s3://manta/p1/model",
    status: "COMPLETED",
    resultRevision: "final",
  };
  const result = (name: string, id: string): Revision => ({
    name,
    id,
    label: "Run #1 (step: Dispatch)",
    parent: "base",
    kind: "result",
    open: false,
    results: [],
    description: "",
    aggregation: null,
  });
  const first = result("base/expansion-11223344", "first");
  const last = result("base/dispatch-11223344", "final");
  const info = { id: "model", revisions: [first, last] };

  it("uses the published revision, including for a copied example run", () => {
    expect(inspectResultName({ ...info, revisions: [last, first] }, run)).toBe(last.name);
    expect(inspectResultName(info, { ...run, id: "copied" })).toBe(last.name);
  });

  it("distinguishes runs that reuse a revision", () => {
    const shared = { ...info, revisions: [last, result("base/dispatch-55667788", "final")] };
    expect(inspectResultName(shared, run)).toBe(last.name);
    expect(inspectResultName(shared, { ...run, id: "unrelated" })).toBeUndefined();
  });

  it("finds a just-published result before the next refresh of the runs list", () => {
    expect(inspectResultName(info, { ...run, resultRevision: null })).toBe(last.name);
  });

  it("offers no action for unavailable results or another scenario or store", () => {
    expect(inspectResultName(info, { ...run, status: "RUNNING" })).toBeUndefined();
    expect(inspectResultName(info, { ...run, resultRevision: "absent" })).toBeUndefined();
    expect(inspectResultName(info, { ...run, scenario: "high" })).toBeUndefined();
    expect(inspectResultName({ ...info, id: "other" }, run)).toBeUndefined();
    expect(
      inspectResultName({ ...info, revisions: [{ ...last, kind: "scenario" }] }, run),
    ).toBeUndefined();
  });
});

describe("runScenarioText", () => {
  it("names the scenario of a run by its label", () => {
    expect(runScenarioText(scenarios, { scenario: "high" })).toBe("High cost");
  });

  it("falls back to the scenario's name when the record does not list it", () => {
    expect(runScenarioText(scenarios, { scenario: "gone" })).toBe("gone");
  });

  it("names nothing for a run whose store has no such scenario", () => {
    expect(runScenarioText(scenarios, { scenario: null })).toBeNull();
  });
});
