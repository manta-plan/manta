// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import type { Dashboard } from "../../data/dashboards";
import {
  countOverrides,
  describeRef,
  isNamedByPage,
  latestRun,
  newerRun,
  resolveRef,
  resolveRun,
  resolveSelection,
  resultName,
  runName,
  runShortName,
  summaryLine,
  unresolvedRefs,
  withRef,
} from "../run-refs";
import type { Run } from "../run-source";
import { formatRunStartedAt } from "../../../runs/utils";

const SUBMITTED_AT = "2026-11-26T08:15:00Z";
const SUBMITTED = formatRunStartedAt(SUBMITTED_AT);

const run = (scenario: string, number: number, extra: Partial<Run> = {}): Run => ({
  id: `${scenario}/run-${number}`,
  scenario,
  scenarioLabel: scenario === "base" ? "Base" : "High wind",
  label: `${scenario} ${number}`,
  block: null,
  playbookName: "Long-term planning",
  shortId: "1a2b3c4d",
  submittedAt: SUBMITTED_AT,
  finishedAt: null,
  running: false,
  ...extra,
});

const RUNS = [run("base", 1), run("base", 2), run("wind", 1)];

const dashboard = (overrides: Partial<Dashboard> = {}): Dashboard => ({
  id: "d",
  name: "D",
  result: "latest:base",
  comparison: null,
  tabs: [
    { id: "t1", label: "One", items: [{ id: "w1", kind: "note", text: "" }] },
    { id: "t2", label: "Two", items: [] },
  ],
  ...overrides,
});

describe("resolveRef", () => {
  it("uses the element's own value before its tab's and the dashboard's", () => {
    const resolved = resolveRef("result", dashboard(), { result: "tab" }, { result: "element" });
    expect(resolved).toEqual({ ref: "element", level: "element" });
  });

  it("falls back to the tab, then the dashboard", () => {
    expect(resolveRef("result", dashboard(), { result: "tab" }, {})).toEqual({
      ref: "tab",
      level: "tab",
    });
    expect(resolveRef("result", dashboard(), {}, {})).toEqual({
      ref: "latest:base",
      level: "dashboard",
    });
  });

  it("treats a null comparison on a tab as set, so it hides the dashboard's comparison", () => {
    const resolved = resolveRef("comparison", dashboard({ comparison: "latest:wind" }), {
      comparison: null,
    });
    expect(resolved).toEqual({ ref: null, level: "tab" });
  });
});

describe("runs", () => {
  it("resolves latest to the newest finished run, skipping one still running", () => {
    const runs = [...RUNS, run("base", 3, { running: true })];
    expect(latestRun(runs, "base")?.id).toBe("base/run-2");
    expect(resolveRun(runs, "latest:base")?.id).toBe("base/run-2");
  });

  it("moves a latest reference when a run finishes", () => {
    const before = [...RUNS, run("base", 3, { running: true })];
    const after = [...RUNS, run("base", 3)];
    expect(resolveRun(before, "latest:base")?.id).toBe("base/run-2");
    expect(resolveRun(after, "latest:base")?.id).toBe("base/run-3");
  });

  it("resolves a locked reference to its run, even when newer ones exist", () => {
    expect(resolveRun(RUNS, "base/run-1")?.id).toBe("base/run-1");
    expect(resolveRun(RUNS, "gone")).toBeNull();
    expect(resolveRun(RUNS, null)).toBeNull();
  });

  it("finds a newer run only for a locked reference", () => {
    expect(newerRun(RUNS, "base/run-1")?.id).toBe("base/run-2");
    expect(newerRun(RUNS, "base/run-2")).toBeNull();
    expect(newerRun(RUNS, "latest:base")).toBeNull();
  });
});

describe("run names", () => {
  const unwritten = run("base", 1, {
    playbookName: null,
    shortId: null,
    label: "Base, seeded",
  });
  it.each([
    [
      "a Manta run by scenario, submit time and playbook",
      run("base", 14),
      `Base, ${SUBMITTED} (Long-term planning, 1a2b3c4d)`,
      `${SUBMITTED} (Long-term planning, 1a2b3c4d)`,
    ],
    [
      "one block's result of a run with the block as well",
      run("base", 14, { block: "Rolling horizon dispatch" }),
      `Base, ${SUBMITTED} (Long-term planning, Rolling horizon dispatch, 1a2b3c4d)`,
      `${SUBMITTED} (Long-term planning, Rolling horizon dispatch, 1a2b3c4d)`,
    ],
    [
      "a run with no playbook name by scenario and submit time",
      run("base", 14, { playbookName: null }),
      `Base, ${SUBMITTED} (1a2b3c4d)`,
      `${SUBMITTED} (1a2b3c4d)`,
    ],
    [
      "a result no Manta run wrote by its scenario and label, within its scenario by its label",
      unwritten,
      "Base: Base, seeded",
      "Base, seeded",
    ],
  ])("names %s", (_, item, name, short) => {
    expect(runName(item)).toBe(name);
    expect(runShortName(item)).toBe(short);
  });
});

