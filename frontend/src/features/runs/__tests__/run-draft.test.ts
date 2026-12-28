// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import fixture from "../../playbook-config/__fixtures__/playbook-detail.json";
import type { PlaybookDetail, RunSettings } from "../../../utils/playbookTypes";
import {
  describeStepErrors,
  getActiveSteps,
  getRunLogStepNames,
  draftMatchesSearch,
  getRunsPanelEmptyMessage,
  getSkippedRunStepIds,
  getStepErrors,
  getUnusedInputReasons,
  toMessage,
  toSkippedStepIds,
} from "../run-draft";
import type { RunDraft, RunStep } from "../types";

const playbook = fixture as unknown as PlaybookDetail;
const settings: RunSettings = {
  cluster: { name: "seg_730", segments: 730 },
  expansion_overnight: { aggregation: { snapshot: "seg_730" } },
  expansion_myopic: { aggregation: { snapshot: "seg_730" } },
  dispatch: {
    optimize_config: { horizon_hours: 168, overlap_hours: 24 },
    preparation: { load_shedding: {} },
  },
};

function runStep(name: string, status: string): RunStep {
  return {
    name,
    block: "b",
    status,
    cached: false,
    cached_from: null,
    start_time: null,
    end_time: null,
    message: null,
    output: null,
  };
}

describe("getActiveSteps", () => {
  it("lists every step while none is known to be skipped", () => {
    expect(getActiveSteps(playbook, []).map((step) => step.id)).toEqual([
      "cluster",
      "expansion_overnight",
      "expansion_myopic",
      "dispatch",
    ]);
  });

  it("leaves out the skipped steps, in step order", () => {
    expect(getActiveSteps(playbook, ["expansion_myopic"]).map((step) => step.id)).toEqual([
      "cluster",
      "expansion_overnight",
      "dispatch",
    ]);
  });
});

describe("skipped steps", () => {
  it("takes the top-level steps of a check's skipped paths", () => {
    expect(toSkippedStepIds([["expansion_myopic"], ["plan", "expansion_perfect"]])).toEqual([
      "expansion_myopic",
    ]);
  });

  it("takes the steps a started run skipped", () => {
    const steps = [runStep("cluster", "COMPLETED"), runStep("expansion_myopic", "SKIPPED")];

    expect(getSkippedRunStepIds(steps)).toEqual(["expansion_myopic"]);
    expect(getSkippedRunStepIds(null)).toEqual([]);
  });
});

describe("getRunLogStepNames", () => {
  it("lists the steps that run a block, without the skipped ones", () => {
    const steps = [
      runStep("cluster", "COMPLETED"),
      runStep("expansion_myopic", "SKIPPED"),
      { ...runStep("nested", "UNKNOWN"), block: null },
      runStep("dispatch", "NOT_STARTED"),
    ];

    expect(getRunLogStepNames(steps)).toEqual(["cluster", "dispatch"]);
    expect(getRunLogStepNames(null)).toEqual([]);
  });
});

describe("getStepErrors", () => {
  it("is empty for valid settings", () => {
    expect(getStepErrors(playbook, settings, []).size).toBe(0);
  });

  it("flags an invalid active step", () => {
    const edited = { ...settings, cluster: { name: "hourly", n_hours: 2.5 } };

    expect([...getStepErrors(playbook, edited, []).keys()]).toEqual(["cluster"]);
  });

  it("ignores a step that does not run", () => {
    const edited = { ...settings, expansion_myopic: { nope: 1 } };

    expect(getStepErrors(playbook, edited, ["expansion_myopic"]).size).toBe(0);
  });
});

describe("describeStepErrors", () => {
  it("is null without errors", () => {
    expect(describeStepErrors(new Map())).toBeNull();
  });

  it("names the steps to resolve", () => {
    const errors = new Map([
      ["cluster", [{ path: "n_hours", message: "x" }]],
      ["expansion_overnight", [{ path: "a", message: "y" }]],
    ]);

    expect(describeStepErrors(errors)).toBe(
      "Resolve the settings of Cluster, Expansion Overnight before starting the run.",
    );
  });
});

describe("toMessage", () => {
  it("capitalises an error message", () => {
    expect(toMessage(new Error("failed to fetch"), "fallback")).toBe("Failed to fetch");
  });

  it("falls back for an empty message or a non-error", () => {
    expect(toMessage(new Error(""), "fallback")).toBe("fallback");
    expect(toMessage("boom", "fallback")).toBe("fallback");
    expect(toMessage(null, "fallback")).toBe("fallback");
  });
});

