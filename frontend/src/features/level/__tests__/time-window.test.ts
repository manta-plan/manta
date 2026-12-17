// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { getJson, postJson } from "../../../api/manta";
import type { ViewRegistration } from "../../project/lib/record-server/api";
import { RecordHandle } from "../../project/lib/record-server/handle";
import * as recordData from "../../project/lib/record-data";
import type { RecordInfo } from "../../project/lib/record-server/types";
import * as projectStore from "../../project/store/project-store";
import { NO_PERIOD } from "../level-sql";
import { useLevelStore } from "../level-store";
import { loadPeriods, selectedSpan } from "../periods";
import { seasonWindow } from "../seasons";
import { RecordTree } from "../tree/record-tree";

const WINTER = [11, 0, 1];

vi.mock("../../../api/manta", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../api/manta")>()),
  getJson: vi.fn(),
  postJson: vi.fn(),
}));

describe("investment period selection", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(getJson).mockResolvedValue({ items: [], total: 0 });
  });

  const result = {
    lineage: {
      "dispatch-revision": "expansion-revision",
      "expansion-revision": "base",
      base: null,
    },
  };

  function recordWithPeriods(attributes = ["p"], revision = "revision") {
    const handle = new RecordHandle("project", "store", revision, new Map());
    vi.spyOn(handle, "serverQuery")
      .mockResolvedValueOnce([{ periods: true }])
      .mockResolvedValueOnce([{ period: "2030" }, { period: "2040" }, { period: "2050" }]);
    vi.spyOn(handle, "register").mockResolvedValue({
      kind: "view",
      name: "revision",
      prefix: handle.prefix,
      views: { attributes },
      manifest: {},
    } as unknown as ViewRegistration);
    return handle;
  }

  it("keeps unsolved periods visible and moves off a year the next result did not solve", async () => {
    const handle = recordWithPeriods();
    vi.mocked(handle.serverQuery).mockResolvedValueOnce([{ period: "2050" }]);
    const periods = await loadPeriods(handle, result);
    expect(handle.serverQuery).toHaveBeenLastCalledWith(
      expect.stringContaining(handle.name("attributes.p")),
    );
    expect(periods.map(({ period, disabled }) => [period, disabled])).toEqual([
      ["2030", true],
      ["2040", true],
      ["2050", false],
    ]);
    expect(selectedSpan(periods, "2030")?.period).toBe("2050");
    expect(selectedSpan(periods, null)?.period).toBe("2050");
  });

  it("keeps a solved selection when multiple years have results", async () => {
    const handle = recordWithPeriods();
    vi.mocked(handle.serverQuery).mockResolvedValueOnce([{ period: "2040" }, { period: "2050" }]);
    const periods = await loadPeriods(handle, result);
    expect(selectedSpan(periods, "2050")?.period).toBe("2050");
    expect(selectedSpan(periods, "2030")?.period).toBe("2040");
  });

  function runWithDispatch(mode: string, period: number | string, published = true) {
    const store_url = "s3://manta/project/store";
    const run = {
      uuid: "run",
      status: "COMPLETED",
      data_record: { store_url, revision_uuid: "base" },
      playbook: "capacity-expansion-plus-dispatch",
      inputs: { expansion_mode: mode, dispatch_period: period },
      settings: {},
      result_revision_uuid: published ? "dispatch-revision" : null,
    };
    vi.mocked(getJson)
      .mockResolvedValueOnce({ items: [run], total: 1 })
      .mockResolvedValueOnce({
        steps: [
          { name: "skipped", output: null },
          { name: `expansion_${mode}`, output: { store_url, revision_uuid: "expansion-revision" } },
          { name: "dispatch", output: { store_url, revision_uuid: "dispatch-revision" } },
        ],
      });
    vi.mocked(postJson).mockResolvedValue({
      valid: true,
      resolved_select: {
        ...(mode === "overnight" ? { expansion_overnight: { period } } : {}),
        dispatch: { period },
      },
    });
    return run;
  }

  const years = ["2030", "2040", "2050"];

  function resultWithPower(step: string, periods = years) {
    const handle = recordWithPeriods(["p"], `${step}-revision`);
    vi.mocked(handle.serverQuery).mockResolvedValueOnce(periods.map((period) => ({ period })));
    return handle;
  }

  it.each([
    ["overnight", "expansion", ["2050"]],
    ["overnight", "dispatch", ["2050"]],
    ["myopic", "expansion", years],
    ["myopic", "dispatch", ["2050"]],
    ["perfect", "expansion", years],
    ["perfect", "dispatch", ["2050"]],
  ] as const)("limits %s %s to its own solved years", async (mode, step, expected) => {
    runWithDispatch(mode, 2050);
    const handle = resultWithPower(
      step,
      mode === "overnight" && step === "expansion" ? ["2050"] : years,
    );
    const periods = await loadPeriods(handle, result);
    expect(periods.map((span) => span.period)).toEqual(years);
    expect(periods.filter((span) => !span.disabled).map((span) => span.period)).toEqual(expected);
    expect(selectedSpan(periods, "2030")?.period).toBe(expected[0]);
  });

  it("matches an example run by step output when it has no published final revision", async () => {
    const run = runWithDispatch("overnight", "2040", false);
    const periods = await loadPeriods(resultWithPower("dispatch"), result);
    expect(selectedSpan(periods, "2050")?.period).toBe("2040");
    expect(postJson).toHaveBeenCalledWith(`/v1/playbooks/${run.playbook}/validate`, {
      inputs: run.inputs,
      settings: run.settings,
    });
  });

  it("does not enable inherited periods when the step selection cannot be read", async () => {
    runWithDispatch("perfect", 2050);
    vi.mocked(postJson).mockResolvedValueOnce({ valid: false, resolved_select: null });
    await expect(loadPeriods(resultWithPower("dispatch"), result)).rejects.toThrow("dispatch");
  });

  it("does not offer an inherited year when the selected period has no power rows", async () => {
    runWithDispatch("myopic", 2050);
    const periods = await loadPeriods(resultWithPower("dispatch", ["2030"]), result);
    expect(selectedSpan(periods, "2030")).toBeNull();
  });

  it("checks the published result before other runs on the same input", async () => {
    const store_url = "s3://manta/project/store";
    const example = {
      uuid: "example",
      status: "COMPLETED",
      created_at: "2026-01-01",
      data_record: { store_url, revision_uuid: "base" },
      result_revision_uuid: null,
    };
    const published = { ...example, uuid: "published", result_revision_uuid: "dispatch-revision" };
    vi.mocked(getJson)
      .mockResolvedValueOnce({ items: [example, published], total: 2 })
      .mockResolvedValueOnce({ steps: [] });
    await expect(loadPeriods(resultWithPower("dispatch"), result)).rejects.toThrow("No run step");
    expect(getJson).toHaveBeenLastCalledWith("/v1/runs/published/steps");
  });

  it("leaves all years available in Build without reading results", async () => {
    const handle = recordWithPeriods();
    const periods = await loadPeriods(handle, "build");
    expect(selectedSpan(periods, "2030")?.period).toBe("2030");
    expect(periods.some((span) => span.disabled)).toBe(false);
    expect(handle.register).not.toHaveBeenCalled();
    expect(getJson).not.toHaveBeenCalled();
  });

  it("selects no year when a result has no solved snapshots", async () => {
    const handle = recordWithPeriods();
    vi.mocked(handle.serverQuery).mockResolvedValueOnce([]);
    expect(selectedSpan(await loadPeriods(handle, result), "2030")).toBeNull();
  });

  it("does not query a missing dispatch attribute", async () => {
    const handle = recordWithPeriods([]);
    expect(selectedSpan(await loadPeriods(handle, result), "2030")).toBeNull();
    expect(handle.serverQuery).toHaveBeenCalledTimes(2);
  });

  it("keeps input years disabled until a run result is selected in Inspect", async () => {
    const handle = recordWithPeriods();
    const periods = await loadPeriods(handle, "unselected");
    expect(periods.map((span) => span.disabled)).toEqual([true, true, true]);
    expect(handle.register).not.toHaveBeenCalled();
  });

  it("does not open the input time window in Inspect before a run is selected", async () => {
    const handle = new RecordHandle("project", "store", "revision", new Map());
    vi.spyOn(handle, "serverQuery").mockResolvedValueOnce([{ periods: false }]);
    const periods = await loadPeriods(handle, "unselected");
    expect(selectedSpan(periods, NO_PERIOD)).toBeNull();
    expect(handle.serverQuery).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["result", result],
    ["build", "build" as const],
  ])("keeps the single time window without investment periods in %s", async (_, mode) => {
    const handle = new RecordHandle("project", "store", "revision", new Map());
    vi.spyOn(handle, "serverQuery")
      .mockResolvedValueOnce([{ periods: false }])
      .mockResolvedValueOnce([{ period: NO_PERIOD }]);
    const periods = await loadPeriods(handle, mode);
    expect(selectedSpan(periods, "2050")?.period).toBe(NO_PERIOD);
  });

  it("surfaces a failed result query", async () => {
    const handle = recordWithPeriods();
    vi.mocked(handle.serverQuery).mockRejectedValueOnce(new Error("Could not read dispatch"));
    await expect(loadPeriods(handle, result)).rejects.toThrow("Could not read dispatch");
  });
});

