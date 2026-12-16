// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { Route, Router } from "wouter";
import type { RunListItem } from "../../types";
import { RunsPanel } from "../runs-panel";

const state = vi.hoisted(() => ({
  runs: [] as unknown[],
  runsTotal: 0,
  runsOffset: 0,
  runsError: null,
  isRefreshingRuns: false,
  selectedStatuses: [],
  activeSearch: "",
  drafts: [],
  deleteDraft: () => {},
  goToPreviousPage: () => {},
  goToNextPage: () => {},
  playbooks: [{ id: "dispatch", name: "Dispatch", description: "", steps: [] }],
  loadPlaybooks: async () => {},
}));

vi.mock("../../store/runs-store", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useRunsStore: (select: (value: typeof state) => unknown) => select(state),
}));

const run: RunListItem = {
  id: "43ccfdca-ffe8-41e7-bf70-917741cf081b",
  name: "dispatch",
  playbook: "dispatch",
  status: "COMPLETED",
  startedAt: "2026-12-09T10:00:00Z",
  scenario: "high-cost",
  number: 4,
  durationSeconds: 60,
  trigger: "Manual",
  owner: "someone",
};

/** The names of the sidebar's runs, in order. */
function names(runs: RunListItem[]) {
  state.runs = runs;
  state.runsTotal = runs.length;
  const markup = renderToStaticMarkup(
    <Router ssrPath="/project/p1/run">
      <Route path="/project/:projectId/:tab?/:detailId?">
        <RunsPanel />
      </Route>
    </Router>,
  );
  return [
    ...markup.matchAll(/<div class="text-surface-50 truncate font-medium">([^<]*)<\/div>/g),
  ].map((match) => match[1]);
}

describe("RunsPanel", () => {
  it("names each run as the run list does: by its number, then its playbook", () => {
    expect(
      names([run, { ...run, id: "r2", scenario: null, number: null }]),
      "a run without a number keeps the playbook name alone",
    ).toEqual(["Run #4 · Dispatch", "Dispatch"]);
  });
});
