// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Route, Router } from "wouter";
import fixture from "../../../playbook-config/__fixtures__/playbook-detail.json";
import type {
  PlaybookDetail,
  ValidatePlaybookConfigResponse,
} from "../../../../utils/playbookTypes";
import type { StoreRevisions } from "../../../project/lib/record-server/api";
import type { GetRunResponse } from "../../types";

vi.mock("../../api", () => ({
  cancelRun: vi.fn(),
  createRun: vi.fn(),
  getProjectRun: vi.fn(),
  getRun: vi.fn(),
  getRunLogs: vi.fn(),
  getRunSteps: vi.fn(),
  getRunSummary: vi.fn(),
  listRuns: vi.fn(),
  publishRunResults: vi.fn(),
}));
vi.mock("../../../project/lib/record-server/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../project/lib/record-server/api")>()),
  listRevisions: vi.fn(),
}));
vi.mock("../../../playbooks/api", () => ({
  getPlaybook: vi.fn(),
  listPlaybooks: vi.fn(),
  validatePlaybookConfig: vi.fn(),
}));

import * as runsApi from "../../api";
import * as playbooksApi from "../../../playbooks/api";
import * as recordApi from "../../../project/lib/record-server/api";
import { copyRun } from "../../copy-run";
import { getDraftStartError, useRunsStore, type RunsState } from "../../store/runs-store";
import { CopyRunError, RerunButton } from "../rerun-button";

const playbook = fixture as unknown as PlaybookDetail;
const project = "project-1";
const failedRun: GetRunResponse = {
  uuid: "a",
  project_uuid: project,
  name: null,
  playbook: playbook.id,
  status: "FAILED",
  created_at: "2026-11-01T10:00:00Z",
  start_time: "2026-11-01T10:00:05Z",
  end_time: "2026-11-01T10:02:10Z",
  data_record: { store_url: "s3://manta/project-1/ac-dc-meshed", revision_uuid: "rev-1" },
  scenario: "scenario-a",
  number: 1,
  result_revision_uuid: null,
  inputs: {},
  settings: {
    cluster: { name: "seg_730", segments: 730 },
    expansion_overnight: { aggregation: { snapshot: "seg_730" } },
    expansion_myopic: { aggregation: { snapshot: "seg_730" } },
    dispatch: {
      optimize_config: { horizon_hours: 168, overlap_hours: 24 },
      preparation: { load_shedding: {} },
    },
  },
};
const validPlan: ValidatePlaybookConfigResponse = {
  valid: true,
  issues: [],
  skipped_steps: [["expansion_myopic"]],
  resolved_settings: {},
  resolved_select: {},
};
const initialState = { ...useRunsStore.getInitialState() };

/**
 * Has a static render read `state`. A render on the server reads the store's initial state,
 * which no `setState` changes, so `state` is written into that object until the test ends.
 */
function renderWith(state: Partial<RunsState>) {
  Object.assign(useRunsStore.getInitialState(), state);
}

/** The markup of the button of a run with `status`, in a project's Run tab. */
function button(status: string, scenario: string | null = "scenario-a") {
  return renderToStaticMarkup(
    <Router ssrPath="/project/project-1/run">
      <Route path="/project/:projectId/:tab?/:detailId?">
        <RerunButton
          playbook={playbook.id}
          runId="a"
          runName="Run #4 · Dispatch"
          scenario={scenario}
          status={status}
        />
      </Route>
    </Router>,
  );
}

beforeEach(() => {
  vi.resetAllMocks();
  useRunsStore.setState(
    { ...initialState, projectId: project, playbookDetails: { [playbook.id]: playbook } },
    true,
  );
  vi.mocked(runsApi.getRun).mockResolvedValue(failedRun);
  vi.mocked(runsApi.getRunSummary).mockResolvedValue({ total: 0, statuses: {} });
  vi.mocked(runsApi.publishRunResults).mockResolvedValue({ results: [] });
  vi.mocked(runsApi.listRuns).mockResolvedValue({
    items: [],
    total: 0,
    limit: 10,
    offset: 0,
    summary: { total: 0, statuses: {} },
  });
  vi.mocked(recordApi.listRevisions).mockResolvedValue({
    store: "ac-dc-meshed",
    revisions: [],
    references: [{ name: "scenario-a", kind: "scenario", revision: "rev-2" }],
  } as unknown as StoreRevisions);
});

