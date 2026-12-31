// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Route, Router } from "wouter";
import type { RunListItem } from "../../types";
import { RunColumnPicker, RunsTable } from "../runs-table";
import { useStoredHeaders } from "../../../level/table/use-hidden-columns";

vi.mock("@base-ui/react/popover", () => {
  const content = ({ children }: { children: ReactNode }) => children;
  return {
    Popover: {
      Root: content,
      Trigger: "button",
      Portal: content,
      Positioner: content,
      Popup: content,
    },
  };
});

vi.mock("../../playbook-name", () => ({ usePlaybookName: () => () => "Rolling dispatch" }));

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

/** The table's markup with `item` as its only row and the `hidden` columns left out. */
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

/** The text of the link that opens the run of the table's only row. */
function linkText(markup: string) {
  const link = new RegExp(`<a[^>]*href="/project/p1/run/${run.id}"[^>]*>([^<]*)</a>`);
  return link.exec(markup)?.[1];
}

function headings(hidden: string[] = []) {
  return [...renderTable(run, hidden).matchAll(/<th\b[^>]*>(?:<span[^>]*>)?([^<]*)/g)].map(
    (match) => match[1],
  );
}

describe("RunColumnPicker", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("keeps Run and Details checked and restores column choices across mounts", () => {
    const stored = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => stored.get(key) ?? null,
      setItem: (key: string, value: string) => stored.set(key, value),
    });
    let save: (next: string[]) => void;
    function Picker() {
      const [hidden, onChange] = useStoredHeaders("runs-table-hidden-columns");
      save = onChange;
      return <RunColumnPicker hidden={hidden} onChange={onChange} />;
    }
    const all = renderToStaticMarkup(<Picker />);
    expect(all).toContain("9 of 9 shown");
    expect(all).toMatch(/<button[^>]* disabled=""[^>]*>Show all<\/button>/);
    save!([...headings(), "Unknown"]);
    const fixed = renderToStaticMarkup(<Picker />);
    expect(fixed).toContain("2 of 9 shown");
    expect(fixed).toContain("Run and Details stay visible");
    expect(fixed.match(/<input[^>]*disabled[^>]*>/g)).toHaveLength(2);
    expect(fixed.match(/<input[^>]*checked[^>]*>/g)).toHaveLength(2);
    for (const header of ["Run", "Details"]) {
      expect(fixed).toMatch(
        new RegExp(`<input[^>]*disabled[^>]*checked[^>]*><span[^>]*>${header}</span>`),
      );
    }
    expect(fixed).not.toMatch(/<button[^>]* disabled=""[^>]*>Show all<\/button>/);
  });
});

describe("RunsTable", () => {
  it("shows the playbook ID alongside its name only while the column is visible", () => {
    const html = renderTable(run);
    expect(html).toContain(">Rolling dispatch<");
    expect(html).toContain(">dispatch<");
    expect(renderTable(run, ["Playbook"])).not.toContain(">dispatch<");
  });

  it("offers the table filter only when Status is shown", () => {
    expect(renderTable(run)).toContain('aria-label="Filter Status"');
    expect(renderTable(run)).toContain("Select none");
    expect(renderTable(run, ["Status"])).not.toContain('aria-label="Filter Status"');
  });

  it("keeps the run and its details when optional columns are hidden", () => {
    const hidden = ["Playbook", "Scenario", "Owner", "Status", "Started", "Duration", "Trigger"];
    expect(headings(hidden)).toEqual(["Run", "Details"]);
    const html = renderTable(run, hidden);
    expect(html).toContain('aria-label="Open run Base run (11223344)"');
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

  it("offers to duplicate a completed run, and to re-run one that failed", () => {
    expect(renderTable(run)).toContain('aria-label="Duplicate Base run"');
    expect(renderTable(run), "a completed run has a result").not.toContain("Re-run");
    expect(renderTable({ ...run, status: "FAILED" })).toContain('aria-label="Re-run Base run"');
  });

  it("offers no copy of a run that has not finished", () => {
    const markup = renderTable({ ...run, status: "RUNNING" });

    expect(markup).toContain('aria-label="Cancel Base run"');
    expect(markup, "a running run is cancelled, not run again").not.toMatch(/Re-run|Duplicate/);
  });

  it("names a run by the name the user gave it, with a pencil to rename it", () => {
    const markup = renderTable(run);

    expect(linkText(markup)).toBe("Base run");
    expect(markup).toContain('aria-label="Rename Base run"');
    expect(markup, "the row's other controls name the run the same way").toContain(
      'aria-label="Expand details for Base run"',
    );
    expect(markup, "the Playbook column names the playbook, not the run").toContain(
      ">Rolling dispatch<",
    );
  });

  it("names a run that was never renamed by its playbook, as before runs had names", () => {
    const markup = renderTable({ ...run, name: null });

    expect(linkText(markup)).toBe("Rolling dispatch");
    expect(markup).toContain('aria-label="Rename Rolling dispatch"');
  });
});
