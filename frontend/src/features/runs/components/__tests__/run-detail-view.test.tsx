// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Router } from "wouter";
import { useProjectStore } from "../../../project/store/project-store";
import type { LoadedRecord, ProjectState } from "../../../project/store/types";
import { useRunsStore, type RunsState } from "../../store/runs-store";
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

describe("the draft page", () => {
  const initialRuns = { ...useRunsStore.getInitialState() };
  const initialProject = { ...useProjectStore.getInitialState() };
  const library = [{ id: "dispatch", name: "Rolling dispatch", description: "", steps: [] }];

  afterEach(() => {
    Object.assign(useRunsStore.getInitialState(), initialRuns);
    Object.assign(useProjectStore.getInitialState(), initialProject);
  });

  /** A loaded record of the project with one scenario per name of `scenarios`. */
  function recordOf(id: string, scenarios: string[]) {
    return {
      handle: { project: "p1", store: id, withRevision: () => null },
      info: {
        id,
        revisions: scenarios.map((name) => ({
          name,
          id: `rev-${name}`,
          parent: null,
          kind: "scenario",
          label: `Label of ${name}`,
        })),
      },
    } as unknown as LoadedRecord;
  }

  /**
   * The markup of the page of `item`. A render on the server reads the initial state of a store,
   * so the state to show is written into it until the test ends.
   */
  function draftPage(
    item: Partial<RunDraft> = {},
    runs: Partial<RunsState> = {},
    projectState: Partial<ProjectState> = { record: recordOf("model", ["base"]) },
  ) {
    Object.assign(useRunsStore.getInitialState(), {
      playbooks: library,
      playbooksStatus: "ready",
      ...runs,
    });
    Object.assign(useProjectStore.getInitialState(), projectState);
    return runPage({ kind: "draft", draft: { ...draft, ...item } });
  }

  /** The opening tag of the select with this label. */
  function select(markup: string, label: string) {
    return new RegExp(`<button[^>]*aria-label="${label}"[^>]*>`).exec(markup)?.[0];
  }

  /** Whether the select with this label is disabled. */
  function isOff(markup: string, label: string) {
    return select(markup, label)?.includes(' data-disabled=""');
  }

  it("offers to change the scenario and playbook, which a started run does not", () => {
    const page = draftPage({ scenarioId: "base", scenarioLabel: "Base" });

    expect(select(page, "Scenario")).toContain('title="Label of base"');
    expect(select(page, "Playbook")).toContain('title="Rolling dispatch"');
    expect([isOff(page, "Scenario"), isOff(page, "Playbook")]).toEqual([false, false]);

    const started = runPage({ kind: "run", run, detail: null });
    expect(select(started, "Scenario"), "a started run cannot change").toBeUndefined();
    expect(select(started, "Playbook")).toBeUndefined();
  });

  it("names the state of a draft without a scenario, and of one whose scenario is gone", () => {
    expect(select(draftPage(), "Scenario")).toContain('title="None (base model)"');

    const gone = draftPage({ scenarioId: "gone", scenarioLabel: "High cost" });
    expect(select(gone, "Scenario")).toContain('title="High cost"');
    expect(text(gone)).toContain("The data record no longer has this scenario. Pick another one.");
  });

  it("says that a scenario of another data record moves the draft there", () => {
    const page = draftPage({ scenarioId: "base", scenarioLabel: "Old base" }, undefined, {
      record: recordOf("new-model", ["base"]),
    });

    expect(select(page, "Scenario"), "the same name is another scenario there").toContain(
      'title="Old base"',
    );
    expect(text(page)).toContain("Picking a scenario moves it to new-model.");
  });

  it.each([
    ["loading", { record: null }, "Loading the project&#x27;s data record..."],
    ["not loaded", { record: null, recordError: "Store unreachable" }, "Store unreachable"],
    ["empty", { record: recordOf("model", []) }, "The data record has no scenarios to pick."],
  ])("turns the scenario off while the data record is %s", (_label, projectState, note) => {
    const page = draftPage({}, {}, projectState);

    expect(isOff(page, "Scenario")).toBe(true);
    expect(text(page)).toContain(note);
  });

  it("says when the playbooks are loading, failed, empty or without the draft's own", () => {
    expect(text(draftPage({}, { playbooksStatus: "loading" }))).toContain("Loading playbooks...");
    expect(text(draftPage({}, { playbooksStatus: "error", playbooksError: "Offline" }))).toContain(
      "Offline Retry",
    );
    expect(text(draftPage({}, { playbooks: [] }))).toContain("The library has no playbooks");

    const gone = draftPage({ playbook: "gone" });
    expect(select(gone, "Playbook")).toContain('title="gone"');
    expect(text(gone)).toContain("The library no longer has this playbook. Pick another one.");
  });

  it.each([
    ["it is starting", { startingDraftId: "r1" }],
    ["its re-run is under way", { rerun: { draftId: "r1" } }],
  ])("turns both selectors off while %s", (_label, state) => {
    const page = draftPage({}, state);

    expect(isOff(page, "Scenario")).toBe(true);
    expect(isOff(page, "Playbook")).toBe(true);
  });

  it.each([
    ["a re-run is under way", { rerun: { draftId: null } }, "A run is starting."],
    ["another draft is starting", { startingDraftId: "draft-9" }, "A run is starting."],
    [
      "its playbook is being changed",
      { draftPlaybookPick: { draftId: "r1", playbook: "x", status: "loading" as const } },
      "The playbook of this draft is being changed.",
    ],
  ])("turns Start run off, and says why, while %s", (_label, state, reason) => {
    const page = draftPage({}, state);
    const id = /<span class="sr-only" id="([^"]+)">/.exec(page)?.[1];

    expect(page).toMatch(new RegExp(`<button aria-describedby="${id}"[^>]*disabled=""`));
    expect(text(page)).toContain(`Start run ${reason}`);
  });
});

describe("the submitted run configuration", () => {
  it("shows false, zero, lists and nested step settings from the run", () => {
    const page = text(
      runPage({
        kind: "run",
        run,
        detail: {
          uuid: run.id,
          project_uuid: "p1",
          name: run.name,
          playbook: run.playbook,
          status: run.status,
          created_at: run.startedAt,
          start_time: null,
          end_time: null,
          data_record: { store_url: run.storeUrl, revision_uuid: "rev" },
          scenario: null,
          number: null,
          result_revision_uuid: null,
          inputs: { years: [2030, 2040], enabled: false, limit: 0 },
          settings: { "plan/solve": { threads: 2 } },
        },
      }),
    );
    expect(page).toContain("Inputs years [ 2030, 2040 ] enabled false limit 0");
    expect(page).toContain("Playbook settings plan/solve { &quot;threads&quot;: 2 }");
  });

  it("does not claim no values were given while the detail is loading", () => {
    const page = text(runPage({ kind: "run", run, detail: null }));
    expect(page).toContain("Loading inputs and settings");
    expect(page).not.toContain("None supplied");
  });
});
