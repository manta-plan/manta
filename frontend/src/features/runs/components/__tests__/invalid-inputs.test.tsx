// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { Route, Router } from "wouter";
import {
  checked,
  playbook,
  runDraft,
  validAnswer,
} from "../../../playbook-config/__fixtures__/playbook";
import { RecordHandle } from "../../../project/lib/record-server/handle";
import { useProjectStore } from "../../../project/store/project-store";
import { newRunCheckKey, useRunsStore, type RunsState } from "../../store/runs-store";
import type { DraftCheck, RunListItem } from "../../types";
import { useSelectedRun, type SelectedRun } from "../../use-selected-run";
import { NewRunDrawer } from "../new-run-drawer";
import { RunDetailView } from "../run-detail-view";

vi.mock("../../use-selected-run", () => ({ useSelectedRun: vi.fn() }));

const refused = { ...validAnswer, valid: false, skipped_steps: null };
const draft = runDraft({ projectId: "p1" });

/** Sets the initial state of the store, which is what a server render reads. */
function setInitialRunsState(state: Partial<RunsState> = {}) {
  Object.assign(useRunsStore.getInitialState(), {
    playbookDetails: { [playbook.id]: playbook },
    ...state,
  });
}

function renderDetail(selected: SelectedRun, runId: string): string {
  vi.mocked(useSelectedRun).mockReturnValue(selected);

  return renderToStaticMarkup(
    <Router ssrPath={`/project/p1/run/${runId}`}>
      <RunDetailView projectId="p1" runId={runId} />
    </Router>,
  );
}

function renderDraft(check: DraftCheck): string {
  setInitialRunsState({ draftChecks: { [draft.id]: check } });

  return renderDetail({ kind: "draft", draft }, draft.id);
}

describe("NewRunDrawer", () => {
  it.each<[string, DraftCheck | null, boolean]>([
    ["before the first check", null, false],
    ["after an edit", { ...checked, state: "outdated" }, false],
    ["during a check", { ...checked, state: "checking" }, false],
    ["with valid inputs", checked, true],
    ["when the check failed", { state: "failed", error: "No", answer: null }, true],
  ])("offers Create Run only for checked inputs: %s", (_case, check, isOffered) => {
    Object.assign(useProjectStore.getInitialState(), {
      record: {
        info: {
          id: "ac-dc-meshed",
          revisions: [{ id: "rev-1", name: "base", label: "Base case", kind: "scenario" }],
          defaultScenario: "base",
        },
        handle: new RecordHandle("p1", "ac-dc-meshed", "rev-1", new Map()),
      },
    });
    setInitialRunsState({
      selectedPlaybook: playbook.id,
      draftChecks: check === null ? {} : { [newRunCheckKey]: check },
    });

    const markup = renderToStaticMarkup(
      <Router ssrPath="/project/p1/run">
        <Route path="/project/:projectId/:tab?">
          <NewRunDrawer onOpenChange={() => {}} open />
        </Route>
      </Router>,
    );
    const submit = markup.match(/<button[^>]*type="submit"[^>]*>/)?.[0];

    expect(submit).toBeDefined();
    expect(/ disabled=""/.test(submit ?? "")).toBe(!isOffered);
  });
});

describe("RunDetailView", () => {
  it("shows a draft in the columns of a started run", () => {
    const markup = renderDraft(checked);
    const labels = [...markup.matchAll(/<dt[^>]*>([^<]*)<\/dt>/g)].map((match) => match[1]);

    expect(labels).toEqual(["Status", "Started", "Scenario", "Playbook", "Run ID"]);
    expect(markup).toContain(">Base case</dd>");
    expect(markup).toContain("Draft - Not Started</span>");
    expect(markup).toContain("Ready to start.");
    expect(markup.split("Planned Flow</h2>")[1]).toContain(playbook.description);
  });

  it.each([
    ["shows", []],
    ["hides", Object.keys(playbook.inputs)],
  ])("%s the inputs of a draft that skips %j", (verb, skipped_inputs) => {
    const markup = renderDraft({ ...checked, answer: { ...validAnswer, skipped_inputs } });

    expect(markup.includes("mt-3 border-t pt-3")).toBe(verb === "shows");
  });

  it("explains the status of a queued run in a row under its columns", () => {
    Object.assign(useProjectStore.getInitialState(), { record: null });
    setInitialRunsState();
    const run = {
      id: "1a2b3c4d-0000-4000-8000-000000000000",
      playbook: playbook.id,
      status: "SCHEDULED",
      startedAt: "2026-11-01T10:00:00Z",
      scenario: "base",
      storeUrl: "",
      resultRevision: null,
    } as RunListItem;

    const markup = renderDetail({ kind: "run", run, detail: null }, run.id);

    expect(markup.split("</dl>")[1]).toContain("Waiting for a free slot.");
  });

  it.each<[string, DraftCheck, boolean]>([
    ["valid inputs", checked, true],
    ["an invalid input", { ...checked, answer: refused }, false],
    ["a failed first check", { state: "failed", error: "No", answer: null }, false],
  ])(
    "shows the flow and the open settings of a draft only with a plan: %s",
    (_case, check, hasFlow) => {
      Object.assign(useProjectStore.getInitialState(), { configuringRunNodeId: "cluster" });

      const markup = renderDraft(check);

      expect(markup.includes("Planned Flow</h2>")).toBe(hasFlow);
      expect(markup.includes("once its inputs are valid")).toBe(!hasFlow);
      expect(markup.includes("Block settings"), "the open settings hide with the flow").toBe(
        hasFlow,
      );
    },
  );
});
