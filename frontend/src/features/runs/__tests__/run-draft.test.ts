// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import fixture from "../../playbook-config/__fixtures__/playbook-detail.json";
import { getInitialSettings } from "../../playbook-config/steps";
import type { PlaybookDetail } from "../../../utils/playbookTypes";
import {
  describeStepErrors,
  getActiveSteps,
  getDebugFilesState,
  getRunLogStepNames,
  getRunsPanelEmptyMessage,
  getSkippedRunStepIds,
  getStepErrors,
  toMessage,
  toSkippedStepIds,
} from "../run-draft";
import type { RunDebugFilesListing, RunStep } from "../types";

const playbook = fixture as unknown as PlaybookDetail;
const settings = getInitialSettings(playbook);

function runStep(name: string, status: string): RunStep {
  return {
    name,
    block: "b",
    status,
    start_time: null,
    end_time: null,
    message: null,
    output: null,
    debug: false,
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

describe("getDebugFilesState", () => {
  const files = [{ name: "model.lp.gz", size: 2048 }];
  it.each([
    ["RUNNING", undefined, "Debug files are listed when the step has ended"],
    ["FAILED", undefined, "Listing the debug files"],
    [
      "FAILED",
      { files: null, error: "Store is down" },
      "Could not list the debug files: Store is down",
    ],
    ["COMPLETED", { files: [], error: null }, "This step kept no debug files"],
    ["FAILED", { files, error: null }, null],
    ["COMPLETED", { files, error: null }, null],
  ] satisfies [string, RunDebugFilesListing | undefined, string | null][])(
    "for a %s step gives the reason %s",
    (status, listing, reason) => {
      expect(getDebugFilesState(runStep("solve", status), listing)).toEqual(
        reason === null ? { files, reason } : { files: null, reason },
      );
    },
  );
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
