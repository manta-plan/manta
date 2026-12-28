// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import {
  activeScenarioLabel,
  resultLabel,
  runResultGroups,
  shownScenarioLabel,
} from "../record-scenarios";
import type { RecordInfo, Revision } from "../record-server/types";

const revision = (name: string, extra: Partial<Revision> = {}): Revision => ({
  name,
  id: `id-${name}`,
  parent: null,
  kind: "scenario",
  label: name,
  description: "",
  open: false,
  results: [],
  aggregation: null,
  ...extra,
});

const DISPATCH = revision("base/dispatch-1a2b3c4d", {
  parent: "base",
  kind: "result",
  label: "Run #4 (step: Rolling horizon dispatch)",
});
const ORPHAN = revision("gone/dispatch", { parent: "gone", kind: "result", label: "Dispatch" });
const EXPANSION = revision("base/expansion-1a2b3c4d", {
  parent: "base",
  kind: "result",
  label: "Run #4 (step: Myopic capacity expansion)",
});
const MYOPIC = revision("base/myopic", {
  parent: "base",
  kind: "result",
  label: "Base case, myopic",
});
const RENUMBERED = revision("base/dispatch-9f8e7d6c", {
  parent: "base",
  kind: "result",
  label: DISPATCH.label,
});
const SHIPPED = ["low-wind/overnight", "low-wind/dispatch2050"].map((name, index) =>
  revision(name, {
    parent: "low-wind",
    kind: "result",
    label: `Run #1 (step: ${["Overnight capacity expansion", "Rolling horizon dispatch"][index]})`,
  }),
);
const INFO = {
  revisions: [
    revision("base", { label: "Base case" }),
    DISPATCH,
    ORPHAN,
    EXPANSION,
    MYOPIC,
    RENUMBERED,
    revision("low-wind", { label: "Low wind" }),
    ...SHIPPED,
  ],
} as RecordInfo;

describe("activeScenarioLabel", () => {
  it("distinguishes no record, no selection and a missing source", () => {
    expect(shownScenarioLabel(null)).toBe("Record");
    expect(shownScenarioLabel({ info: INFO, scenario: null })).toBe("No scenario selected");
    expect(shownScenarioLabel({ info: INFO, scenario: ORPHAN.name })).toBe(
      "Source scenario unavailable",
    );
    expect(shownScenarioLabel({ info: INFO, scenario: DISPATCH.name })).toBe("Base case");
  });

  it("uses the scenario title for both its inputs and its results", () => {
    expect(activeScenarioLabel(INFO, "low-wind")).toBe("Low wind");
    expect(activeScenarioLabel(INFO, SHIPPED[0].name)).toBe("Low wind");
    expect(activeScenarioLabel(INFO, DISPATCH.name)).toBe("Base case");
  });

  it("does not credit the new parent when a nested source scenario is deleted", () => {
    const wind = revision("base/wind", { parent: "base", label: "Wind" });
    const result = { ...DISPATCH, name: "base/wind/dispatch-1a2b3c4d", parent: wind.name };
    const original = { ...INFO, revisions: [...INFO.revisions, wind, result] };
    expect(activeScenarioLabel(original, result.name)).toBe("Wind");
    const rebased = { ...INFO, revisions: [...INFO.revisions, { ...result, parent: "base" }] };
    expect(activeScenarioLabel(rebased, result.name)).toBeUndefined();
  });

  it("does not attribute an orphan result to another scenario", () => {
    expect(activeScenarioLabel(INFO, ORPHAN.name)).toBeUndefined();
    expect(activeScenarioLabel(INFO, null)).toBeUndefined();
  });
});

describe("resultLabel", () => {
  it.each([
    ["Dispatch", "Base case", "Base case: Dispatch"],
    ["Dispatch", "", "Dispatch"],
    ["Base case: Dispatch (run 1a2b3c4d)", "Base case", "Base case: Dispatch (run 1a2b3c4d)"],
  ])("labels %j under the scenario %j", (label, scenarioLabel, expected) => {
    expect(resultLabel({ label, scenarioLabel })).toBe(expected);
  });
});

describe("runResultGroups", () => {
  const groupsOf = (scenario: string) =>
    runResultGroups(INFO, scenario).map(({ run, runId, results }) => [
      run,
      runId,
      results.map(({ revision, label }) => [revision.name, label]),
    ]);

  it("lists each run's block results under the run, and other results on their own", () => {
    expect(groupsOf("base")).toEqual([
      [
        "Run #4",
        "1a2b3c4d",
        [
          [DISPATCH.name, "Rolling horizon dispatch"],
          [EXPANSION.name, "Myopic capacity expansion"],
        ],
      ],
      [null, null, [[MYOPIC.name, "Myopic"]]],
      ["Run #4", "9f8e7d6c", [[RENUMBERED.name, "Rolling horizon dispatch"]]],
    ]);
  });

  it("puts results whose names carry no run id under the run their labels name", () => {
    expect(groupsOf("low-wind")).toEqual([
      [
        "Run #1",
        null,
        [
          [SHIPPED[0].name, "Overnight capacity expansion"],
          [SHIPPED[1].name, "Rolling horizon dispatch"],
        ],
      ],
    ]);
  });
});
