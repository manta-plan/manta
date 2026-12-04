// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import type { PlaybookDetail, PlaybookIssue } from "../../../utils/playbookTypes";
import fixture from "../__fixtures__/cluster-expand-dispatch.json";
import { getInitialInputs, splitInputIssues } from "../inputs";

const playbook = fixture as unknown as PlaybookDetail;

function issue(overrides: Partial<PlaybookIssue>): PlaybookIssue {
  return {
    kind: "inputs",
    message: "is not a number",
    step_path: [],
    input_path: null,
    setting_path: null,
    ...overrides,
  };
}

describe("getInitialInputs", () => {
  it("starts every input at its default", () => {
    expect(getInitialInputs(playbook)).toEqual({
      expansion_mode: "overnight",
      solver_name: "highs",
    });
  });

  it("leaves out an input without a default", () => {
    const detail: PlaybookDetail = {
      ...playbook,
      inputs: {
        region: { type: "string", description: null, required: true, default: null },
        relaxed: { type: "boolean", description: null, required: false, default: false },
      },
    };

    expect(getInitialInputs(detail)).toEqual({ relaxed: false });
  });
});

describe("splitInputIssues", () => {
  it("files an inputs issue under the input its path names", () => {
    const found = issue({
      input_path: ["expansion_mode"],
      message: "'x' is not one of the options",
    });

    expect(splitInputIssues([found], playbook.inputs)).toEqual({
      byInput: { expansion_mode: "'x' is not one of the options" },
      other: [],
    });
  });

  it("keeps the issues that no field shows", () => {
    const undeclared = issue({ input_path: ["region"], message: "is not an input" });
    const ofStep = issue({ kind: "dims", step_path: ["expansion_myopic"] });
    const ofInheritedInput = issue({
      kind: "structure",
      step_path: ["plan"],
      input_path: ["solver_name"],
    });

    expect(
      splitInputIssues([undeclared, ofStep, ofInheritedInput], playbook.inputs),
      "a field shows only an inputs issue of an input the playbook declares",
    ).toEqual({ byInput: {}, other: [undeclared, ofStep, ofInheritedInput] });
  });
});
