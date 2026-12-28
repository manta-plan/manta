// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

// @vitest-environment happy-dom

import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { isSessionRefused } from "../../auth/session";
import { RunLogsSection, runDetailsRefreshMs } from "../components/run-logs";
import { useRunsStore } from "../store/runs-store";
import type { RunListItem } from "../types";
import { useRunsAutoRefresh } from "../use-runs-auto-refresh";

vi.mock("../../auth/session", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  isSessionRefused: vi.fn(() => false),
}));

const listRefreshMs = 10_000;

let root: Root;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.useFakeTimers();
  vi.mocked(isSessionRefused).mockReturnValue(false);
  root = createRoot(document.createElement("div"));
});

afterEach(() => {
  act(() => root.unmount());
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function RunsList() {
  useRunsAutoRefresh();
  return null;
}

const runLogs = (onRefresh: () => void): ReactNode => (
  <RunLogsSection
    autoRefreshMs={runDetailsRefreshMs}
    layout="drawer"
    onRefresh={onRefresh}
    state={{
      isLoading: false,
      error: null,
      detail: null,
      logs: null,
      stepLogs: {},
      steps: null,
      stepsError: null,
    }}
    status="RUNNING"
  />
);

it.each([
  ["the runs list", listRefreshMs, () => <RunsList />],
  ["the log of a run", runDetailsRefreshMs, runLogs],
])("%s stops refreshing after a reset has refused the session", (_name, everyMs, render) => {
  const refresh = vi.fn(async () => {});
  useRunsStore.setState({ runs: [{ id: "r1", status: "RUNNING" } as RunListItem], refresh });
  act(() => root.render(render(() => void refresh())));

  act(() => void vi.advanceTimersByTime(2 * everyMs));
  expect(refresh, "it refreshes while the session works").toHaveBeenCalledTimes(2);

  vi.mocked(isSessionRefused).mockReturnValue(true);
  act(() => void vi.advanceTimersByTime(3 * everyMs));
  expect(refresh, "one last refresh shows the reason, and no more follow").toHaveBeenCalledTimes(3);
});
