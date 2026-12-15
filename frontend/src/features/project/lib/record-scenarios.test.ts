// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import { resultLabel, revisionLabel } from "./record-scenarios";
import type { RecordInfo, Revision } from "./record-server/types";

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
const INFO = {
  revisions: [revision("base", { label: "Base case" }), DISPATCH, ORPHAN],
} as RecordInfo;

describe("resultLabel", () => {
  it.each([
    ["Dispatch", "Base case", "Base case: Dispatch"],
    ["Dispatch", "", "Dispatch"],
    ["Base case: Dispatch (run 1a2b3c4d)", "Base case", "Base case: Dispatch (run 1a2b3c4d)"],
  ])("labels %j under the scenario %j", (label, scenarioLabel, expected) => {
    expect(resultLabel({ label, scenarioLabel })).toBe(expected);
  });
});

describe("revisionLabel", () => {
  it.each([
    ["a run result by its scenario and label", DISPATCH, `Base case: ${DISPATCH.label}`],
    ["a scenario by its own label", INFO.revisions[0], "Base case"],
    ["a run result whose scenario is gone by its own label", ORPHAN, "Dispatch"],
  ])("names %s", (_, item, expected) => {
    expect(revisionLabel(INFO, item)).toBe(expected);
  });
});
