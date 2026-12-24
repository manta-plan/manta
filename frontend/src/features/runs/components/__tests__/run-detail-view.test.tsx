// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it } from "vitest";
import { Route, Router } from "wouter";
import { useRunsStore } from "../../store/runs-store";
import type { RunListItem } from "../../types";
import { RunDetailView, ScenarioRow } from "../run-detail-view";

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

describe("RunDetailView", () => {
  const initialState = { ...useRunsStore.getInitialState() };
  const run: RunListItem = {
    id: "r1",
    storeUrl: "s3://manta/p1/model",
    resultRevision: null,
    name: "dispatch",
    playbook: "dispatch",
    status: "FAILED",
    startedAt: "2026-12-09T10:00:00Z",
    scenario: null,
    durationSeconds: 60,
    trigger: "Manual",
    owner: "someone",
  };

  /**
   * The markup of the page of the one run `listed`. A render on the server reads the store's
   * initial state, which no `setState` changes, so the run is written into that object until
   * the test ends.
   */
  function page(listed: RunListItem) {
    Object.assign(useRunsStore.getInitialState(), { projectId: "p1", runs: [listed] });

    return renderToStaticMarkup(
      <Router ssrPath="/project/p1/run/r1">
        <Route path="/project/:projectId/:tab?/:detailId?">
          <RunDetailView projectId="p1" runId="r1" />
        </Route>
      </Router>,
    );
  }

  afterEach(() => {
    Object.assign(useRunsStore.getInitialState(), initialState);
  });

  it("offers to re-run or duplicate a failed run in its header", () => {
    const markup = page(run);

    expect(markup).toContain('aria-label="Re-run dispatch"');
    expect(markup).toContain('aria-label="Duplicate dispatch"');
  });

  it("offers only to duplicate a completed run", () => {
    const markup = page({ ...run, status: "COMPLETED" });

    expect(markup).toContain('aria-label="Duplicate dispatch"');
    expect(markup, "a completed run has a result").not.toContain("Re-run");
  });

  it("offers no copy of a run that is still running", () => {
    const markup = page({ ...run, status: "RUNNING" });

    expect(markup).toContain('aria-label="Cancel dispatch"');
    expect(markup, "a running run is cancelled, not run again").not.toMatch(/Re-run|Duplicate/);
  });
});
