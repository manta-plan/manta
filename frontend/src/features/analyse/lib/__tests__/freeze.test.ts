// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { afterEach, describe, expect, it, vi } from "vitest";
import { printDashboard, PRINTING_CLASS } from "../print-dashboard";
import { showToast } from "../../../../utils/toasts";
import type { Dashboard } from "../../data/dashboards";
import {
  defaultFreezeName,
  duplicateAsLive,
  freezeDashboard,
  freezeSummary,
  FROZEN_STORED_NOTE,
  frozenSummaryText,
  frozenRunLabel,
} from "../freeze";
import type { Run } from "../run-source";
import { formatRunStartedAt } from "../../../runs/utils";

vi.mock("../../../../utils/toasts", () => ({ showToast: vi.fn() }));

const submittedAt = (number: number) => `2026-11-${String(number).padStart(2, "0")}T09:00:00Z`;

const name = (label: string, number: number) =>
  `${label}, ${formatRunStartedAt(submittedAt(number))} (1a2b3c4d)`;

const run = (scenario: string, number: number, label: string): Run => ({
  id: `${scenario}/run-${number}`,
  scenario,
  scenarioLabel: label,
  label: `${label} #${number}`,
  block: null,
  playbookName: null,
  shortId: "1a2b3c4d",
  submittedAt: submittedAt(number),
  finishedAt: null,
  running: false,
});

const RUNS = [run("base", 11, "Base"), run("base", 12, "Base"), run("res", 3, "High RES")];
const NOW = new Date("2026-12-05T10:00:00Z");

const live = (): Dashboard => ({
  id: "d",
  name: "Energy system",
  result: "latest:base",
  comparison: "latest:res",
  tabs: [
    {
      id: "t1",
      label: "One",
      result: "base/run-11",
      comparison: "latest:none",
      items: [
        { id: "w1", kind: "note", text: "hello", result: "latest:res", comparison: null },
        { id: "w2", kind: "preset", elementId: "load" },
      ],
    },
    { id: "t2", label: "Two", items: [] },
  ],
});

const freeze = (dashboard = live()) =>
  freezeDashboard(dashboard, RUNS, { name: " Frozen ", note: " for the board ", now: NOW });

describe("freezing a dashboard", () => {
  it("replaces every latest reference with the run it names now", () => {
    const frozen = freeze();

    expect(frozen.result).toBe("base/run-12");
    expect(frozen.comparison).toBe("res/run-3");
    expect(frozen.tabs[0].items[0]).toMatchObject({ result: "res/run-3", comparison: null });
    expect(JSON.stringify(frozen)).not.toContain("latest:");
  });

  it("keeps a reference that is already locked", () => {
    expect(freeze().tabs[0].result).toBe("base/run-11");
  });

  it("drops a latest reference that names no run, so the level above applies", () => {
    const frozen = freeze();

    expect(frozen.tabs[0].comparison, "no comparison rather than a moving one").toBeNull();
  });

  it("returns an unresolvable tab result to the dashboard", () => {
    const dashboard = live();
    dashboard.tabs[1].result = "latest:gone";

    expect(freeze(dashboard).tabs[1]).not.toHaveProperty("result");
  });

  it("stores the parent, the date, the trimmed note and the run names", () => {
    expect(freeze().frozen).toEqual({
      parentId: "d",
      frozenAt: "2026-12-05T10:00:00.000Z",
      note: "for the board",
      runLabels: {
        "base/run-12": name("Base", 12),
        "res/run-3": name("High RES", 3),
        "base/run-11": name("Base", 11),
      },
    });
  });

  it("makes a new dashboard with new element ids and leaves the live one alone", () => {
    const dashboard = live();
    const before = JSON.stringify(dashboard);
    const frozen = freeze(dashboard);

    expect(frozen.id).not.toBe("d");
    expect(frozen.name).toBe("Frozen");
    expect(frozen.tabs.map((tab) => tab.id)).toEqual(["t1", "t2"]);
    expect(frozen.tabs[0].items[0].id).not.toBe("w1");
    expect(JSON.stringify(dashboard), "the live dashboard is untouched").toBe(before);
  });

  it("keeps the dashboard's name when the typed one is blank", () => {
    const frozen = freezeDashboard(live(), RUNS, { name: "  ", note: "", now: NOW });

    expect(frozen.name).toBe("Energy system");
  });
});

describe("the freeze summary", () => {
  it("counts tabs and elements and names each run once", () => {
    expect(freezeSummary(RUNS, live())).toEqual({
      tabs: 2,
      elements: 2,
      results: [name("Base", 12), name("Base", 11), name("High RES", 3)],
      comparisons: [name("High RES", 3), "latest:none"],
    });
  });
});

