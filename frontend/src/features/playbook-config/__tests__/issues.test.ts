// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import type { BlockConfigSchema, InputSpec, PlaybookIssue } from "../../../utils/playbookTypes";
import { issue, playbook } from "../__fixtures__/playbook";
import { splitDraftIssues, splitStepIssues } from "../issues";

const base = { description: null, required: false, default: null };
const text: InputSpec = { ...base, type: "string" };
const inputs: Record<string, InputSpec> = {
  period: { ...base, type: "coordinate", dim: "period" },
  mode: text,
  periods: { ...base, type: "list", items: { type: "coordinate", dim: "period" } },
  aggregate: { ...base, type: "dict", properties: { bus: text }, default: { bus: null } },
};

describe("splitDraftIssues", () => {
  const split = (issues: PlaybookIssue[]) => splitDraftIssues(issues, inputs, ["cluster", "plan"]);

  it("files an issue under the input or the step it is about", () => {
    const ofInput = issue({ kind: "inputs", input_path: ["period"], message: "is required" });
    const ofSetting = issue({ step_path: "cluster", setting_path: ["segments"] });
    const ofStep = issue({ kind: "dims", step_path: "cluster" });

    expect(split([ofInput, ofSetting, ofStep])).toEqual({
      byInput: new Map([["period", "is required"]]),
      byStep: new Map([["cluster", [ofSetting, ofStep]]]),
      other: [],
    });
  });

  it.each<[string, Partial<PlaybookIssue>]>([
    ["an input without a field", { kind: "inputs", input_path: ["region"] }],
    ["an input of a nested playbook", { kind: "inputs", step_path: "a/b", input_path: ["mode"] }],
    ["a step of a nested playbook", { step_path: "plan/cluster", setting_path: ["segments"] }],
    ["the whole playbook", { kind: "structure" }],
  ])("keeps an issue with %s for the list", (_case, overrides) => {
    const found = issue(overrides);

    expect(split([found])).toEqual({ byInput: new Map(), byStep: new Map(), other: [found] });
  });

  it("files a label the data record does not have under its input", () => {
    const missing = issue({ kind: "dims", input_path: ["period"], message: "has no 2045" });

    expect(split([missing]).byInput).toEqual(new Map([["period", "has no 2045"]]));
  });

  it.each([
    ["an entry of a dict under that entry", ["aggregate", "bus"], "aggregate.bus", "is wrong"],
    ["an unknown entry of a dict under it", ["aggregate", "x"], "aggregate", "x: is wrong"],
    ["an item of a list under the list", ["periods", "1"], "periods", "Item 2: is wrong"],
  ])("files an issue with %s", (_case, input_path, field, message) => {
    const found = split([issue({ kind: "inputs", input_path, message: "is wrong" })]);

    expect(found.byInput).toEqual(new Map([[field, message]]));
  });

  it("files issues under names that every object has", () => {
    const ofInput = issue({ kind: "inputs", input_path: ["constructor"] });
    const ofStep = issue({ step_path: "constructor" });
    const found = splitDraftIssues([ofInput, ofStep], { constructor: text }, ["constructor"]);

    expect(found.byInput.get("constructor")).toBe(ofInput.message);
    expect(found.byStep.get("constructor")).toEqual([ofStep]);
  });

  it("keeps a second issue with the same input", () => {
    const ofInput = issue({ kind: "inputs", input_path: ["period"] });
    const second = { ...ofInput, message: "is too large" };

    expect(split([ofInput, second]).other).toEqual([second]);
  });
});

describe("splitStepIssues", () => {
  const schemaOf = (block: string) => playbook.blocks[block].config_schema;
  const dispatch = schemaOf("rolling_horizon_dispatch");

  it.each<[string, (string | number)[], string]>([
    ["a setting", ["optimize_config", "overlap_hours"], "optimize_config/overlap_hours"],
    [
      "a setting of a nullable group",
      ["preparation", "load_shedding", "marginal_cost"],
      "preparation/load_shedding/marginal_cost",
    ],
  ])("puts an issue with %s on its field", (_case, setting_path, path) => {
    expect(splitStepIssues([issue({ setting_path })], dispatch)).toEqual({
      fields: [{ path, message: "is not a number" }],
      other: [],
    });
  });

  it("puts an issue with an item of a list on the field of the list", () => {
    const schema: BlockConfigSchema = {
      properties: { periods: { type: "array", items: { type: "integer" } } },
    };

    expect(splitStepIssues([issue({ setting_path: ["periods", 1] })], schema).fields).toEqual([
      { path: "periods", message: "is not a number" },
    ]);
  });

  it.each<[string, (string | number)[] | null, BlockConfigSchema | null]>([
    ["a rule between settings", [], schemaOf("time_partition")],
    ["a group", ["optimize_config"], dispatch],
    ["a setting the block does not have", ["nope"], dispatch],
    ["a missing dimension", null, dispatch],
    ["a step without a schema", ["segments"], null],
  ])("keeps an issue with %s for the top of the panel", (_case, setting_path, schema) => {
    const found = issue({ setting_path });

    expect(splitStepIssues([found], schema)).toEqual({ fields: [], other: [found] });
  });
});