describe("resultName", () => {
  it.each([
    [
      "its run's name when the runs list it",
      { id: "base/run-1", label: "Run #1 (step: Dispatch)", scenarioLabel: "Base" },
      `Base, ${SUBMITTED} (Long-term planning, 1a2b3c4d)`,
    ],
    [
      "its label after its scenario's when the runs do not list it",
      { id: "base/other", label: "Myopic", scenarioLabel: "Base" },
      "Base: Myopic",
    ],
  ])("names a result by %s", (_, result, name) => {
    expect(resultName(RUNS, result)).toBe(name);
  });
});

describe("unresolvedRefs", () => {
  it("lists the references that name no finished run, and skips a null comparison", () => {
    expect(unresolvedRefs(RUNS, ["base/run-1", "gone", null, "latest:none"])).toEqual([
      "gone",
      "latest:none",
    ]);
  });
});

describe("resolveSelection", () => {
  const results = RUNS.map(({ id }) => ({ id }));

  it("picks the runs the references name, and drops a comparison with the result itself", () => {
    const picked = resolveSelection(RUNS, results, "latest:wind", "base/run-1");
    expect([picked.selected.id, picked.compared?.id]).toEqual(["wind/run-1", "base/run-1"]);
    expect(resolveSelection(RUNS, results, "base/run-1", "base/run-1").compared).toBeNull();
  });

  it("falls back to the first result for a reference with no run", () => {
    expect(resolveSelection(RUNS, results, "latest:none", null).selected.id).toBe("base/run-1");
  });
});

describe("isNamedByPage", () => {
  it.each([
    ["the run the page follows", "latest:base", "base/run-2", true],
    ["the run the page is locked to", "base/run-1", "base/run-1", true],
    ["another run of the page's scenario", "latest:base", "base/run-1", false],
    ["a run of another scenario", "latest:base", "wind/run-1", false],
    ["the first result, drawn for a reference with no run", "latest:none", "base/run-1", false],
  ])("for %s", (_case, pageRef, resultId, expected) => {
    expect(isNamedByPage(RUNS, pageRef, resultId)).toBe(expected);
  });
});

describe("withRef", () => {
  it("sets the dashboard's references, and keeps its result when asked to clear it", () => {
    expect(withRef(dashboard(), {}, "result", "base/run-1").result).toBe("base/run-1");
    expect(withRef(dashboard(), {}, "comparison", "latest:wind").comparison).toBe("latest:wind");
    const same = dashboard();
    expect(withRef(same, {}, "result", null)).toBe(same);
  });

  it("sets and clears a tab's own value", () => {
    const set = withRef(dashboard(), { tabId: "t1" }, "result", "latest:wind");
    expect(set.tabs[0].result).toBe("latest:wind");
    expect(set.tabs[1].result).toBeUndefined();
    const cleared = withRef(set, { tabId: "t1" }, "result", undefined);
    expect("result" in cleared.tabs[0]).toBe(false);
  });

  it("sets an element's own value without touching the tab", () => {
    const set = withRef(dashboard(), { tabId: "t1", itemId: "w1" }, "comparison", null);
    expect(set.tabs[0].items[0].comparison).toBeNull();
    expect(set.tabs[0].comparison).toBeUndefined();
  });
});

describe("summary", () => {
  it("counts the tabs and elements that set their own", () => {
    const set = withRef(
      withRef(dashboard(), { tabId: "t1" }, "result", "latest:wind"),
      { tabId: "t1", itemId: "w1" },
      "comparison",
      null,
    );
    expect(countOverrides(set)).toEqual({ tabs: 1, elements: 1 });
  });

  it("describes a followed and a locked reference", () => {
    const name = `Base, ${SUBMITTED} (Long-term planning, 1a2b3c4d)`;
    expect(describeRef(RUNS, "latest:base")).toBe(`Latest Base run, now ${name}`);
    expect(describeRef(RUNS, "base/run-1")).toBe(name);
    expect(describeRef(RUNS, "latest:other")).toBe("Latest other run, none yet");
    expect(describeRef(RUNS, null)).toBe("nothing");
  });

  it("reads as one line, naming what tabs and elements set", () => {
    const line = `Latest Base run, now Base, ${SUBMITTED} (Long-term planning, 1a2b3c4d) · compared with nothing`;
    expect(summaryLine(RUNS, dashboard())).toBe(line);
    const set = withRef(dashboard(), { tabId: "t1" }, "result", "latest:wind");
    expect(summaryLine(RUNS, set)).toBe(`${line} · 1 tab sets its own`);
  });

  it("puts the finish date after the run when the source knows it", () => {
    const dated = [run("base", 14, { finishedAt: "2026-11-27T10:00:00Z" })];
    expect(describeRef(dated, "latest:base")).toBe(
      `Latest Base run, now Base, ${SUBMITTED} (Long-term planning, 1a2b3c4d), finished 27 Nov 2026`,
    );
  });
});
