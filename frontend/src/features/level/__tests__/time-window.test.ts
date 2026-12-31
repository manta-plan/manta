// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Route } from "wouter";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { getJson } from "../../../api/manta";
import type { ViewRegistration } from "../../project/lib/record-server/api";
import { RecordHandle } from "../../project/lib/record-server/handle";
import * as recordData from "../../project/lib/record-data";
import { NO_PERIOD } from "../level-sql";
import { useLevelStore } from "../level-store";
import { loadSnapshotWindows, loadPeriods, selectedSpan } from "../periods";
import { gapPoints, timeGaps } from "../chart/spec";
import { HOUR_MS, rangeLabel, seasonWindow, windowLabel, windowParts } from "../seasons";
import { RecordTree } from "../tree/record-tree";

vi.mock("../../../api/manta", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../api/manta")>()),
  getJson: vi.fn(),
}));

const WINTER = [11, 0, 1];
const SUMMER = [5, 6, 7];
const YEAR_2030 = {
  period: "2030",
  snapshots: 8760,
  start: "2030-01-01T00:00:00Z",
  end: "2030-12-31T23:00:00Z",
};

/** The hourly snapshots of 2030 the season's window keeps, as the chart's time axis. */
function seasonTimes(months: readonly number[]) {
  const times: number[] = [];
  for (let ms = Date.parse(YEAR_2030.start); ms <= Date.parse(YEAR_2030.end); ms += HOUR_MS)
    if (months.includes(new Date(ms).getUTCMonth())) times.push(ms);
  return times;
}

describe("investment period selection", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(getJson).mockResolvedValue({ selection: null });
  });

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
    const periods = await loadPeriods(handle, "result");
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
    const periods = await loadPeriods(handle, "result");
    expect(selectedSpan(periods, "2050")?.period).toBe("2050");
    expect(selectedSpan(periods, "2030")?.period).toBe("2040");
  });

  it.each([2050, "2050"])("excludes inherited rows for a step selecting %s", async (period) => {
    const handle = recordWithPeriods(["p"], "dispatch-revision");
    vi.mocked(handle.serverQuery).mockResolvedValueOnce([{ period: "2030" }, { period: "2050" }]);
    vi.mocked(getJson).mockResolvedValueOnce({ selection: { period } });
    const periods = await loadPeriods(handle, "result");
    expect(getJson).toHaveBeenCalledExactlyOnceWith(
      "/v1/projects/project/datarecord-stores/store/datarecord-revisions/dispatch-revision/selection",
    );
    expect(periods.map((span) => span.disabled)).toEqual([true, true, false]);
    expect(selectedSpan(periods, "2030")?.period).toBe("2050");
  });

  it("keeps all represented years for an unrestricted expansion step", async () => {
    const handle = recordWithPeriods();
    vi.mocked(handle.serverQuery).mockResolvedValueOnce([{ period: "2030" }, { period: "2050" }]);
    vi.mocked(getJson).mockResolvedValueOnce({ selection: {} });
    const periods = await loadPeriods(handle, "result");
    expect(periods.map((span) => span.disabled)).toEqual([false, true, false]);
  });

  it("does not enable inherited periods when the step selection cannot be read", async () => {
    const handle = recordWithPeriods();
    vi.mocked(handle.serverQuery).mockResolvedValueOnce([{ period: "2030" }]);
    vi.mocked(getJson).mockRejectedValueOnce(
      new Error("No run step matches this result revision."),
    );
    await expect(loadPeriods(handle, "result")).rejects.toThrow("No run step");
  });

  it("does not offer an inherited year when the selected period has no power rows", async () => {
    const handle = recordWithPeriods();
    vi.mocked(handle.serverQuery).mockResolvedValueOnce([{ period: "2030" }]);
    vi.mocked(getJson).mockResolvedValueOnce({ selection: { period: 2050 } });
    expect(selectedSpan(await loadPeriods(handle, "result"), "2030")).toBeNull();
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
    expect(selectedSpan(await loadPeriods(handle, "result"), "2030")).toBeNull();
  });

  it("does not query a missing dispatch attribute", async () => {
    const handle = recordWithPeriods([]);
    expect(selectedSpan(await loadPeriods(handle, "result"), "2030")).toBeNull();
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

  it.each(["result", "build"] as const)(
    "keeps the single time window without investment periods in %s",
    async (mode) => {
      const handle = new RecordHandle("project", "store", "revision", new Map());
      vi.spyOn(handle, "serverQuery")
        .mockResolvedValueOnce([{ periods: false }])
        .mockResolvedValueOnce([{ period: NO_PERIOD }]);
      const periods = await loadPeriods(handle, mode);
      expect(selectedSpan(periods, "2050")?.period).toBe(NO_PERIOD);
    },
  );

  it("surfaces a failed result query", async () => {
    const handle = recordWithPeriods();
    vi.mocked(handle.serverQuery).mockRejectedValueOnce(new Error("Could not read dispatch"));
    await expect(loadPeriods(handle, "result")).rejects.toThrow("Could not read dispatch");
  });
});

