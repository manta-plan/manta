// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ViewRegistration } from "../../project/lib/record-server/api";
import { RecordHandle } from "../../project/lib/record-server/handle";
import { NO_PERIOD } from "../level-sql";
import { useLevelStore } from "../level-store";
import { loadPeriods, selectedSpan } from "../periods";
import { seasonWindow } from "../seasons";

const WINTER = [11, 0, 1];

describe("investment period selection", () => {
  function recordWithPeriods(attributes = ["p"]) {
    const handle = new RecordHandle("project", "store", "revision", new Map());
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

  it("leaves all years available in Build without reading results", async () => {
    const handle = recordWithPeriods();
    const periods = await loadPeriods(handle, "build");
    expect(selectedSpan(periods, "2030")?.period).toBe("2030");
    expect(periods.some((span) => span.disabled)).toBe(false);
    expect(handle.register).not.toHaveBeenCalled();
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

  it("keeps the single time window without investment periods", async () => {
    const handle = new RecordHandle("project", "store", "revision", new Map());
    vi.spyOn(handle, "serverQuery")
      .mockResolvedValueOnce([{ periods: false }])
      .mockResolvedValueOnce([{ period: NO_PERIOD }]);
    const periods = await loadPeriods(handle, "result");
    expect(selectedSpan(periods, "2050")?.period).toBe(NO_PERIOD);
  });

  it("shows nothing in Inspect until a run is selected, without investment periods too", async () => {
    const handle = new RecordHandle("project", "store", "revision", new Map());
    vi.spyOn(handle, "serverQuery")
      .mockResolvedValueOnce([{ periods: false }])
      .mockResolvedValueOnce([{ period: NO_PERIOD }]);
    const periods = await loadPeriods(handle, "unselected");
    expect(selectedSpan(periods, null), "no span is shown before a run is picked").toBeNull();
  });

  it("surfaces a failed result query", async () => {
    const handle = recordWithPeriods();
    vi.mocked(handle.serverQuery).mockRejectedValueOnce(new Error("Could not read dispatch"));
    await expect(loadPeriods(handle, "result")).rejects.toThrow("Could not read dispatch");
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