afterEach(() => {
  Object.assign(useRunsStore.getInitialState(), initialState);
});

describe("RerunButton", () => {
  it.each(["RUNNING", "SCHEDULED", "PENDING", "CANCELLING"])(
    "shows nothing for a run that is %s",
    (status) => {
      expect(button(status), "a run that has not finished is stopped, not run again").toBe("");
    },
  );

  it.each(["FAILED", "TIMED_OUT", "CRASHED", "CANCELLED"])(
    "offers to re-run or duplicate a run that is %s",
    (status) => {
      const html = button(status);

      expect(html).toContain("Re-run</button>");
      expect(html).toContain("Duplicate</button>");
      expect(html).toContain('aria-label="Re-run Run #4 · Dispatch"');
      expect(html).toContain('aria-label="Duplicate Run #4 · Dispatch"');
      expect(html, "a playbook the library has can be run").not.toContain(' disabled=""');
    },
  );

  it("offers only to duplicate a completed run", () => {
    const html = button("COMPLETED");

    expect(html).toContain("Duplicate</button>");
    expect(html, "a run with a result has nothing to run again as it is").not.toContain("Re-run");
  });

  it("says that a re-run uses the scenario as it is now", () => {
    expect(button("FAILED")).toContain("It runs on the scenario as it is now");
    expect(
      button("FAILED", null),
      "a run without a scenario starts from its own revision",
    ).toContain("on the revision this run started from");
  });

  it("is off, and says why, when the library no longer has the playbook", () => {
    renderWith({ missingPlaybooks: { [playbook.id]: true } });

    const html = button("FAILED");
    const reason = `The library no longer has the playbook ${playbook.id}, so this run cannot be run again.`;
    const reasonId = /<span class="sr-only" id="([^"]+)">/.exec(html)?.[1];

    expect(html.match(/ disabled=""/g), "both Re-run and Duplicate are off").toHaveLength(2);
    expect(html).toContain(`title="${reason}"`);
    expect(html).toContain(`>${reason}</span>`);
    expect(reasonId, "the reason is an element the buttons can point to").toBeDefined();
    expect(
      html.match(new RegExp(`aria-describedby="${reasonId}"`, "g")),
      "each button is described by the reason",
    ).toHaveLength(2);
  });
});

describe("RerunButton while a run is starting", () => {
  const reason = "A run is starting. You can start another one once it has started.";

  it.each([
    ["another re-run is under way", { rerun: { draftId: null } }],
    ["a draft is starting", { startingDraftId: "draft-1" }],
  ])("is off, and says why, while %s", (_label, state) => {
    renderWith(state);

    const html = button("FAILED");
    const [rerunTag, duplicateTag] = html.match(/<button[^>]*>/g) ?? [];
    const reasonId = /<span class="sr-only" id="([^"]+)">/.exec(html)?.[1];

    expect(rerunTag).toContain(' disabled=""');
    expect(rerunTag).toContain(`title="${reason}"`);
    expect(rerunTag).toContain(`aria-describedby="${reasonId}"`);
    expect(html).toContain(`>${reason}</span>`);
    expect(duplicateTag, "a duplicate starts nothing").not.toContain(' disabled=""');
    expect(duplicateTag, "the reason is not about Duplicate").not.toContain("aria-describedby");
  });

  it("gives a completed run no reason for the Re-run it does not have", () => {
    renderWith({ rerun: { draftId: null } });

    expect(button("COMPLETED")).not.toContain(reason);
  });
});

