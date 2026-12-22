// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import {
  applySettings,
  describeOverride,
  formatValue,
  isSetByExpression,
  withoutFixed,
  writtenAt,
} from "../overrides";

const written = {
  name: "seg_${{ inputs.segments }}",
  segments: 12,
  carriers: ["wind", "${{ inputs.carrier }}"],
  optimize_config: {
    solver_name: "${{ inputs.solver_name }}",
    horizon: 168,
    solver_options: { threads: "${{ inputs.threads }}" },
  },
  preparation: { load_shedding: null },
};

describe("formatValue", () => {
  it("shows the solver highs by its own name, HiGHS", () => {
    expect(formatValue("highs")).toBe("HiGHS");
  });

  it.each<[string, unknown, string]>([
    ["another string", "gurobi", "gurobi"],
    ["a string named like an inherited property", "constructor", "constructor"],
    ["a number", 168, "168"],
    ["null", null, "null"],
  ])("shows %s as it is", (_case, value, expected) => {
    expect(formatValue(value)).toBe(expected);
  });
});

describe("writtenAt", () => {
  it.each<[string, string[], unknown]>([
    ["a written-out value", ["segments"], 12],
    ["a written-out null", ["preparation", "load_shedding"], null],
    ["a setting that `with` leaves out", ["n_hours"], undefined],
    ["a setting in a group that `with` leaves out", ["aggregation", "snapshot"], undefined],
    ["an expression inside a string", ["name"], "seg_${{ inputs.segments }}"],
    ["a list with one expression", ["carriers"], ["wind", "${{ inputs.carrier }}"]],
    ["a nested setting", ["optimize_config", "solver_name"], "${{ inputs.solver_name }}"],
    ["a written-out value beside an expression", ["optimize_config", "horizon"], 168],
    ["a group that holds expressions", ["optimize_config"], written.optimize_config],
    ["a setting below a value that is no mapping", ["name", "first"], "seg_${{ inputs.segments }}"],
  ])("reads %s", (_case, path, expected) => {
    expect(writtenAt(written, path)).toEqual(expected);
  });
});

const expressions = {
  name: ["segments"],
  "carriers.1": ["carrier"],
  "optimize_config.solver_name": ["solver_name"],
  "optimize_config.solver_options.threads": ["threads"],
  "optimize_config.label": ["solver_name", "carrier"],
  aggregation: ["zones"],
  constant: [],
};

describe("isSetByExpression", () => {
  it.each<[string, string[], boolean]>([
    ["a setting", ["name"], true],
    ["a nested setting", ["optimize_config", "solver_name"], true],
    ["a group that holds expressions", ["optimize_config"], true],
    ["a list with one expression", ["carriers"], true],
    ["a setting below an expression", ["aggregation", "bus"], true],
    ["an expression that reads no input", ["constant"], true],
    ["a written-out value beside an expression", ["optimize_config", "horizon"], false],
    ["a setting whose name starts like another", ["name_of_run"], false],
  ])("reads %s", (_case, path, expected) => {
    expect(isSetByExpression(expressions, path)).toBe(expected);
  });
});

describe("describeOverride", () => {
  const playbookSets = "The playbook sets this value, so a run cannot change it.";

  it.each<[string[], string]>([
    [["name"], "The input segments sets this value. Change the input to change it."],
    [
      ["optimize_config"],
      "The inputs carrier, solver_name, and threads set this value. Change the inputs to change it.",
    ],
    [["constant"], playbookSets],
    [["segments"], playbookSets],
  ])("names what sets %j", (path, expected) => {
    expect(describeOverride(expressions, path)).toBe(expected);
  });
});

describe("settings of a run over `with`", () => {
  const settings = {
    name: "hourly",
    segments: 24,
    n_hours: null,
    carriers: ["solar"],
    optimize_config: { solver_name: "gurobi", horizon: 24, solver_options: { threads: 2 } },
    preparation: { load_shedding: { marginal_cost: 5 } },
  };
  const allowed = { n_hours: null, optimize_config: { solver_options: {} }, preparation: {} };

  it("leaves out the values that `with` sets", () => {
    expect(withoutFixed(written, settings)).toEqual(allowed);
  });

  it.each([
    ["a group that `with` sets", { optimize_config: null }, {}],
    [
      "a written-out null",
      { preparation: { load_shedding: { marginal_cost: 5 } } },
      { preparation: {} },
    ],
  ])("refuses a value that replaces %s", (_case, settings, expected) => {
    expect(withoutFixed(written, settings)).toEqual(expected);
  });

  it("merges the allowed values into `with`, mapping by mapping", () => {
    expect(applySettings(written, settings)).toEqual({
      ...written,
      ...allowed,
      optimize_config: written.optimize_config,
      preparation: written.preparation,
    });
    expect(applySettings(written, {}), "a run without settings receives `with`").toEqual(written);
  });
});
