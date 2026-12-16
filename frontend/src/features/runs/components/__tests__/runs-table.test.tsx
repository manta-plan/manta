// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { Route, Router } from "wouter";
import type { RunListItem } from "../../types";
import { RunsTable } from "../runs-table";

vi.mock("../../store/runs-store", async (importOriginal) => {
  const state = {
    playbooks: [{ id: "dispatch", name: "Dispatch", description: "", steps: [] }],
    loadPlaybooks: async () => {},
    stoppingRunIds: {},
    stopRun: async () => {},
  };
  return {
    ...(await importOriginal<object>()),
    useRunsStore: (select: (value: typeof state) => unknown) => select(state),
  };
});

const run: RunListItem = {
  id: "r1",
  name: "Base run",
  playbook: "dispatch",
  status: "COMPLETED",
  startedAt: "2026-12-09T10:00:00Z",
  scenario: null,
  number: null,
  durationSeconds: 60,
  trigger: "Manual",
  owner: "someone",
};

const uuid = "43ccfdca-ffe8-41e7-bf70-917741cf081b";

const numbered: RunListItem = { ...run, id: uuid, scenario: "high-cost", number: 4 };

/** The table's markup, with `runs` as its rows. */
function render(runs: RunListItem[]) {
  return renderToStaticMarkup(
    <Router ssrPath="/project/p1/run">
      <Route path="/project/:projectId/:tab?/:detailId?">
        <RunsTable
          expandedRunId={null}
          expandedRuns={{}}
          onRefreshRunDetails={() => {}}
          onToggleRunDetails={() => {}}
          runs={runs}
        />
      </Route>
    </Router>,
  );
}

/** The table's column headings, in order. */
function headings() {
  return [...render([run]).matchAll(/<th[^>]*>([^<]*)<\/th>/g)].map((match) => match[1]);
}

/** The text of the first row's Run cell, without its markup. */
function runCell(item: RunListItem) {
  const cell = render([item]).match(/<tbody[^>]*><tr[^>]*><td[^>]*>(.*?)<\/td>/)?.[1] ?? "";
  return cell
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

describe("RunsTable", () => {
  it("names the column that opens a run's details after what it does", () => {
    expect(headings(), "the last column shows details, it offers no other actions").toEqual([
      "Run",
      "Status",
      "Started",
      "Duration",
      "Trigger",
      "Owner",
      "Details",
    ]);
  });

  it("names a numbered run by its number and playbook", () => {
    expect(runCell(numbered)).toMatch(/^Run #4 · Dispatch /);
  });

  it("names a run without a number by its playbook alone", () => {
    expect(runCell(run)).toMatch(/^Dispatch /);
  });

  it("does not show the full run UUID", () => {
    expect(runCell(numbered), "the UUID is only in the link's address").not.toContain(uuid);
  });

  it("shows the scenario under the name without the number the name already has", () => {
    expect(runCell(numbered)).toBe("Run #4 · Dispatch dispatch / high-cost");
  });
});