describe("copyRun, one run at a time", () => {
  const created = { uuid: "run-2", project_uuid: project, created_at: "2026-11-02T10:00:00Z" };

  beforeEach(() => {
    vi.mocked(playbooksApi.validatePlaybookConfig).mockResolvedValue(validPlan);
    vi.mocked(runsApi.createRun).mockResolvedValue(created);
  });

  it("refuses a second re-run from the click on, and makes no draft for it", async () => {
    const first = copyRun("a", null, "rerun");

    expect(await copyRun("b", null, "rerun")).toBeNull();
    expect(await first).toBe("run-2");

    expect(runsApi.createRun).toHaveBeenCalledTimes(1);
    expect(useRunsStore.getState().drafts, "the refused re-run leaves nothing").toEqual([]);
    expect(await copyRun("b", null, "rerun"), "the next one is free to start").toBe("run-2");
  });

  it("refuses a re-run while a draft is starting", async () => {
    useRunsStore.setState({ startingDraftId: "draft-1" });

    expect(await copyRun("a", null, "rerun")).toBeNull();

    expect(runsApi.getRun).not.toHaveBeenCalled();
    expect(useRunsStore.getState().drafts).toEqual([]);
  });

  it("duplicates a run during a re-run", async () => {
    useRunsStore.setState({ rerun: { draftId: null } });

    expect(await copyRun("a", null, "duplicate")).toMatch(/^draft-/);
    expect(useRunsStore.getState().rerun, "the re-run is still under way").not.toBeNull();
  });

  it.each([
    ["the run started", () => {}],
    ["the copy failed", () => vi.mocked(runsApi.getRun).mockRejectedValue(new Error("down"))],
    [
      "the check refused the draft",
      () =>
        vi
          .mocked(playbooksApi.validatePlaybookConfig)
          .mockResolvedValue({ ...validPlan, valid: false }),
    ],
    [
      "the backend refused the run",
      () => vi.mocked(runsApi.createRun).mockRejectedValue(new Error("limit")),
    ],
    [
      "the project changed",
      () =>
        vi.mocked(runsApi.getRun).mockImplementation(async () => {
          await Promise.resolve();
          useRunsStore.getState().openProject("project-2");
          return failedRun;
        }),
    ],
  ])("can re-run again once %s", async (_label, arrange) => {
    arrange();

    const pending = copyRun("a", null, "rerun");
    expect(useRunsStore.getState().rerun, "it is under way from the click").not.toBeNull();
    await pending;

    expect(useRunsStore.getState().rerun).toBeNull();
    expect(useRunsStore.getState().startingDraftId).toBeNull();
  });
});

describe("copyRun when the project changes", () => {
  it.each([
    ["leaving", ["project-2"]],
    ["leaving and returning", ["project-2", project]],
  ])("starts nothing after %s while the draft is planned", async (_label, opened) => {
    let answer: (value: ValidatePlaybookConfigResponse) => void = () => {};
    vi.mocked(playbooksApi.validatePlaybookConfig).mockReturnValueOnce(
      new Promise((resolve) => (answer = resolve)),
    );

    const rerun = copyRun("a", null, "rerun");
    await vi.waitFor(() => expect(playbooksApi.validatePlaybookConfig).toHaveBeenCalled());
    for (const id of opened) useRunsStore.getState().openProject(id);
    const later = { draftId: "draft-later" };
    useRunsStore.setState({ rerun: later });
    answer(validPlan);

    expect(await rerun).toBeNull();
    expect(
      playbooksApi.validatePlaybookConfig,
      "only the plan was asked for, not the check of a start",
    ).toHaveBeenCalledTimes(1);
    expect(runsApi.createRun).not.toHaveBeenCalled();
    const state = useRunsStore.getState();
    expect(state.drafts.map((draft) => draft.projectId)).toEqual([project]);
    expect(state.rerun, "the re-run left behind does not release a later one").toBe(later);
  });
});

