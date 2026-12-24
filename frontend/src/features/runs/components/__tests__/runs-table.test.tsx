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

function renderTable(item: RunListItem) {
  return renderToStaticMarkup(
    <Router ssrPath="/project/p1/run">
      <Route path="/project/:projectId/:tab?/:detailId?">
        <RunsTable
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

describe("RunsTable", () => {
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
    const headings = [...renderTable(run).matchAll(/<th[^>]*>([^<]*)<\/th>/g)].map(
      (match) => match[1],
    );
    expect(headings, "the last column shows details, it offers no other actions").toEqual([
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
    expect(renderTable(run)).toContain('aria-label="Duplicate dispatch"');
    expect(renderTable(run), "a completed run has a result").not.toContain("Re-run");
    expect(renderTable({ ...run, status: "FAILED" })).toContain('aria-label="Re-run dispatch"');
  });

  it("offers no copy of a run that has not finished", () => {
    const markup = renderTable({ ...run, status: "RUNNING" });

    expect(markup).toContain('aria-label="Cancel dispatch"');
    expect(markup, "a running run is cancelled, not run again").not.toMatch(/Re-run|Duplicate/);
  });
});
