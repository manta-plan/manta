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

describe("isSetByExpression", () => {
  it.each<[string, boolean]>([
    ["${{ inputs.solver_name }}", true],
    ["seg_${{ inputs.segments }}", true],
    ["${{ steps.cluster.name }}", true],
    ["seg_730", false],
  ])("reads %s as set by an expression: %s", (text, expected) => {
    expect(isSetByExpression({ value: text }, ["value"])).toBe(expected);
  });

  it.each<[string[], boolean]>([
    [["optimize_config"], true],
    [["optimize_config", "horizon"], false],
    [["carriers"], true],
    [["preparation", "load_shedding"], false],
    [["n_hours"], false],
  ])("reads %j of `with` as set by an expression: %s", (path, expected) => {
    expect(isSetByExpression(written, path)).toBe(expected);
  });
});

describe("describeOverride", () => {
  const playbookSets = "The playbook sets this value, so a run cannot change it.";

  it.each<[unknown, string]>([
    [
      "${{ inputs.solver_name }}",
      "The input solver_name sets this value. Change the input to change it.",
    ],
    [
      "${{ inputs.a }}_${{ inputs.b }}",
      "The inputs a and b set this value. Change the inputs to change it.",
    ],
    [
      written.optimize_config,
      "The inputs solver_name and threads set this value. Change the inputs to change it.",
    ],
    ["${{ steps.cluster.name }}", playbookSets],
    ["seg_730", playbookSets],
    [null, playbookSets],
  ])("says what sets %o", (value, expected) => {
    expect(describeOverride(value)).toBe(expected);
  });

  it.each<[unknown, string]>([
    ["${{ inputs.solver_name }}", "Set by the input solver_name of this run."],
    [written.optimize_config, "Set by the inputs solver_name and threads of this run."],
    ["seg_730", playbookSets],
  ])("says what set %o in a started run", (value, expected) => {
    const note = describeOverride(value, true);
    expect(note, "once a run has started its inputs cannot change").not.toMatch(/Change the/);
    expect(note).toBe(expected);
  });

  it.each<[string, string[]]>([
    ["${{ inputs.b == 1 && inputs.a.low < inputs.b }}", ["a", "b"]],
    ["${{ inputs.mode == 'inputs.fake' }}", ["mode"]],
    ["${{ inputs.first }}_${{ inputs.second }}", ["first", "second"]],
    ["${{ inputs.a.inputs.b }}", ["a"]],
    ["${{ inputs.a + inputs.b }}", ["a", "b"]],
    ["${{ inputs.mode == '}}' && inputs.enabled }}", ["enabled", "mode"]],
    ["${{ inputs . segments }}", ["segments"]],
    ["${{ steps.cluster.name }}", []],
  ])("names the inputs that %s reads", (text, inputs) => {
    expect(describeOverride(text)).toBe(
      describeOverride(inputs.map((name) => `\${{ inputs.${name} }}`)),
    );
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
