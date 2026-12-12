// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RunResult } from "../types";

vi.mock("../api", () => ({ publishRunResults: vi.fn() }));

import { ApiError } from "../../../api/manta";
import { useProjectStore } from "../../project/store/project-store";
import type { LoadedRecord } from "../../project/store/types";
import * as runsApi from "../api";
import { publishCompletedRuns, resetPublishedRuns } from "../publish-run-results";

const result: RunResult = {
  name: "base/dispatch-1a2b3c4d",
  revision: "rev-1",
  label: "Base: Dispatch (run 1a2b3c4d)",
  base: "base",
  kind: "result",
  run: "a",
  step: "dispatch",
};
const refreshRevisions = vi.fn();

function recordOf(project: string) {
  return { handle: { project } } as unknown as LoadedRecord;
}

async function settle() {
  await new Promise((resolve) => setTimeout(resolve, 0));
}

afterEach(() => {
  vi.useRealTimers();
  useProjectStore.setState({ record: null });
});

beforeEach(() => {
  vi.resetAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
  resetPublishedRuns();
  refreshRevisions.mockResolvedValue(undefined);
  useProjectStore.setState({ refreshRevisions, record: recordOf("p") });
});

describe("publishing the results of completed runs", () => {
  it("posts for a completed run and refreshes the record", async () => {
    vi.mocked(runsApi.publishRunResults).mockResolvedValue({ results: [result] });

    publishCompletedRuns("p", [{ id: "a", status: "COMPLETED" }]);
    await settle();

    expect(runsApi.publishRunResults).toHaveBeenCalledWith("p", "a");
    expect(refreshRevisions).toHaveBeenCalledTimes(1);
  });

  it("ignores runs that are not completed", async () => {
    publishCompletedRuns("p", [
      { id: "a", status: "RUNNING" },
      { id: "b", status: "FAILED" },
    ]);
    await settle();

    expect(runsApi.publishRunResults).not.toHaveBeenCalled();
  });

  it("posts once per run however often it is seen", async () => {
    vi.mocked(runsApi.publishRunResults).mockResolvedValue({ results: [result] });
    const runs = [{ id: "a", status: "completed" }];

    publishCompletedRuns("p", runs);
    publishCompletedRuns("p", runs);
    await settle();
    publishCompletedRuns("p", runs);
    await settle();

    expect(runsApi.publishRunResults).toHaveBeenCalledTimes(1);
  });

  it("does not refresh for a run with no results", async () => {
    vi.mocked(runsApi.publishRunResults).mockResolvedValue({ results: [] });

    publishCompletedRuns("p", [{ id: "a", status: "COMPLETED" }]);
    await settle();

    expect(refreshRevisions).not.toHaveBeenCalled();
  });

  it("never retries a run the server refused with a 4xx", async () => {
    vi.useFakeTimers();
    vi.mocked(runsApi.publishRunResults).mockRejectedValue(new ApiError(403, "forbidden"));
    const runs = [{ id: "a", status: "COMPLETED" }];

    publishCompletedRuns("p", runs);
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(120_000);
    publishCompletedRuns("p", runs);
    await vi.advanceTimersByTimeAsync(0);

    expect(runsApi.publishRunResults).toHaveBeenCalledTimes(1);
    expect(console.error).toHaveBeenCalled();
  });

  it("retries a 5xx up to three times and then stops", async () => {
    vi.useFakeTimers();
    vi.mocked(runsApi.publishRunResults).mockRejectedValue(new ApiError(503, "down"));
    const runs = [{ id: "a", status: "COMPLETED" }];

    for (let i = 0; i < 5; i += 1) {
      publishCompletedRuns("p", runs);
      await vi.advanceTimersByTimeAsync(31_000);
    }

    expect(runsApi.publishRunResults).toHaveBeenCalledTimes(3);
  });

  it("does not retry before 30 seconds have passed", async () => {
    vi.useFakeTimers();
    vi.mocked(runsApi.publishRunResults).mockRejectedValue(new Error("network"));
    const runs = [{ id: "a", status: "COMPLETED" }];

    publishCompletedRuns("p", runs);
    await vi.advanceTimersByTimeAsync(29_000);
    publishCompletedRuns("p", runs);
    await vi.advanceTimersByTimeAsync(0);
    expect(runsApi.publishRunResults).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(1_000);
    publishCompletedRuns("p", runs);
    await vi.advanceTimersByTimeAsync(0);
    expect(runsApi.publishRunResults).toHaveBeenCalledTimes(2);
  });

  it("does not refresh the record of another project", async () => {
    vi.mocked(runsApi.publishRunResults).mockResolvedValue({ results: [result] });
    useProjectStore.setState({ record: recordOf("other") });

    publishCompletedRuns("p", [{ id: "a", status: "COMPLETED" }]);
    await settle();

    expect(refreshRevisions).not.toHaveBeenCalled();
  });

  it("refreshes once when the record of the project loads later", async () => {
    vi.mocked(runsApi.publishRunResults).mockResolvedValue({ results: [result] });
    useProjectStore.setState({ record: null });

    publishCompletedRuns("p", [{ id: "a", status: "COMPLETED" }]);
    await settle();
    expect(refreshRevisions).not.toHaveBeenCalled();

    useProjectStore.setState({ record: recordOf("p") });
    useProjectStore.setState({ record: recordOf("p") });

    expect(refreshRevisions).toHaveBeenCalledTimes(1);
  });
});
