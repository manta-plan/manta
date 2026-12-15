// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import type { Dashboard } from "../data/dashboards";
import {
  countOverrides,
  describeRef,
  latestRun,
  newerRun,
  resolveRef,
  resolveRun,
  resolveSelection,
  runName,
  runShortName,
  summaryLine,
  unresolvedRefs,
  withRef,
} from "./run-refs";
import type { Run } from "./run-source";

const run = (scenario: string, number: number, extra: Partial<Run> = {}): Run => ({
  id: `${scenario}/run-${number}`,
  scenario,
  scenarioLabel: scenario === "base" ? "Base" : "High wind",
  label: `${scenario} ${number}`,
  number,
  playbookName: "Long-term planning",
  shortId: "1a2b3c4d",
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
    expect(latestRun(runs, "base")?.number).toBe(2);
    expect(resolveRun(runs, "latest:base")?.number).toBe(2);
  });

  it("moves a latest reference when a run finishes", () => {
    const before = [...RUNS, run("base", 3, { running: true })];
    const after = [...RUNS, run("base", 3)];
    expect(resolveRun(before, "latest:base")?.number).toBe(2);
    expect(resolveRun(after, "latest:base")?.number).toBe(3);
  });

  it("resolves a locked reference to its run, even when newer ones exist", () => {
    expect(resolveRun(RUNS, "base/run-1")?.number).toBe(1);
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
    number: null,
    playbookName: null,
    shortId: null,
    label: "Base, seeded",
  });
  it.each([
    [
      "a Manta run by scenario, number and playbook",
      run("base", 14),
      "Base #14 (Long-term planning, run 1a2b3c4d)",
      "#14 (Long-term planning, run 1a2b3c4d)",
    ],
    [
      "a run with no playbook name by scenario and number",
      run("base", 14, { playbookName: null }),
      "Base #14 (run 1a2b3c4d)",
      "#14 (run 1a2b3c4d)",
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
    expect(describeRef(RUNS, "latest:base")).toBe(
      "Latest Base run, now Base #2 (Long-term planning, run 1a2b3c4d)",
    );
    expect(describeRef(RUNS, "base/run-1")).toBe("Base #1 (Long-term planning, run 1a2b3c4d)");
    expect(describeRef(RUNS, "latest:other")).toBe("Latest other run, none yet");
    expect(describeRef(RUNS, null)).toBe("nothing");
  });

  it("reads as one line, naming what tabs and elements set", () => {
    expect(summaryLine(RUNS, dashboard())).toBe(
      "Latest Base run, now Base #2 (Long-term planning, run 1a2b3c4d) · compared with nothing",
    );
    const set = withRef(dashboard(), { tabId: "t1" }, "result", "latest:wind");
    expect(summaryLine(RUNS, set)).toBe(
      "Latest Base run, now Base #2 (Long-term planning, run 1a2b3c4d) · compared with nothing · 1 tab sets its own",
    );
  });

  it("puts the finish date after the run when the source knows it", () => {
    const dated = [run("base", 14, { finishedAt: "2026-11-27T10:00:00Z" })];
    expect(describeRef(dated, "latest:base")).toBe(
      "Latest Base run, now Base #14 (Long-term planning, run 1a2b3c4d), finished 27 Nov 2026",
    );
  });
});