describe("copyRun", () => {
  it("re-runs on the scenario as it is now, and opens the new run", async () => {
    vi.mocked(playbooksApi.validatePlaybookConfig).mockResolvedValue(validPlan);
    vi.mocked(runsApi.createRun).mockResolvedValue({
      uuid: "run-2",
      project_uuid: project,
      created_at: "2026-11-02T10:00:00Z",
    });

    expect(await copyRun("a", "Scenario A", "rerun")).toBe("run-2");

    expect(runsApi.createRun).toHaveBeenCalledWith(
      project,
      expect.objectContaining({
        playbook: playbook.id,
        dataRecord: { name: "ac-dc-meshed", revision_uuid: "rev-2" },
        scenario: "scenario-a",
      }),
    );
    expect(useRunsStore.getState().drafts, "a started draft is a run").toEqual([]);
  });

  it("opens the draft, with the reason, when the start is refused", async () => {
    vi.mocked(playbooksApi.validatePlaybookConfig)
      .mockResolvedValueOnce(validPlan)
      .mockResolvedValueOnce({
        ...validPlan,
        valid: false,
        issues: [
          {
            kind: "config",
            message: "is not a valid snapshot",
            step_path: ["cluster"],
            input_path: null,
            setting_path: ["name"],
          },
        ],
      });

    const opened = await copyRun("a", "Scenario A", "rerun");

    const [draft] = useRunsStore.getState().drafts;
    expect(opened, "the draft is kept, to fix and start").toBe(draft.id);
    expect(runsApi.createRun).not.toHaveBeenCalled();
    expect(
      getDraftStartError(useRunsStore.getState(), draft.id)?.issues,
      "the draft's page shows why the start was refused",
    ).toHaveLength(1);
  });

  it("opens the draft when the backend refuses the run itself", async () => {
    vi.mocked(playbooksApi.validatePlaybookConfig).mockResolvedValue(validPlan);
    vi.mocked(runsApi.createRun).mockRejectedValue(new Error("run limit reached"));

    const opened = await copyRun("a", null, "rerun");

    const [draft] = useRunsStore.getState().drafts;
    expect(opened).toBe(draft.id);
    expect(getDraftStartError(useRunsStore.getState(), draft.id)?.message).toBe(
      "Run limit reached",
    );
  });

  it("starts a re-run whose skipped step has settings a check of every step would refuse", async () => {
    vi.mocked(runsApi.getRun).mockResolvedValue({
      ...failedRun,
      settings: { ...failedRun.settings, expansion_myopic: { not_a_setting: 1 } },
    });
    vi.mocked(playbooksApi.validatePlaybookConfig).mockResolvedValue(validPlan);
    vi.mocked(runsApi.createRun).mockResolvedValue({
      uuid: "run-2",
      project_uuid: project,
      created_at: "2026-11-02T10:00:00Z",
    });

    expect(
      await copyRun("a", null, "rerun"),
      "the draft is planned before it starts, so the skipped step is left out",
    ).toBe("run-2");
  });

  it("opens a duplicate as a draft, and starts nothing", async () => {
    const opened = await copyRun("a", "Scenario A", "duplicate");

    expect(useRunsStore.getState().drafts.map((draft) => draft.id)).toEqual([opened]);
    expect(playbooksApi.validatePlaybookConfig).not.toHaveBeenCalled();
    expect(runsApi.createRun).not.toHaveBeenCalled();
  });

  it("opens nothing when the run could not be copied", async () => {
    vi.mocked(runsApi.getRun).mockRejectedValue(new Error("backend down"));

    expect(await copyRun("a", null, "rerun")).toBeNull();

    expect(playbooksApi.validatePlaybookConfig).not.toHaveBeenCalled();
    expect(useRunsStore.getState().copyError?.message).toBe("Backend down");
  });
});

describe("CopyRunError", () => {
  it("announces why the copy of a run failed, on that run only", () => {
    renderWith({ copyError: { runId: "a", message: "Backend down" } });

    expect(renderToStaticMarkup(<CopyRunError runId="a" />)).toContain(
      'role="alert">Backend down</div>',
    );
    expect(renderToStaticMarkup(<CopyRunError />)).toContain("Backend down");
    expect(renderToStaticMarkup(<CopyRunError runId="b" />), "another run's page").toBe("");
  });
});