describe("draftMatchesSearch", () => {
  const draft = {
    playbook: "capacity-expansion",
    dataRecord: { name: "ac-dc-meshed", revision_uuid: "rev-1" },
    scenarioLabel: "High demand",
  } as RunDraft;

  it.each([
    ["CAPAC", "its playbook"],
    ["meshed", "its data record"],
    [" high ", "its scenario"],
    ["", "no search"],
  ])("matches %j: %s", (search) => {
    expect(draftMatchesSearch(draft, search)).toBe(true);
  });

  it("does not match text the draft does not have, with or without a scenario", () => {
    expect(draftMatchesSearch(draft, "dispatch")).toBe(false);
    expect(draftMatchesSearch({ ...draft, scenarioLabel: null }, "high")).toBe(false);
  });
});

describe("getRunsPanelEmptyMessage", () => {
  it("is null when there are rows", () => {
    expect(getRunsPanelEmptyMessage({ hasRows: true, isFiltered: true })).toBeNull();
  });

  it("asks to create a run when there are none", () => {
    expect(getRunsPanelEmptyMessage({ hasRows: false, isFiltered: false })).toBe(
      "No runs yet — create one to get started.",
    );
  });

  it("says the filters match nothing", () => {
    expect(getRunsPanelEmptyMessage({ hasRows: false, isFiltered: true })).toBe(
      "No runs match the current filters.",
    );
  });
});

describe("getUnusedInputReasons", () => {
  const overnight = "${{ inputs.expansion_mode == 'overnight' }}";
  const myopic = "${{ inputs.expansion_mode == 'myopic' }}";
  const planning = {
    ...playbook,
    inputs: {
      ...playbook.inputs,
      period: {
        type: "coordinate",
        dim: "period",
        default: 2050,
        required: false,
        description: null,
      },
      time_segments: { type: "integer", default: 730, required: false, description: null },
    },
    doc: {
      ...playbook.doc,
      steps: [
        {
          id: "cluster",
          if: null,
          block: "time_partition",
          with: { segments: "${{ inputs.time_segments }}" },
        },
        {
          id: "expansion_overnight",
          if: overnight,
          block: "overnight",
          with: {},
          select: { period: "${{ inputs.period }}" },
        },
        { id: "expansion_myopic", if: myopic, block: "myopic", with: {} },
      ],
    },
  } as unknown as PlaybookDetail;

  it("names the skipped step that alone reads an input", () => {
    expect(getUnusedInputReasons(planning, ["expansion_overnight"])).toEqual({
      period:
        "Not used: Expansion Overnight, the only block that reads it, is skipped with these inputs.",
    });
  });

  it.each<[string, string[]]>([
    ["no step is skipped", []],
    ["only steps that read no input are skipped", ["expansion_myopic"]],
  ])("leaves every input usable when %s", (_, skipped) => {
    expect(getUnusedInputReasons(planning, skipped)).toEqual({});
  });

  it("keeps an input that a step's condition reads, even when that step is skipped", () => {
    expect(
      getUnusedInputReasons(planning, ["expansion_overnight", "expansion_myopic"]),
      "expansion_mode decides which steps run",
    ).not.toHaveProperty("expansion_mode");
  });

  it("keeps an input that a running step also reads", () => {
    expect(
      getUnusedInputReasons(playbook, ["expansion_myopic"]),
      "solver_name is still read by expansion_overnight and dispatch",
    ).toEqual({});
  });

  it("lists every skipped step that reads an input", () => {
    expect(
      getUnusedInputReasons(playbook, ["expansion_overnight", "expansion_myopic", "dispatch"]),
    ).toEqual({
      solver_name:
        "Not used: Expansion Overnight, Expansion Myopic, and Dispatch, the only blocks that read it, are skipped with these inputs.",
    });
  });

  it("counts every input as read by a nested playbook that inherits them", () => {
    const nested = {
      ...planning,
      doc: {
        ...planning.doc,
        steps: [
          ...planning.doc.steps,
          { id: "report", if: null, playbook: "report", with: {}, inputs: "inherit" },
        ],
      },
    } as unknown as PlaybookDetail;
    expect(getUnusedInputReasons(nested, ["expansion_overnight"])).toEqual({});
  });
});
