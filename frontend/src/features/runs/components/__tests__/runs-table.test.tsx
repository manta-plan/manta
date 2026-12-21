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

/** The table's column headings, in order. */
function headings() {
  const markup = renderToStaticMarkup(
    <Router ssrPath="/project/p1/run">
      <Route path="/project/:projectId/:tab?/:detailId?">
        <RunsTable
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
});
