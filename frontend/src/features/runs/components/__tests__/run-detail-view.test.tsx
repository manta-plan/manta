// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { Router } from "wouter";
import type { RunDraft, RunListItem } from "../../types";
import { useSelectedRun } from "../../use-selected-run";
import { RunDetailView, ScenarioRow } from "../run-detail-view";

vi.mock("../../use-selected-run", () => ({ useSelectedRun: vi.fn() }));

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

const draft: RunDraft = {
  id: "draft-1",
  projectId: "p1",
  playbook: "dispatch",
  dataRecord: { name: "model", revision_uuid: "rev-1" },
  scenarioId: null,
  scenarioLabel: null,
  inputs: {},
  settings: {},
  createdAt: "2026-12-09T10:00:00Z",
};

/** The markup of the run page for what the URL's run is found to be. */
function runPage(selected: ReturnType<typeof useSelectedRun>) {
  vi.mocked(useSelectedRun).mockReturnValue(selected);
  return renderToStaticMarkup(
    <Router ssrPath="/project/p1/run/r1">
      <RunDetailView projectId="p1" runId="r1" />
    </Router>,
  );
}

/** The text of the page's heading. */
function heading(markup: string) {
  return /<h1[^>]*>([^<]*)<\/h1>/.exec(markup)?.[1];
}

/** The text of `html`, without its markup. */
function text(html: string) {
  return html
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

describe("ScenarioRow", () => {
  it("shows the scenario a run started from", () => {
    expect(text(renderToStaticMarkup(<ScenarioRow scenario="High cost #4" />))).toBe(
      "Scenario High cost #4",
    );
  });

  it("says why a run has no scenario, instead of a bare Not recorded", () => {
    const shown = text(renderToStaticMarkup(<ScenarioRow scenario={null} />));

    expect(shown).toBe(
      "Scenario Not found Its data record no longer has the scenario this run started from.",
    );
    expect(shown, "the old wording read as a missing feature").not.toContain("Not recorded");
  });
});

describe("the run page's copy buttons", () => {
  /** The markup of the page of `run` with `status`. */
  function pageOf(status: string) {
    return runPage({ kind: "run", run: { ...run, status }, detail: null });
  }

  it("offer to re-run or duplicate a failed run, by the name the user gave it", () => {
    const markup = pageOf("FAILED");

    expect(markup).toContain('aria-label="Re-run Base run"');
    expect(markup).toContain('aria-label="Duplicate Base run"');
  });

  it("offer only to duplicate a completed run", () => {
    const markup = pageOf("COMPLETED");

    expect(markup).toContain('aria-label="Duplicate Base run"');
    expect(markup, "a completed run has a result").not.toContain("Re-run");
  });

  it("offer no copy of a run that is still running", () => {
    const markup = pageOf("RUNNING");

    expect(markup).toContain('aria-label="Cancel Base run"');
    expect(markup, "a running run is cancelled, not run again").not.toMatch(/Re-run|Duplicate/);
  });
});

describe("the run page's title", () => {
  it("is the name the user gave the run, with a pencil to rename it", () => {
    const markup = runPage({ kind: "run", run, detail: null });

    expect(heading(markup)).toBe("Base run");
    expect(markup).toContain('aria-label="Rename Base run"');
    expect(
      text(markup),
      "the playbook keeps its own field: the title no longer names it",
    ).toContain("Playbook dispatch");
  });

  it("is the playbook for a run that was never renamed, as before runs had names", () => {
    const markup = runPage({ kind: "run", run: { ...run, name: null }, detail: null });

    expect(heading(markup)).toBe("dispatch");
    expect(markup).toContain('aria-label="Rename dispatch"');
  });

  it("is the playbook for a draft, which has no name to change", () => {
    const markup = runPage({ kind: "draft", draft });

    expect(heading(markup)).toBe("dispatch");
    expect(markup, "only a started run can be renamed").not.toContain("Rename");
  });
});
