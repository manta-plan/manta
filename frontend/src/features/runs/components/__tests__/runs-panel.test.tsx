// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { Route, Router } from "wouter";
import type { RunsState } from "../../store/runs-store";
import type { RunListItem } from "../../types";
import { RunsPanel } from "../runs-panel";

const shown = vi.hoisted(() => ({ runs: [] as unknown[] }));

// A server render reads a zustand store's initial state, so the runs to show are given here.
vi.mock("../../store/runs-store", async (importOriginal) => {
  const original = await importOriginal<typeof import("../../store/runs-store")>();
  return {
    ...original,
    useRunsStore: (selector: (state: RunsState) => unknown) =>
      selector({
        ...original.useRunsStore.getInitialState(),
        drafts: [],
        runs: shown.runs as RunListItem[],
        runsTotal: shown.runs.length,
      }),
  };
});

const run: RunListItem = {
  id: "r1",
  storeUrl: "s3://manta/p1/model",
  resultRevision: null,
  name: "Base run",
  playbook: "dispatch",
  status: "COMPLETED",
  startedAt: "2026-12-09T10:00:00Z",
  scenario: null,
  durationSeconds: 60,
  trigger: "Manual",
  owner: "someone",
};

/** The first line of the sidebar's row for each of `runs`. */
function rowTitles(runs: RunListItem[]) {
  shown.runs = runs;
  const markup = renderToStaticMarkup(
    <Router ssrPath="/project/p1/run">
      <Route path="/project/:projectId/:tab?/:detailId?">
        <RunsPanel />
      </Route>
    </Router>,
  );
  return [...markup.matchAll(/<div class="[^"]*truncate font-medium[^"]*">([^<]*)<\/div>/g)].map(
    (match) => match[1],
  );
}

describe("RunsPanel", () => {
  it("names a run by the name the user gave it, and else by its playbook", () => {
    expect(
      rowTitles([run, { ...run, id: "r2", name: null }]),
      "a run that was never renamed shows what it showed before runs had names",
    ).toEqual(["Base run", "dispatch"]);
  });
});
