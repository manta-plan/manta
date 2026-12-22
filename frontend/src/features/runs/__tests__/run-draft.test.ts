// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import fixture from "../../playbook-config/__fixtures__/playbook-detail.json";
import type { PlaybookDetail, PlaybookIssue } from "../../../utils/playbookTypes";
import {
  describeDraftIssues,
  getActiveSteps,
  getRunLogStepNames,
  draftMatchesSearch,
  getRunsPanelEmptyMessage,
  getSkippedRunStepIds,
  toMessage,
  toSkippedStepIds,
} from "../run-draft";
import type { RunDraft, RunStep } from "../types";

const playbook = fixture as unknown as PlaybookDetail;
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
    expect(toSkippedStepIds(["expansion_myopic", "plan/expansion_perfect"])).toEqual([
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

describe("describeDraftIssues", () => {
  const issue: PlaybookIssue = {
    code: "settings.invalid",
    kind: "settings",
    message: "is not a number",
    step_path: null,
    input_path: null,
    setting_path: null,
  };

  it("is null without issues", () => {
    expect(
      describeDraftIssues({ byInput: new Map(), byStep: new Map(), other: [] }, "starting"),
    ).toBeNull();
  });

  it.each([
    [
      {
        byInput: new Map([["time_segments", "x"]]),
        byStep: new Map([["cluster", [issue]]]),
        other: [],
      },
      "Time Segments and Cluster",
    ],
    [{ byInput: new Map(), byStep: new Map(), other: [issue] }, "the playbook"],
  ])("names what to resolve: %#", (issues, subjects) => {
    expect(describeDraftIssues(issues, "starting")).toBe(
      `Resolve the issues of ${subjects} before starting the run.`,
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