describe("record tree without investment periods", () => {
  function renderTree(
    tab: "build" | "inspect",
    isResult: boolean,
    periods: string[] | null,
    failedRead?: string,
  ) {
    const handle = new RecordHandle("project", "store", "revision", new Map());
    vi.stubGlobal("location", { pathname: `/project/${handle.project}/${tab}`, search: "" });
    vi.spyOn(recordData, "useShownHandle").mockReturnValue({ handle, isResult });
    const read = vi
      .spyOn(recordData, "useShownData")
      .mockImplementation((name) =>
        name === failedRead
          ? { status: "error", error: "Query failed", refreshing: false, retry: vi.fn() }
          : { status: "loading", refreshing: false },
      );
    if (periods)
      read.mockReturnValueOnce({
        status: "ready",
        data: periods.map((period) => ({ period })),
        refreshing: false,
      });
    try {
      const html = renderToStaticMarkup(
        createElement(Route, { path: "/project/:projectId/:tab" }, createElement(RecordTree)),
      );
      return { html, reads: read.mock.calls.map(([name, args]) => [name, args]) };
    } finally {
      vi.unstubAllGlobals();
      vi.restoreAllMocks();
    }
  }

  it.each(["tree-counts", "tree-locations"])("offers a retry when %s fails", (key) => {
    const { html } = renderTree("build", false, [NO_PERIOD], key);
    expect(html).toContain('role="alert"');
    expect(html).toContain("Query failed");
    expect(html).toContain("Retry");
    expect(html).not.toContain("Find an entity");
  });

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

describe("model snapshot windows", () => {
  const span = { ...YEAR_2030, snapshots: 5 };
  it("uses the selected period and the actual bounds of uneven snapshot groups", async () => {
    const handle = new RecordHandle("project", "store", "revision", new Map());
    const first = Date.parse("2030-04-14T03:00:00Z");
    const last = Date.parse("2030-10-28T15:00:00Z");
    const query = vi.spyOn(handle, "serverQuery").mockResolvedValue([
      { first_ms: first, last_ms: first + 6 * HOUR_MS, size: 3 },
      { first_ms: last - 3 * HOUR_MS, last_ms: last, size: 2 },
    ]);
    const windows = await loadSnapshotWindows(handle, span);
    expect(query).toHaveBeenCalledWith(expect.stringContaining("ntile(2)"));
    expect(query).toHaveBeenCalledWith(
      expect.stringContaining("snapshot.period::VARCHAR = '2030'"),
    );
    expect(windows).toEqual([
      { start: "2030-04-14T03:00:00Z", end: "2030-04-14T10:00:00Z", label: "Snapshots 1–3" },
      { start: "2030-10-28T12:00:00Z", end: "2030-10-28T16:00:00Z", label: "Snapshots 4–5" },
    ]);
    query.mockRejectedValueOnce(new Error("Cannot read snapshots"));
    await expect(loadSnapshotWindows(handle, span)).rejects.toThrow("Cannot read snapshots");
  });

  it("ends before the next group even when snapshots are less than an hour apart", async () => {
    const handle = new RecordHandle("project", "store", "revision", new Map());
    vi.spyOn(handle, "serverQuery").mockResolvedValue([
      { first_ms: 0, last_ms: HOUR_MS * 1.5, size: 3 },
      { first_ms: HOUR_MS * 2, last_ms: HOUR_MS * 3, size: 2 },
    ]);
    const windows = await loadSnapshotWindows(handle, span);
    expect(windows[0].end).toBe(windows[1].start);
  });

  it("needs at least two snapshots per group", async () => {
    const handle = new RecordHandle("project", "store", "revision", new Map());
    expect(await loadSnapshotWindows(handle, { ...span, snapshots: 3 })).toEqual([]);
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

describe("a season's parts", () => {
  it("names both parts of Winter, not its first and last day", () => {
    const winter = seasonWindow(YEAR_2030, WINTER, "Winter");
    expect(winter, "Winter is inside a whole year").not.toBeNull();
    expect(windowParts(winter!), "Winter in one year is January–February and December").toEqual([
      { start: Date.parse("2030-01-01T00:00:00Z"), end: Date.parse("2030-03-01T00:00:00Z") },
      { start: Date.parse("2030-12-01T00:00:00Z"), end: Date.parse("2031-01-01T00:00:00Z") },
    ]);
    expect(windowLabel(winter!)).toBe("1 Jan – 28 Feb, 1 Dec – 31 Dec");
  });

  it("labels a contiguous season and a custom range as one range, as before", () => {
    const summer = seasonWindow(YEAR_2030, SUMMER, "Summer");
    expect(windowParts(summer!)).toHaveLength(1);
    expect(windowLabel(summer!)).toBe("Sat 1 Jun – Sat 31 Aug");
    const custom = { start: "2030-01-07T00:00:00Z", end: "2030-01-14T00:00:00Z", label: "w" };
    expect(windowLabel(custom)).toBe(rangeLabel(Date.parse(custom.start), Date.parse(custom.end)));
    expect(windowLabel(custom)).toBe("Mon 7 Jan – Sun 13 Jan");
  });

  it("breaks Winter's series between February and December", () => {
    const times = seasonTimes(WINTER);
    const gaps = timeGaps(times);
    const lastFebruary = Date.parse("2030-02-28T23:00:00Z");
    const firstDecember = Date.parse("2030-12-01T00:00:00Z");
    expect(gaps, "one gap, before the first December hour").toEqual([
      { index: times.indexOf(firstDecember), at: (lastFebruary + firstDecember) / 2 },
    ]);
    const points = gapPoints(
      times,
      times.map(() => 1),
      gaps,
    );
    expect(points).toHaveLength(times.length + 1);
    expect(points[gaps[0].index - 1], "the last February point keeps its value").toEqual([
      lastFebruary,
      1,
    ]);
    expect(points[gaps[0].index], "a null point breaks the line").toEqual([gaps[0].at, null]);
    expect(points[gaps[0].index + 1]).toEqual([firstDecember, 1]);
  });

  it("leaves a contiguous season's series unbroken", () => {
    const times = seasonTimes(SUMMER);
    const values = times.map((_, index) => index);
    expect(timeGaps(times)).toEqual([]);
    expect(gapPoints(times, values, [])).toEqual(times.map((time, index) => [time, index]));
  });

  it("does not break a winter that runs on from December into January", () => {
    const times = [
      Date.parse("2030-12-31T23:00:00Z"),
      Date.parse("2031-01-01T00:00:00Z"),
      Date.parse("2031-02-28T23:00:00Z"),
    ];
    expect(timeGaps(times)).toEqual([]);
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
