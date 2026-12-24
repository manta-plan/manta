// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { Route, Router } from "wouter";
import type { RunListItem } from "../../types";
import { RunsTable } from "../runs-table";

vi.mock("../../../project/store/project-store", () => ({
  useProjectStore: (select: (state: unknown) => unknown) =>
    select({
      record: {
        handle: { project: "p1" },
        info: {
          id: "model",
          revisions: [
            { kind: "result", id: "final", name: "base/dispatch-11223344", label: "Dispatch" },
          ],
        },
      },
      switchingScenario: null,
    }),
}));

const run: RunListItem = {
  id: "11223344-0000-4000-8000-000000000000",
  storeUrl: "s3://manta/p1/model",
  resultRevision: "final",
  name: "Base run",
  playbook: "dispatch",
  status: "COMPLETED",
  startedAt: "2026-12-09T10:00:00Z",
  scenario: null,
  durationSeconds: 60,
  trigger: "Manual",
  owner: "someone",
};

function renderTable(item: RunListItem, hidden: string[] = []) {
  return renderToStaticMarkup(
    <Router ssrPath="/project/p1/run">
      <Route path="/project/:projectId/:tab?/:detailId?">
        <RunsTable
          hidden={hidden}
          expandedRunId={null}
          expandedRuns={{}}
          onRefreshRunDetails={() => {}}
          onToggleRunDetails={() => {}}
          runs={[item]}
        />
      </Route>
    </Router>,
  );
}

function headings(hidden: string[] = []) {
  return [...renderTable(run, hidden).matchAll(/<th[^>]*>([^<]*)<\/th>/g)].map((match) => match[1]);
}

describe("RunsTable", () => {
  it("keeps the run and its details when optional columns are hidden", () => {
    const hidden = ["Playbook", "Scenario", "Owner", "Status", "Started", "Duration", "Trigger"];
    expect(headings(hidden)).toEqual(["Run", "Details"]);
    const html = renderTable(run, hidden);
    expect(html).toContain('aria-label="Open run 11223344"');
    expect(html).toContain('aria-label="Inspect results for run 11223344"');
  });

  it("offers Inspect for the published result of a completed run", () => {
    const markup = renderTable(run);
    expect(markup).toContain('aria-label="Inspect results for run 11223344"');
    expect(markup).not.toContain("Results unavailable");
  });

  it("explains why a completed run has no Inspect button", () => {
    const markup = renderTable({ ...run, resultRevision: "missing" });
    expect(markup).toContain("Results unavailable in this record");
    expect(markup).not.toContain("Inspect results");
  });

  it("shows neither an action nor a warning while a run is in progress", () => {
    const markup = renderTable({ ...run, status: "RUNNING" });
    expect(markup).not.toContain("Inspect results");
    expect(markup).not.toContain("Results unavailable");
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