describe("record tree without investment periods", () => {
  function renderTree(tab: "build" | "inspect", isResult: boolean, periods: string[] | null) {
    const handle = new RecordHandle("project", "store", "revision", new Map());
    vi.stubGlobal("location", { pathname: `/project/p1/${tab}`, search: "" });
    vi.spyOn(recordData, "useShownHandle").mockReturnValue({ handle, isResult });
    const info = { lineage: { revision: null }, revisions: [] } as unknown as RecordInfo;
    const state = {
      ...projectStore.useProjectStore.getState(),
      record: isResult ? { info } : null,
    };
    vi.spyOn(projectStore, "useProjectStore").mockImplementation(((select: (s: never) => unknown) =>
      select(state as never)) as never);
    const read = vi.spyOn(recordData, "useShownData").mockReturnValue({
      status: "loading",
      refreshing: false,
    });
    if (periods)
      read.mockReturnValueOnce({
        status: "ready",
        data: periods.map((period) => ({ period })),
        refreshing: false,
      });
    try {
      const html = renderToStaticMarkup(createElement(RecordTree));
      return { html, reads: read.mock.calls.map(([name, args]) => [name, args]) };
    } finally {
      vi.unstubAllGlobals();
      vi.restoreAllMocks();
    }
  }

  it.each(["loading", "ready"])("hides the input tree before selecting a run (%s)", (status) => {
    const { html, reads } = renderTree("inspect", false, status === "ready" ? [] : null);
    expect(html).not.toContain("Opening the record");
    expect(html).toContain("No run selected");
    expect(reads).toEqual([["level-periods", ["unselected", "revision"]]]);
  });

  it.each(["build", "inspect"] as const)("reads the active single window in %s", (tab) => {
    const { html, reads } = renderTree(tab, tab === "inspect", [NO_PERIOD]);
    expect(html).not.toContain("No run selected");
    expect(reads).toContainEqual(["tree-counts", [NO_PERIOD]]);
    expect(reads).toContainEqual(["tree-locations", [NO_PERIOD]]);
  });
});

