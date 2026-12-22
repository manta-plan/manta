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

/** The table's column headings, in order. */
function headings(hidden: string[] = []) {
  const markup = renderToStaticMarkup(
    <Router ssrPath="/project/p1/run">
      <Route path="/project/:projectId/:tab?/:detailId?">
        <RunsTable
          hidden={hidden}
          expandedRunId={null}
          expandedRuns={{}}
          onRefreshRunDetails={() => {}}
          onToggleRunDetails={() => {}}
          runs={[run]}
        />
      </Route>
    </Router>,
  );
  return [...markup.matchAll(/<th[^>]*>([^<]*)<\/th>/g)].map((match) => match[1]);
}

describe("RunsTable", () => {
  it("keeps the run and its details when optional columns are hidden", () => {
    expect(
      headings(["Playbook", "Scenario", "Owner", "Status", "Started", "Duration", "Trigger"]),
    ).toEqual(["Run", "Details"]);
  });

  it("names the column that opens a run's details after what it does", () => {
    expect(headings(), "the last column shows details, it offers no other actions").toEqual([
      "Run",
      "Playbook",
      "Scenario",
      "Status",
      "Started",
      "Duration",
      "Trigger",
      "Owner",
      "Details",
    ]);
  });
});
