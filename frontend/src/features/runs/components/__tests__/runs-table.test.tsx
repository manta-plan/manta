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

/** The table's markup with `runs` as its rows. */
function table(runs: RunListItem[]) {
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
  return [...table([run]).matchAll(/<th[^>]*>([^<]*)<\/th>/g)].map((match) => match[1]);
}

/** The text of the link that opens the run of the table's only row. */
function linkText(markup: string) {
  return /<a[^>]*href="\/project\/p1\/run\/r1"[^>]*>([^<]*)<\/a>/.exec(markup)?.[1];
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

  it("names a run by the name the user gave it, with a pencil to rename it", () => {
    const markup = table([run]);

    expect(linkText(markup)).toBe("Base run");
    expect(markup).toContain('aria-label="Rename Base run"');
    expect(markup, "the row's other controls name the run the same way").toContain(
      'aria-label="Expand details for Base run"',
    );
    expect(markup, "the playbook still shows under the name").toContain("<span>dispatch</span>");
  });

  it("names a run that was never renamed by its playbook, as before runs had names", () => {
    const markup = table([{ ...run, name: null }]);

    expect(linkText(markup)).toBe("dispatch");
    expect(markup).toContain('aria-label="Rename dispatch"');
  });
});
