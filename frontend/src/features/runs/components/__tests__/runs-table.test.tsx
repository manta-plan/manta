// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Route, Router } from "wouter";
import type { RunListItem } from "../../types";
import { RunsTable } from "../runs-table";

const run: RunListItem = {
  id: "r1",
  name: "Base run",
  playbook: "dispatch",
  status: "COMPLETED",
  startedAt: "2026-12-09T10:00:00Z",
  scenario: null,
  durationSeconds: 60,
  trigger: "Manual",
  owner: "someone",
};

/** The markup of the table with the one run `listed`. */
function table(listed: RunListItem) {
  return renderToStaticMarkup(
    <Router ssrPath="/project/p1/run">
      <Route path="/project/:projectId/:tab?/:detailId?">
        <RunsTable
          expandedRunId={null}
          expandedRuns={{}}
          onRefreshRunDetails={() => {}}
          onToggleRunDetails={() => {}}
          runs={[listed]}
        />
      </Route>
    </Router>,
  );
}

/** The table's column headings, in order. */
function headings() {
  return [...table(run).matchAll(/<th[^>]*>([^<]*)<\/th>/g)].map((match) => match[1]);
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

  it("offers to duplicate a completed run, and to re-run one that failed", () => {
    expect(table(run)).toContain('aria-label="Duplicate dispatch"');
    expect(table(run), "a completed run has a result").not.toContain("Re-run");
    expect(table({ ...run, status: "FAILED" })).toContain('aria-label="Re-run dispatch"');
  });

  it("offers no copy of a run that has not finished", () => {
    const markup = table({ ...run, status: "RUNNING" });

    expect(markup).toContain('aria-label="Cancel dispatch"');
    expect(markup, "a running run is cancelled, not run again").not.toMatch(/Re-run|Duplicate/);
  });
});
