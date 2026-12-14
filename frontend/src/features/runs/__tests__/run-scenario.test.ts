// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import { runScenarioText } from "../run-scenario";

const scenarios = [
  { name: "base", label: "Base case" },
  { name: "high", label: "High cost" },
];

describe("runScenarioText", () => {
  it("names the scenario of a run and its number", () => {
    expect(runScenarioText(scenarios, { scenario: "high", number: 3 })).toBe("High cost #3");
  });

  it("names the scenario alone when the run has no number", () => {
    expect(runScenarioText(scenarios, { scenario: "base", number: null })).toBe("Base case");
  });

  it("falls back to the scenario's name when the record does not list it", () => {
    expect(runScenarioText(scenarios, { scenario: "gone", number: 1 })).toBe("gone #1");
  });

  it("names nothing for a run whose store has no such scenario", () => {
    expect(runScenarioText(scenarios, { scenario: null, number: null })).toBeNull();
  });
});
