// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import fixture from "../../playbook-config/__fixtures__/playbook-detail.json";
import { getInitialSettings } from "../../playbook-config/steps";
import type { PlaybookDetail } from "../../../utils/playbookTypes";
import {
  describeStepErrors,
  expectedCoverage,
  getActiveSteps,
  getRunLogStepNames,
  draftMatchesSearch,
  getRunsPanelEmptyMessage,
  getSkippedRunStepIds,
  getStepErrors,
  toMessage,
  toSkippedStepIds,
} from "../run-draft";
import type { RunDraft, RunStep } from "../types";

const playbook = fixture as unknown as PlaybookDetail;
const settings = getInitialSettings(playbook);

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

describe("expectedCoverage", () => {
  const periods = ["2030", "2040"];
  const coordinate = {
    type: "coordinate",
    dim: "period",
    default: 2040,
    description: null,
    required: false,
  } as const;

  function expansionPlaybook(dispatch: boolean): PlaybookDetail {
    const name = dispatch ? "capacity-expansion-plus-dispatch" : "capacity-expansion";
    const input = dispatch ? "dispatch_period" : "period";
    const select = { period: dispatch ? "${{ inputs.dispatch_period }}" : "${{ inputs.period }}" };
    const step = { if: null, with: {}, select: {} };
    const steps = [
      { ...step, id: "cluster", block: "time_partition" },
      { ...step, id: "overnight", block: "overnight_capacity_expansion", select },
      { ...step, id: "myopic", block: "myopic_capacity_expansion" },
      { ...step, id: "perfect", block: "perfect_capacity_expansion" },
    ];
    if (dispatch)
      steps.push({ ...step, id: "dispatch", block: "rolling_horizon_dispatch", select });
    const inputs = { [input]: coordinate };
    return { ...playbook, name, inputs, doc: { name, inputs, steps } };
  }

  const capacity = expansionPlaybook(false);
  const combined = expansionPlaybook(true);
  const overnight = { cluster: {}, overnight: {} };

  it("uses the declared default when the overnight period is cleared", () => {
    expect(expectedCoverage(capacity, {}, overnight, periods)).toBe(
      "Capacity results for 2040 only",
    );
  });

  it("uses the edited dispatch period for both overnight steps", () => {
    const plan = { ...overnight, dispatch: {} };
    expect(expectedCoverage(combined, { dispatch_period: "2030" }, plan, periods)).toBe(
      "Capacity and dispatch results for 2030 only",
    );
  });

  it.each(["myopic", "perfect"])(
    "distinguishes %s expansion from single-period dispatch",
    (mode) => {
      const plan = { cluster: {}, [mode]: {} };
      expect(expectedCoverage(capacity, { period: 2030 }, plan, periods)).toBe(
        "Capacity results for all periods",
      );
      expect(expectedCoverage(combined, {}, { ...plan, dispatch: {} }, periods)).toBe(
        "Capacity results for all periods · Dispatch results for 2040 only",
      );
    },
  );

  it("does not promise results for a period missing from this revision", () => {
    expect(expectedCoverage(capacity, { period: "2045" }, overnight, periods)).toBe(
      "Selected period is not in this model",
    );
  });

  it("makes no prediction without model periods, a current plan and a supported selection", () => {
    expect(expectedCoverage(capacity, {}, overnight, [""])).toBeNull();
    expect(expectedCoverage(capacity, {}, undefined, periods)).toBeNull();
    expect(expectedCoverage(capacity, {}, {}, periods)).toBeNull();
    expect(expectedCoverage(combined, {}, overnight, periods)).toBeNull();
    expect(expectedCoverage(playbook, {}, overnight, periods)).toBeNull();
    const changed = expansionPlaybook(false);
    changed.doc.steps[1] = {
      ...changed.doc.steps[1],
      block: "overnight_capacity_expansion",
      select: { period: 2030 },
    };
    expect(expectedCoverage(changed, {}, overnight, periods)).toBeNull();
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
  it("is empty for the default settings", () => {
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