describe("seasonWindow", () => {
  it("keeps the season's months when the period spans the whole year", () => {
    const window = seasonWindow(
      {
        period: "2030",
        snapshots: 8760,
        start: "2030-01-01T00:00:00Z",
        end: "2030-12-31T23:00:00Z",
      },
      WINTER,
      "Winter",
    );
    expect(window?.months).toEqual(WINTER);
    expect(window?.start).toBe("2030-01-01T00:00:00Z");
  });

  it("is null when the span has none of the season", () => {
    expect(
      seasonWindow(
        {
          period: "2030",
          snapshots: 8760,
          start: "2030-06-01T00:00:00Z",
          end: "2030-06-30T23:00:00Z",
        },
        WINTER,
        "Winter",
      ),
    ).toBeNull();
  });
});

describe("level store", () => {
  beforeEach(() => useLevelStore.getState().resetForProject());

  it("drops the time window when the period changes", () => {
    const store = useLevelStore.getState();
    store.setPeriod("2030");
    store.setTimeWindow({ start: "2030-01-01T00:00:00Z", end: "2030-01-08T00:00:00Z", label: "w" });
    store.setPeriod("2040");
    expect(useLevelStore.getState().timeWindow).toBeNull();
  });

  it("forgets the period, window and selection when another project opens", () => {
    const store = useLevelStore.getState();
    store.setPeriod("2030");
    store.setSelection({ locations: ["BE0 0"], lines: ["AC 0"] });
    store.resetForProject();
    const after = useLevelStore.getState();
    expect([after.period, after.timeWindow, after.selectedLocations, after.selectedLines]).toEqual([
      null,
      null,
      [],
      [],
    ]);
  });
});
