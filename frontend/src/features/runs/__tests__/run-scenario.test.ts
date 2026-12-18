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