describe("the default name", () => {
  it("is the name and today's date", () => {
    expect(defaultFreezeName("Energy system", NOW)).toBe("Energy system · 5 Dec 2026");
  });
});

describe("duplicating a frozen dashboard as a live one", () => {
  it("drops the frozen mark and keeps the runs locked", () => {
    const frozen = freeze();
    const copy = duplicateAsLive(frozen, "Energy system (copy)");

    expect(copy).not.toHaveProperty("frozen");
    expect(copy.id).not.toBe(frozen.id);
    expect(copy.name).toBe("Energy system (copy)");
    expect(copy.result).toBe("base/run-12");
    expect(copy.comparison).toBe("res/run-3");
    expect(copy.tabs[0].items[0].id).not.toBe(frozen.tabs[0].items[0].id);
    expect(frozen.frozen, "the frozen dashboard is untouched").toBeDefined();
  });
});

describe("naming a frozen run", () => {
  it("uses the listed run, else the name kept at the freeze, else the id", () => {
    const { frozen } = freeze();
    if (!frozen) throw new Error("frozen");

    expect(frozenRunLabel(frozen, RUNS, "base/run-12")).toBe(name("Base", 12));
    expect(frozenRunLabel(frozen, [], "base/run-12"), "the run was deleted").toBe(name("Base", 12));
    expect(frozenRunLabel(frozen, [], "other")).toBe("other");
  });

  it("words the summary with the date and the runs", () => {
    const { frozen } = freeze();
    if (!frozen) throw new Error("frozen");

    expect(frozenSummaryText(frozen)).toBe(
      `Frozen on 5 Dec 2026 with the results of ${name("Base", 12)}, ${name("High RES", 3)} and ${name("Base", 11)}.`,
    );
    expect(FROZEN_STORED_NOTE).toContain("stored and stay as they are");
  });
});

describe("printing a frozen dashboard", () => {
  function prepare() {
    vi.useFakeTimers();
    const pending = vi.fn(() => ({ length: 1 }));
    const error = vi.fn((): object | null => null);
    const remove = vi.fn();
    const classList = { add: vi.fn(), remove: vi.fn() };
    vi.stubGlobal("document", {
      querySelectorAll: pending,
      querySelector: error,
      createElement: () => ({ remove }),
      documentElement: { classList },
      head: { append: vi.fn() },
    });
    const browser = new EventTarget();
    const print = vi.fn(() => browser.dispatchEvent(new Event("afterprint")));
    vi.stubGlobal("window", Object.assign(browser, { print }));
    const controller = new AbortController();
    const progress = vi.fn();
    const done = printDashboard(controller.signal, progress);
    return { pending, error, remove, classList, print, controller, progress, done };
  }

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it("waits beyond 25 seconds for all tabs and prints once their charts settle", async () => {
    const { pending, progress, done, print, remove, classList } = prepare();
    await vi.advanceTimersByTimeAsync(30_000);
    expect(progress).toHaveBeenLastCalledWith(1);
    expect(print).not.toHaveBeenCalled();
    pending.mockReturnValue({ length: 0 });
    await vi.advanceTimersByTimeAsync(200);
    expect(progress).toHaveBeenLastCalledWith(0);
    pending.mockReturnValue({ length: 2 });
    await vi.advanceTimersByTimeAsync(1_000);
    expect(print).not.toHaveBeenCalled();
    pending.mockReturnValue({ length: 0 });
    await vi.advanceTimersByTimeAsync(1_200);
    await done;
    expect(print).toHaveBeenCalledTimes(1);
    expect(classList.remove).toHaveBeenCalledWith(PRINTING_CLASS);
    expect(remove).toHaveBeenCalledOnce();
    expect(showToast).not.toHaveBeenCalled();
  });

  it("cancels a pending export without opening the print dialog", async () => {
    const { controller, done, print, classList } = prepare();
    controller.abort();
    await vi.advanceTimersByTimeAsync(200);
    await done;
    expect(print).not.toHaveBeenCalled();
    expect(classList.add).not.toHaveBeenCalled();
  });

  it("reports failed elements instead of printing an incomplete tab", async () => {
    const { pending, error, print, done } = prepare();
    pending.mockReturnValue({ length: 0 });
    error.mockReturnValue({});
    await vi.advanceTimersByTimeAsync(1200);
    await done;
    expect(showToast).toHaveBeenCalledWith({ title: expect.stringContaining("failed to load") });
    expect(print).not.toHaveBeenCalled();
  });
});
