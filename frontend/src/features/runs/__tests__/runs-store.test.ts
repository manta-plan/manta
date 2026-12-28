// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { beforeEach, describe, expect, it, vi } from "vitest";
import fixture from "../../playbook-config/__fixtures__/playbook-detail.json";
import type {
  PlaybookDetail,
  PlaybookIssue,
  RunInputs,
  RunSettings,
  ValidatePlaybookConfigResponse,
} from "../../../utils/playbookTypes";
import type { StoreRevisions } from "../../project/lib/record-server/api";
import type { GetRunResponse, ListRunsResponse } from "../types";

vi.mock("../api", () => ({
  cancelRun: vi.fn(),
  createRun: vi.fn(),
  getProjectRun: vi.fn(),
  getRun: vi.fn(),
  getRunLogs: vi.fn(),
  getRunSteps: vi.fn(),
  getRunSummary: vi.fn(),
  listRuns: vi.fn(),
  publishRunResults: vi.fn(),
  renameRun: vi.fn(),
}));
vi.mock("../../project/lib/record-server/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../project/lib/record-server/api")>()),
  listRevisions: vi.fn(),
}));
vi.mock("../../playbooks/api", () => ({
  getPlaybook: vi.fn(),
  listPlaybooks: vi.fn(),
  validatePlaybookConfig: vi.fn(),
}));

import { ApiError } from "../../../api/manta";
import * as runsApi from "../api";
import * as playbooksApi from "../../playbooks/api";
import * as recordApi from "../../project/lib/record-server/api";
import {
  getDraftStartError,
  runSearchMaxLength,
  runsPageSize,
  useRunsStore,
} from "../store/runs-store";

const playbook = fixture as unknown as PlaybookDetail;
const draftSettings: RunSettings = {
  cluster: { name: "seg_730", segments: 730 },
  expansion_overnight: { aggregation: { snapshot: "seg_730" } },
  expansion_myopic: { aggregation: { snapshot: "seg_730" } },
  dispatch: {
    optimize_config: { horizon_hours: 168, overlap_hours: 24 },
    preparation: { load_shedding: {} },
  },
};
const validPlan: ValidatePlaybookConfigResponse = {
  valid: true,
  issues: [],
  skipped_steps: [["expansion_myopic"]],
  resolved_settings: {},
  resolved_select: {},
};
const noPlanIssue: PlaybookIssue = {
  kind: "inputs",
  message: "is required and has no value",
  step_path: [],
  input_path: null,
  setting_path: null,
};
const project = "project-1";
const dataRecord = { name: "ac-dc-meshed", revision_uuid: "rev-1" };

function run(uuid: string, status = "COMPLETED"): GetRunResponse {
  return {
    uuid,
    project_uuid: project,
    name: null,
    playbook: playbook.id,
    status,
    created_at: "2026-11-01T10:00:00Z",
    start_time: "2026-11-01T10:00:05Z",
    end_time: "2026-11-01T10:02:10Z",
    data_record: { store_url: "s3://manta/project-1/ac-dc-meshed", revision_uuid: "rev-1" },
    scenario: "base",
    number: 1,
    result_revision_uuid: null,
    inputs: {},
    settings: {},
  };
}

function page(
  items: GetRunResponse[],
  overrides: Partial<ListRunsResponse> = {},
): ListRunsResponse {
  return {
    items,
    total: items.length,
    limit: runsPageSize,
    offset: 0,
    summary: { total: items.length, statuses: { COMPLETED: items.length } },
    ...overrides,
  };
}

const initialState = useRunsStore.getState();

function storeRevisions(scenario: string, revision: string): StoreRevisions {
  return {
    store: dataRecord.name,
    revisions: [],
    references: [{ name: scenario, kind: "scenario", revision }],
  } as unknown as StoreRevisions;
}

function newDraft(settings = draftSettings, inputs: RunInputs = {}) {
  return useRunsStore.getState().createDraft({
    projectId: project,
    playbook: playbook.id,
    dataRecord,
    scenarioId: "scenario-a",
    scenarioLabel: "Scenario A",
    inputs,
    settings,
  });
}

beforeEach(() => {
  vi.resetAllMocks();
  useRunsStore.setState({ ...initialState, projectId: project }, true);
  vi.mocked(runsApi.getRunSummary).mockResolvedValue({ total: 0, statuses: {} });
  vi.mocked(runsApi.publishRunResults).mockResolvedValue({ results: [] });
});

describe("loading runs", () => {
  it("keeps a missing run distinct from a failed lookup", async () => {
    vi.mocked(runsApi.getProjectRun)
      .mockResolvedValueOnce(null)
      .mockRejectedValueOnce(new Error("offline"));
    await useRunsStore.getState().lookUpRun("gone");
    expect(useRunsStore.getState().lookedUpRun).toEqual({ id: "gone", run: null, error: null });
    await useRunsStore.getState().lookUpRun("other");
    expect(useRunsStore.getState().lookedUpRun?.error).toMatch(/offline/i);
  });

  it("does not replace a missing run with an older response", async () => {
    let resolveFirst!: (result: GetRunResponse) => void;
    vi.mocked(runsApi.getProjectRun)
      .mockReturnValueOnce(new Promise((resolve) => (resolveFirst = resolve)))
      .mockResolvedValueOnce(null);
    const earlier = useRunsStore.getState().lookUpRun("first");
    await useRunsStore.getState().lookUpRun("gone");
    resolveFirst(run("first"));
    await earlier;
    expect(useRunsStore.getState().lookedUpRun).toEqual({ id: "gone", run: null, error: null });
  });

  it("loads the first page for the owner", async () => {
    vi.mocked(runsApi.listRuns).mockResolvedValue(page([run("a"), run("b")]));

    await useRunsStore.getState().init(project, "ada");

    const state = useRunsStore.getState();
    expect(state.runs.map((item) => item.id)).toEqual(["a", "b"]);
    expect(state.runs[0].owner).toBe("ada");
    expect(state.runsTotal).toBe(2);
    expect(state.isRefreshingRuns).toBe(false);
    expect(state.runsError).toBeNull();
  });

  it("does nothing before a project is set", async () => {
    useRunsStore.setState({ projectId: null });
    await useRunsStore.getState().refresh();

    expect(runsApi.listRuns).not.toHaveBeenCalled();
  });

  it("reports a failed load", async () => {
    vi.mocked(runsApi.listRuns).mockRejectedValue(new Error("backend down"));

    await useRunsStore.getState().refresh();

    expect(useRunsStore.getState().runsError).toBe("Backend down");
    expect(useRunsStore.getState().isRefreshingRuns).toBe(false);
  });

  it("ignores a slow response that a newer request has passed", async () => {
    let resolveSlow: (value: ListRunsResponse) => void = () => {};
    vi.mocked(runsApi.listRuns)
      .mockReturnValueOnce(new Promise((resolve) => (resolveSlow = resolve)))
      .mockResolvedValueOnce(page([run("new")]));

    const slow = useRunsStore.getState().refresh();
    await useRunsStore.getState().setSelectedStatuses(["FAILED"]);
    resolveSlow(page([run("old")]));
    await slow;

    expect(useRunsStore.getState().runs.map((item) => item.id)).toEqual(["new"]);
    expect(useRunsStore.getState().isRefreshingRuns).toBe(false);
  });
});

describe("filtering", () => {
  it("asks the backend for the selected states, back on the first page", async () => {
    vi.mocked(runsApi.listRuns).mockResolvedValue(page([run("a", "FAILED")]));
    useRunsStore.setState({ runsOffset: 20 });

    await useRunsStore.getState().setSelectedStatuses(["FAILED", "CRASHED"]);

    expect(runsApi.listRuns).toHaveBeenCalledWith(project, {
      limit: runsPageSize,
      offset: 0,
      statuses: ["FAILED", "CRASHED"],
      search: "",
    });
  });

  it("never sends Draft to the backend", async () => {
    vi.mocked(runsApi.listRuns).mockResolvedValue(page([run("a", "RUNNING")]));

    await useRunsStore.getState().setSelectedStatuses(["DRAFT", "RUNNING"]);

    expect(vi.mocked(runsApi.listRuns).mock.calls[0][1].statuses).toEqual(["RUNNING"]);
  });

  it("does not list backend runs when only Draft is selected", async () => {
    useRunsStore.setState({ runs: [], runsTotal: 3 });
    vi.mocked(runsApi.getRunSummary).mockResolvedValue({ total: 3, statuses: { COMPLETED: 3 } });

    await useRunsStore.getState().setSelectedStatuses(["DRAFT"]);

    expect(runsApi.listRuns).not.toHaveBeenCalled();
    expect(useRunsStore.getState().runs).toEqual([]);
    expect(useRunsStore.getState().runSummary.total).toBe(3);
  });
});

describe("searching", () => {
  it("asks the backend for the runs that contain the text, from the first page", async () => {
    vi.mocked(runsApi.listRuns).mockResolvedValue(page([run("abc")]));
    useRunsStore.setState({ runsOffset: 20, searchText: "  capac " });

    await useRunsStore.getState().submitSearch();

    const state = useRunsStore.getState();
    expect(runsApi.listRuns).toHaveBeenCalledWith(project, {
      limit: runsPageSize,
      offset: 0,
      statuses: [],
      search: "capac",
    });
    expect(runsApi.getProjectRun).not.toHaveBeenCalled();
    expect(state.activeSearch).toBe("capac");
    expect(state.runs.map((item) => item.id)).toEqual(["abc"]);
  });

  it("keeps the status filter, and the search when the filter changes", async () => {
    vi.mocked(runsApi.listRuns).mockResolvedValue(page([]));
    useRunsStore.setState({
      selectedStatuses: ["FAILED"],
      searchText: "capac",
    });

    await useRunsStore.getState().submitSearch();
    await useRunsStore.getState().setSelectedStatuses(["RUNNING"]);

    expect(vi.mocked(runsApi.listRuns).mock.calls.map(([, params]) => params)).toEqual([
      { limit: runsPageSize, offset: 0, statuses: ["FAILED"], search: "capac" },
      {
        limit: runsPageSize,
        offset: 0,
        statuses: ["RUNNING"],
        search: "capac",
      },
    ]);
  });

  it("keeps the search from page to page", async () => {
    vi.mocked(runsApi.listRuns).mockResolvedValue(page([run("a")], { total: 25 }));
    useRunsStore.setState({ searchText: "capac" });

    await useRunsStore.getState().submitSearch();
    await useRunsStore.getState().goToNextPage();

    expect(runsApi.listRuns).toHaveBeenLastCalledWith(project, {
      limit: runsPageSize,
      offset: runsPageSize,
      statuses: [],
      search: "capac",
    });
  });

  it("drops the error of a failed search once the search is cleared", async () => {
    vi.mocked(runsApi.listRuns).mockRejectedValueOnce(new ApiError(422, "status 422"));
    useRunsStore.setState({ searchText: "capac" });

    await useRunsStore.getState().submitSearch();
    expect(useRunsStore.getState().runsError).not.toBeNull();

    vi.mocked(runsApi.listRuns).mockResolvedValue(page([run("a")]));
    await useRunsStore.getState().clearSearch();

    expect(useRunsStore.getState().runsError).toBeNull();
    expect(runsApi.listRuns).toHaveBeenLastCalledWith(
      project,
      expect.objectContaining({ search: "" }),
    );
  });

  it("cuts a search to the length the backend accepts", async () => {
    vi.mocked(runsApi.listRuns).mockResolvedValue(page([]));
    useRunsStore.setState({ searchText: "x".repeat(runSearchMaxLength + 50) });

    await useRunsStore.getState().submitSearch();

    expect(vi.mocked(runsApi.listRuns).mock.calls[0][1].search).toHaveLength(runSearchMaxLength);
  });

  it("returns to the list when the search is empty", async () => {
    vi.mocked(runsApi.listRuns).mockResolvedValue(page([run("a")]));
    useRunsStore.setState({ searchText: "  ", activeSearch: "old" });

    await useRunsStore.getState().submitSearch();

    expect(useRunsStore.getState().activeSearch).toBe("");
    expect(runsApi.listRuns).toHaveBeenCalledWith(project, expect.objectContaining({ search: "" }));
  });
});

describe("paging", () => {
  it("moves by one page and not below the first", async () => {
    vi.mocked(runsApi.listRuns).mockResolvedValue(page([run("a")], { offset: 10, total: 25 }));
    useRunsStore.setState({ runsOffset: 5 });

    await useRunsStore.getState().goToNextPage();
    expect(vi.mocked(runsApi.listRuns).mock.calls[0][1].offset).toBe(5 + runsPageSize);

    await useRunsStore.getState().goToPreviousPage();
    expect(vi.mocked(runsApi.listRuns).mock.calls[1][1].offset).toBe(0);
  });
});

describe("drafts", () => {
  it("creates a draft with a copy of the inputs and settings, newest first", () => {
    const inputs = { expansion_mode: "myopic" };
    const first = newDraft(draftSettings, inputs);
    const second = newDraft();

    expect(useRunsStore.getState().drafts.map((draft) => draft.id)).toEqual([second.id, first.id]);
    expect(first.inputs).toEqual(inputs);
    expect(first.inputs).not.toBe(inputs);
    expect(first.settings).toEqual(draftSettings);
    expect(first.settings).not.toBe(draftSettings);
    expect(first.scenarioLabel).toBe("Scenario A");
  });

  it("edits one step without touching the others, with a new settings object", () => {
    const draft = newDraft();

    useRunsStore.getState().setDraftStepSettings(draft.id, "cluster", { segments: 12 });

    const edited = useRunsStore.getState().drafts[0];
    expect(edited.settings.cluster).toEqual({ segments: 12 });
    expect(edited.settings.dispatch).toEqual(draft.settings.dispatch);
    expect(edited.settings).not.toBe(draft.settings);
    expect(edited.inputs).toBe(draft.inputs);
  });

  it("replaces the inputs with a new object, and clears the start error", () => {
    const draft = newDraft(draftSettings, { expansion_mode: "overnight" });
    useRunsStore.setState({
      startError: {
        draftId: draft.id,
        message: "This configuration cannot be run yet.",
        issues: [],
      },
    });

    useRunsStore.getState().setDraftInputs(draft.id, { expansion_mode: "myopic" });

    const edited = useRunsStore.getState().drafts[0];
    expect(edited.inputs).toEqual({ expansion_mode: "myopic" });
    expect(edited.inputs).not.toBe(draft.inputs);
    expect(edited.settings).toBe(draft.settings);
    expect(useRunsStore.getState().startError).toBeNull();
  });

  it("forgets the settings resolved for the old inputs", () => {
    const draft = newDraft();
    useRunsStore.setState({ resolvedSettings: { [draft.id]: { cluster: { segments: 12 } } } });

    useRunsStore.getState().setDraftInputs(draft.id, { expansion_mode: "myopic" });

    expect(useRunsStore.getState().resolvedSettings[draft.id]).toBeUndefined();
  });

  it("deletes a draft", () => {
    const draft = newDraft();

    useRunsStore.getState().deleteDraft(draft.id);

    expect(useRunsStore.getState().drafts).toEqual([]);
  });
});

describe("planDraft", () => {
  it("asks the backend which steps the draft's inputs leave out", async () => {
    vi.mocked(playbooksApi.validatePlaybookConfig).mockResolvedValue({
      ...validPlan,
      skipped_steps: [["expansion_myopic"], ["plan", "expansion_perfect"]],
    });
    const draft = newDraft(draftSettings, { expansion_mode: "overnight" });

    await useRunsStore.getState().planDraft(draft.id);

    expect(playbooksApi.validatePlaybookConfig).toHaveBeenCalledWith(playbook.id, {
      inputs: { expansion_mode: "overnight" },
      settings: {},
    });
    expect(useRunsStore.getState().draftSkippedSteps[draft.id]).toEqual(["expansion_myopic"]);
  });

  it("shows only the selections for the latest inputs of each draft", async () => {
    const draft = newDraft();
    const other = newDraft();
    const original = { expansion_overnight: { period: 2050 }, dispatch: { period: 2050 } };
    const edited = { dispatch: { period: "2030" } };
    const { planDraft, setDraftInputs } = useRunsStore.getState();
    vi.mocked(playbooksApi.validatePlaybookConfig).mockResolvedValue({
      ...validPlan,
      resolved_select: original,
    });
    await planDraft(draft.id);
    await planDraft(other.id);

    const earlier = planDraft(draft.id);
    setDraftInputs(draft.id, { expansion_mode: "perfect", dispatch_period: "2030" });
    await earlier;
    expect(useRunsStore.getState().draftSelections[draft.id]).toBeUndefined();
    vi.mocked(playbooksApi.validatePlaybookConfig).mockResolvedValue({
      ...validPlan,
      skipped_steps: [["expansion_overnight"], ["expansion_myopic"]],
      resolved_select: edited,
    });
    await planDraft(draft.id);
    expect(useRunsStore.getState().draftSelections).toEqual({
      [draft.id]: edited,
      [other.id]: original,
    });
  });

  it("keeps the last flow but clears stale settings and selections when the inputs are invalid", async () => {
    const draft = newDraft();
    const resolved = { dispatch: { optimize_config: { solver_name: "highs" } } };
    vi.mocked(playbooksApi.validatePlaybookConfig).mockResolvedValue({
      ...validPlan,
      resolved_settings: resolved,
    });
    await useRunsStore.getState().planDraft(draft.id);
    expect(useRunsStore.getState().resolvedSettings[draft.id]).toEqual(resolved);

    const ofInput = { ...noPlanIssue, kind: "inputs", input_path: ["expansion_mode"] };
    useRunsStore.getState().setDraftInputs(draft.id, { expansion_mode: "invalid" });
    const ofStep = { ...noPlanIssue, kind: "dims", step_path: ["expansion_myopic"] };
    const ofDefaults = { ...noPlanIssue, kind: "config", step_path: ["cluster"] };
    vi.mocked(playbooksApi.validatePlaybookConfig).mockResolvedValue({
      valid: false,
      issues: [ofInput, ofStep, ofDefaults],
      skipped_steps: null,
      resolved_settings: null,
      resolved_select: null,
    });
    await useRunsStore.getState().planDraft(draft.id);

    const state = useRunsStore.getState();
    expect(state.draftSkippedSteps[draft.id]).toEqual(["expansion_myopic"]);
    expect(state.draftSelections[draft.id]).toBeNull();
    expect(state.resolvedSettings[draft.id], "no setting is known to be resolved").toEqual({});
    expect(
      state.draftPlanIssues[draft.id],
      "a config issue is about the settings the check leaves out",
    ).toEqual([ofInput, ofStep]);
  });

  it("keeps skipped steps separate for drafts without a plan and plans with no skips", async () => {
    const draft = newDraft();
    const other = newDraft();
    const { planDraft, setDraftInputs } = useRunsStore.getState();
    vi.mocked(playbooksApi.validatePlaybookConfig)
      .mockResolvedValueOnce(validPlan)
      .mockResolvedValueOnce({
        valid: false,
        skipped_steps: null,
        issues: [noPlanIssue],
        resolved_settings: null,
        resolved_select: null,
      })
      .mockResolvedValueOnce({ ...validPlan, skipped_steps: [] });
    await planDraft(other.id);
    await planDraft(draft.id);
    expect(useRunsStore.getState().draftSkippedSteps).toEqual({ [other.id]: ["expansion_myopic"] });
    setDraftInputs(other.id, { expansion_mode: "perfect" });
    await planDraft(other.id);
    expect(useRunsStore.getState().draftSkippedSteps[other.id]).toEqual([]);
  });

  it("clears the issues once the inputs give a plan", async () => {
    const draft = newDraft();
    useRunsStore.setState({ draftPlanIssues: { [draft.id]: [noPlanIssue] } });
    vi.mocked(playbooksApi.validatePlaybookConfig).mockResolvedValue(validPlan);

    await useRunsStore.getState().planDraft(draft.id);

    expect(useRunsStore.getState().draftPlanIssues[draft.id]).toEqual([]);
    expect(useRunsStore.getState().draftSkippedSteps[draft.id]).toEqual(["expansion_myopic"]);
  });

  it("keeps the last plan when the check fails", async () => {
    const draft = newDraft();
    vi.mocked(playbooksApi.validatePlaybookConfig).mockResolvedValue(validPlan);
    await useRunsStore.getState().planDraft(draft.id);

    vi.mocked(playbooksApi.validatePlaybookConfig).mockRejectedValue(new Error("offline"));
    await useRunsStore.getState().planDraft(draft.id);

    expect(useRunsStore.getState().draftSkippedSteps[draft.id]).toEqual(["expansion_myopic"]);
    expect(useRunsStore.getState().draftSelections[draft.id]).toBeUndefined();
    expect(
      useRunsStore.getState().resolvedSettings[draft.id],
      "no setting is resolved for the current inputs",
    ).toBeUndefined();
  });

  it("keeps the resolved settings when a check of earlier inputs fails", async () => {
    const draft = newDraft();
    const resolved = { dispatch: { optimize_config: { solver_name: "highs" } } };
    let failEarlier = () => {};
    vi.mocked(playbooksApi.validatePlaybookConfig)
      .mockImplementationOnce(
        () => new Promise((_resolve, reject) => (failEarlier = () => reject(new Error("offline")))),
      )
      .mockResolvedValueOnce({ ...validPlan, resolved_settings: resolved });

    const earlier = useRunsStore.getState().planDraft(draft.id);
    useRunsStore.getState().setDraftInputs(draft.id, { expansion_mode: "overnight" });
    await useRunsStore.getState().planDraft(draft.id);
    failEarlier();
    await earlier;

    expect(useRunsStore.getState().resolvedSettings[draft.id]).toEqual(resolved);
  });

  it("ignores the plan of a draft that was deleted while it was checked", async () => {
    const draft = newDraft();
    vi.mocked(playbooksApi.validatePlaybookConfig).mockImplementation(async () => {
      useRunsStore.getState().deleteDraft(draft.id);
      return validPlan;
    });

    await useRunsStore.getState().planDraft(draft.id);

    expect(useRunsStore.getState().draftSkippedSteps).toEqual({});
  });
});

describe("startDraft", () => {
  function ready() {
    useRunsStore.setState({ playbookDetails: { [playbook.id]: playbook } });
    vi.mocked(playbooksApi.validatePlaybookConfig).mockResolvedValue(validPlan);
    vi.mocked(runsApi.createRun).mockResolvedValue({
      uuid: "run-1",
      project_uuid: project,
      created_at: "2026-11-01T10:00:00Z",
    });
    vi.mocked(runsApi.listRuns).mockResolvedValue(page([run("run-1", "SCHEDULED")]));
    vi.mocked(recordApi.listRevisions).mockResolvedValue(
      storeRevisions("scenario-a", dataRecord.revision_uuid),
    );
  }

  it("sends the inputs and settings it checked, removes the draft and refreshes the list", async () => {
    ready();
    const inputs = { expansion_mode: "overnight" };
    const draft = newDraft(draftSettings, inputs);

    const uuid = await useRunsStore.getState().startDraft(draft.id);

    expect(uuid).toBe("run-1");
    expect(playbooksApi.validatePlaybookConfig).toHaveBeenCalledWith(playbook.id, {
      inputs,
      settings: draftSettings,
    });
    expect(runsApi.createRun).toHaveBeenCalledWith(project, {
      playbook: playbook.id,
      inputs,
      settings: draftSettings,
      dataRecord,
      scenario: "scenario-a",
    });
    expect(useRunsStore.getState().drafts).toEqual([]);
    expect(useRunsStore.getState().runs.map((item) => item.id)).toEqual(["run-1"]);
    expect(useRunsStore.getState().startingDraftId).toBeNull();
  });

  it("starts a draft from the revision its scenario points to now", async () => {
    ready();
    vi.mocked(recordApi.listRevisions).mockResolvedValue(storeRevisions("scenario-a", "rev-2"));
    const draft = newDraft();

    await useRunsStore.getState().startDraft(draft.id);

    expect(runsApi.createRun).toHaveBeenCalledWith(
      project,
      expect.objectContaining({
        dataRecord: { name: dataRecord.name, revision_uuid: "rev-2" },
        scenario: "scenario-a",
      }),
    );
  });

  it("keeps the draft when its scenario is no longer in the data record", async () => {
    ready();
    vi.mocked(recordApi.listRevisions).mockResolvedValue(storeRevisions("other", "rev-9"));
    const draft = newDraft();

    expect(await useRunsStore.getState().startDraft(draft.id)).toBeNull();

    expect(runsApi.createRun).not.toHaveBeenCalled();
    expect(useRunsStore.getState().drafts).toHaveLength(1);
    expect(useRunsStore.getState().startError?.message).toContain("no longer in the data record");
  });

  it("keeps the draft when the backend refuses the run", async () => {
    ready();
    vi.mocked(runsApi.createRun).mockRejectedValue(new Error("revision missing"));
    const draft = newDraft();

    const uuid = await useRunsStore.getState().startDraft(draft.id);

    expect(uuid).toBeNull();
    expect(useRunsStore.getState().drafts).toHaveLength(1);
    expect(useRunsStore.getState().startError?.message).toBe("Revision missing");
    expect(useRunsStore.getState().startingDraftId).toBeNull();
  });

  it("does not send a draft with a step error", async () => {
    ready();
    const draft = newDraft({ ...draftSettings, cluster: { name: "hourly", n_hours: 2.5 } });

    expect(await useRunsStore.getState().startDraft(draft.id)).toBeNull();

    expect(playbooksApi.validatePlaybookConfig).not.toHaveBeenCalled();
    expect(runsApi.createRun).not.toHaveBeenCalled();
    expect(useRunsStore.getState().startError?.message).toBe(
      "Resolve the settings of Cluster before starting the run.",
    );
  });

  it("shows the issues the backend's check finds and does not create the run", async () => {
    ready();
    const issues = [
      {
        kind: "config",
        message: "bad",
        step_path: ["cluster"],
        input_path: null,
        setting_path: ["segments"],
      },
    ];
    vi.mocked(playbooksApi.validatePlaybookConfig).mockResolvedValue({
      valid: false,
      issues,
      skipped_steps: null,
      resolved_settings: null,
      resolved_select: null,
    });
    const draft = newDraft();

    expect(await useRunsStore.getState().startDraft(draft.id)).toBeNull();

    expect(runsApi.createRun).not.toHaveBeenCalled();
    expect(getDraftStartError(useRunsStore.getState(), draft.id)?.issues).toEqual(issues);
    expect(useRunsStore.getState().drafts).toHaveLength(1);
  });

  it("keeps a late validation failure on the draft that started it", async () => {
    ready();
    const draft = newDraft();
    const issue = {
      ...noPlanIssue,
      kind: "config",
      step_path: ["cluster"],
      setting_path: ["segments"],
    };
    vi.mocked(playbooksApi.validatePlaybookConfig).mockResolvedValue({
      ...validPlan,
      valid: false,
      issues: [issue],
      skipped_steps: null,
    });

    const pending = useRunsStore.getState().startDraft(draft.id);
    const other = newDraft();
    await pending;

    const state = useRunsStore.getState();
    expect(getDraftStartError(state, other.id)).toBeNull();
    expect(getDraftStartError(state, draft.id)?.issues).toEqual([issue]);
  });

  it("does not create the run when the draft was edited while it was checked", async () => {
    ready();
    const draft = newDraft();
    vi.mocked(playbooksApi.validatePlaybookConfig).mockImplementation(async () => {
      useRunsStore.getState().setDraftStepSettings(draft.id, "cluster", { segments: 12 });
      return validPlan;
    });

    expect(await useRunsStore.getState().startDraft(draft.id)).toBeNull();

    expect(runsApi.createRun).not.toHaveBeenCalled();
    expect(useRunsStore.getState().startingDraftId).toBeNull();
  });

  it.each([
    [
      "neither",
      { name: "hourly" },
      null,
      "Resolve the settings of Cluster before starting the run.",
    ],
    ["n_hours", { name: "hourly", n_hours: 3 }, "run-1", null],
  ])(
    "checks what an expression resolves to before it creates the run, with %s set",
    async (_label, cluster, expectedUuid, expectedError) => {
      ready();
      const [clusterStep, ...rest] = playbook.doc.steps;
      const steps = [{ ...clusterStep, with: { segments: "${{ inputs.segments }}" } }, ...rest];
      useRunsStore.setState({
        playbookDetails: { [playbook.id]: { ...playbook, doc: { ...playbook.doc, steps } } },
      });
      vi.mocked(playbooksApi.validatePlaybookConfig).mockResolvedValue({
        ...validPlan,
        resolved_settings: { cluster: { ...cluster, segments: null } },
      });
      const draft = newDraft({ ...draftSettings, cluster });

      expect(await useRunsStore.getState().startDraft(draft.id)).toBe(expectedUuid);
      expect(useRunsStore.getState().startError?.message ?? null).toBe(expectedError);
    },
  );

  it("waits for the playbook", async () => {
    const draft = newDraft();

    expect(await useRunsStore.getState().startDraft(draft.id)).toBeNull();

    expect(useRunsStore.getState().startError?.message).toMatch(/still loading/);
  });
});

/** A promise to settle later, for an answer that is still under way. */
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: Error) => void;
  const promise = new Promise<T>((onResolve, onReject) => {
    resolve = onResolve;
    reject = onReject;
  });
  return { promise, resolve, reject };
}

/** Lets every answer that has arrived be handled. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("startDraft when the project changes", () => {
  const created = { uuid: "run-1", project_uuid: project, created_at: "2026-11-01T10:00:00Z" };
  const leave = () => useRunsStore.getState().openProject("project-2");
  const leaveAndReturn = () => {
    leave();
    useRunsStore.getState().openProject(project);
  };

  beforeEach(() => {
    useRunsStore.setState({ playbookDetails: { [playbook.id]: playbook } });
    vi.mocked(playbooksApi.validatePlaybookConfig).mockResolvedValue(validPlan);
    vi.mocked(runsApi.createRun).mockResolvedValue(created);
    vi.mocked(runsApi.listRuns).mockResolvedValue(page([run("old-project-run")]));
    vi.mocked(recordApi.listRevisions).mockResolvedValue(storeRevisions("scenario-a", "rev-2"));
  });

  /** Expects that the start stopped before the run was created, without a trace of it. */
  function expectNotStarted(started: string | null, draftId: string) {
    const state = useRunsStore.getState();
    expect(started).toBeNull();
    expect(runsApi.createRun, "the run was not sent yet, so it is not made").not.toHaveBeenCalled();
    expect(state.drafts.map((item) => [item.id, item.projectId])).toEqual([[draftId, project]]);
    expect(state.startError, "the project now open did not start it").toBeNull();
    expect(state.startingDraftId, "the next start is not held up").toBeNull();
  }

  it.each([
    ["leaving", leave],
    ["leaving and returning", leaveAndReturn],
  ])("does not create the run after %s during validation", async (_label, change) => {
    const check = deferred<ValidatePlaybookConfigResponse>();
    vi.mocked(playbooksApi.validatePlaybookConfig).mockReturnValue(check.promise);
    const draft = newDraft();

    const start = useRunsStore.getState().startDraft(draft.id);
    change();
    check.resolve(validPlan);

    expectNotStarted(await start, draft.id);
  });

  it.each([
    ["leaving", leave],
    ["leaving and returning", leaveAndReturn],
  ])("does not create the run after %s while the revisions are read", async (_label, change) => {
    const revisions = deferred<StoreRevisions>();
    vi.mocked(recordApi.listRevisions).mockReturnValue(revisions.promise);
    const draft = newDraft();

    const start = useRunsStore.getState().startDraft(draft.id);
    await settle();
    expect(recordApi.listRevisions).toHaveBeenCalledTimes(1);
    change();
    revisions.resolve(storeRevisions("scenario-a", "rev-2"));

    expectNotStarted(await start, draft.id);
  });

  it.each([
    ["leaving", leave],
    ["leaving and returning", leaveAndReturn],
  ])(
    "removes the draft and leaves the list alone after %s during createRun",
    async (_l, change) => {
      const request = deferred<typeof created>();
      vi.mocked(runsApi.createRun).mockReturnValue(request.promise);
      const draft = newDraft();

      const start = useRunsStore.getState().startDraft(draft.id);
      await settle();
      expect(runsApi.createRun).toHaveBeenCalledTimes(1);
      change();
      useRunsStore.setState({ searchText: "wind", activeSearch: "wind", runsOffset: 10 });
      request.resolve(created);

      expect(await start, "the page must not open a run of the project left").toBeNull();
      const state = useRunsStore.getState();
      expect(state.drafts, "the run exists, so its draft cannot start it again").toEqual([]);
      expect([state.searchText, state.activeSearch, state.runsOffset]).toEqual([
        "wind",
        "wind",
        10,
      ]);
      expect(state.runs).toEqual([]);
      expect(runsApi.listRuns, "the old project's list is not read").not.toHaveBeenCalled();
      expect(state.startingDraftId).toBeNull();
    },
  );

  it("shows no late failure in the project now open", async () => {
    const request = deferred<typeof created>();
    vi.mocked(runsApi.createRun).mockReturnValue(request.promise);
    const draft = newDraft();

    const start = useRunsStore.getState().startDraft(draft.id);
    await settle();
    leave();
    request.reject(new Error("run limit reached"));

    expect(await start).toBeNull();
    expect(useRunsStore.getState().startError).toBeNull();
    expect(useRunsStore.getState().drafts, "no run was made, so the draft stays").toHaveLength(1);
  });
});

describe("startDraft during a re-run", () => {
  it("starts no other draft than the re-run's own", async () => {
    useRunsStore.setState({ rerun: { draftId: null } });
    const draft = newDraft();

    expect(await useRunsStore.getState().startDraft(draft.id)).toBeNull();

    expect(playbooksApi.validatePlaybookConfig).not.toHaveBeenCalled();
    expect(useRunsStore.getState().startError).toBeNull();
  });
});

describe("changing the scenario of a draft", () => {
  const next = {
    scenarioId: "scenario-b",
    scenarioLabel: "Scenario B",
    dataRecord: { name: dataRecord.name, revision_uuid: "rev-b" },
  };

  it("replaces all that names the scenario, and keeps the playbook, inputs and settings", () => {
    const draft = newDraft(draftSettings, { expansion_mode: "myopic" });
    useRunsStore.setState({ startError: { draftId: draft.id, message: "old", issues: [] } });

    useRunsStore.getState().setDraftScenario(draft.id, next);

    expect(useRunsStore.getState().drafts).toEqual([{ ...draft, ...next }]);
    expect(useRunsStore.getState().startError, "it was about the old scenario").toBeNull();
  });

  it("gives a scenario to a draft without one", () => {
    const draft = useRunsStore.getState().createDraft({
      projectId: project,
      playbook: playbook.id,
      dataRecord,
      scenarioId: null,
      scenarioLabel: null,
      inputs: {},
      settings: {},
    });

    useRunsStore.getState().setDraftScenario(draft.id, next);

    expect(useRunsStore.getState().drafts[0]).toMatchObject(next);
  });

  it("keeps a plan under way, as the check reads the playbook and inputs only", async () => {
    const check = deferred<ValidatePlaybookConfigResponse>();
    vi.mocked(playbooksApi.validatePlaybookConfig).mockReturnValue(check.promise);
    const draft = newDraft();

    const plan = useRunsStore.getState().planDraft(draft.id);
    useRunsStore.getState().setDraftScenario(draft.id, next);
    check.resolve(validPlan);
    await plan;

    expect(useRunsStore.getState().draftSkippedSteps[draft.id]).toEqual(["expansion_myopic"]);
  });

  it("does not start the draft when its scenario changed while it was checked", async () => {
    useRunsStore.setState({ playbookDetails: { [playbook.id]: playbook } });
    const check = deferred<ValidatePlaybookConfigResponse>();
    vi.mocked(playbooksApi.validatePlaybookConfig).mockReturnValue(check.promise);
    const draft = newDraft();

    const start = useRunsStore.getState().startDraft(draft.id);
    useRunsStore.getState().setDraftScenario(draft.id, next);
    check.resolve(validPlan);

    expect(await start).toBeNull();
    expect(runsApi.createRun, "it would run on the old scenario").not.toHaveBeenCalled();
    expect(useRunsStore.getState().drafts[0].scenarioId).toBe("scenario-b");
  });
});

describe("changing the playbook of a draft", () => {
  const other: PlaybookDetail = { ...playbook, id: "other-playbook", name: "Other playbook" };
  const defaults = {
    inputs: { expansion_mode: "overnight", solver_name: "highs" },
    settings: { cluster: {}, expansion_overnight: {}, expansion_myopic: {}, dispatch: {} },
  };
  const pick = (id: string, to = other.id) => useRunsStore.getState().pickDraftPlaybook(id, to);

  beforeEach(() => {
    useRunsStore.setState({ playbookDetails: { [playbook.id]: playbook } });
    vi.mocked(playbooksApi.getPlaybook).mockResolvedValue(other);
  });

  it("starts an unedited draft from the new playbook's defaults, and keeps the scenario", async () => {
    const draft = newDraft(defaults.settings, defaults.inputs);

    await pick(draft.id);

    expect(useRunsStore.getState().drafts).toEqual([{ ...draft, playbook: other.id, ...defaults }]);
    expect(useRunsStore.getState().draftPlaybookPick).toBeNull();
  });

  it("asks before it replaces edits, and keeps them when the user cancels", async () => {
    const draft = newDraft();

    await pick(draft.id);
    expect(useRunsStore.getState().draftPlaybookPick?.status).toBe("confirming");
    expect(useRunsStore.getState().drafts, "nothing changes before the answer").toEqual([draft]);

    useRunsStore.getState().cancelDraftPlaybook();
    expect(useRunsStore.getState().drafts).toEqual([draft]);

    await pick(draft.id);
    useRunsStore.getState().confirmDraftPlaybook();
    expect(useRunsStore.getState().drafts).toEqual([{ ...draft, playbook: other.id, ...defaults }]);
  });

  it("asks also about an edit made while the new playbook loaded", async () => {
    const detail = deferred<PlaybookDetail>();
    vi.mocked(playbooksApi.getPlaybook).mockReturnValue(detail.promise);
    const draft = newDraft(defaults.settings, defaults.inputs);

    const change = pick(draft.id);
    useRunsStore.getState().setDraftInputs(draft.id, { expansion_mode: "myopic" });
    detail.resolve(other);
    await change;

    expect(useRunsStore.getState().draftPlaybookPick?.status).toBe("confirming");
    expect(useRunsStore.getState().drafts[0].inputs).toEqual({ expansion_mode: "myopic" });
  });

  it("resets nothing when the current playbook is picked again", async () => {
    const draft = newDraft();

    await pick(draft.id, playbook.id);

    expect(useRunsStore.getState().drafts[0]).toBe(draft);
    expect(useRunsStore.getState().draftPlaybookPick).toBeNull();
  });

  it("forgets all that was worked out for the old playbook", async () => {
    const draft = newDraft();
    const issue = { ...noPlanIssue };
    useRunsStore.setState({
      draftSkippedSteps: { [draft.id]: ["cluster"], kept: ["cluster"] },
      draftSelections: { [draft.id]: {} },
      draftPlanIssues: { [draft.id]: [issue] },
      resolvedSettings: { [draft.id]: { cluster: { segments: 1 } } },
      startError: { draftId: draft.id, message: "old", issues: [issue] },
    });

    await pick(draft.id);
    useRunsStore.getState().confirmDraftPlaybook();

    const state = useRunsStore.getState();
    expect(state.draftSkippedSteps, "another draft keeps its plan").toEqual({ kept: ["cluster"] });
    expect(state.draftSelections).toEqual({});
    expect(state.draftPlanIssues).toEqual({});
    expect(state.resolvedSettings).toEqual({});
    expect(state.startError).toBeNull();
  });

  it.each([
    ["answer", validPlan],
    ["failure", null],
  ])("ignores a late plan %s for the old playbook", async (_label, answer) => {
    const check = deferred<ValidatePlaybookConfigResponse>();
    vi.mocked(playbooksApi.validatePlaybookConfig).mockReturnValue(check.promise);
    const draft = newDraft(defaults.settings, defaults.inputs);

    const plan = useRunsStore.getState().planDraft(draft.id);
    await pick(draft.id);
    const resolvedSettings = { [draft.id]: { cluster: { segments: 2 } } };
    useRunsStore.setState({ resolvedSettings });
    if (answer === null) check.reject(new Error("offline"));
    else check.resolve(answer);
    await plan;

    expect(useRunsStore.getState().draftSkippedSteps).toEqual({});
    expect(useRunsStore.getState().resolvedSettings).toBe(resolvedSettings);
  });

  it.each([
    ["answer", { ...validPlan, valid: false, issues: [noPlanIssue] }],
    ["failure", null],
  ])("ignores a late validation %s for the old playbook", async (_label, answer) => {
    const check = deferred<ValidatePlaybookConfigResponse>();
    vi.mocked(playbooksApi.validatePlaybookConfig).mockReturnValue(check.promise);
    const draft = newDraft();

    const start = useRunsStore.getState().startDraft(draft.id);
    await pick(draft.id);
    useRunsStore.getState().confirmDraftPlaybook();
    if (answer === null) check.reject(new Error("offline"));
    else check.resolve(answer);

    expect(await start).toBeNull();
    expect(runsApi.createRun).not.toHaveBeenCalled();
    expect(useRunsStore.getState().startError).toBeNull();
  });

  it("applies only the last playbook picked", async () => {
    const slow = deferred<PlaybookDetail>();
    vi.mocked(playbooksApi.getPlaybook)
      .mockReturnValueOnce(slow.promise)
      .mockResolvedValueOnce({ ...other, id: "third-playbook" });
    const draft = newDraft(defaults.settings, defaults.inputs);

    const first = pick(draft.id);
    await pick(draft.id, "third-playbook");
    slow.resolve(other);
    await first;

    expect(useRunsStore.getState().drafts[0].playbook).toBe("third-playbook");
  });

  it("waits for a playbook that is already loading", async () => {
    const detail = deferred<PlaybookDetail>();
    vi.mocked(playbooksApi.getPlaybook).mockReturnValue(detail.promise);
    const draft = newDraft(defaults.settings, defaults.inputs);

    void useRunsStore.getState().loadPlaybookDetail(other.id);
    const change = pick(draft.id);
    detail.resolve(other);
    await change;

    expect(playbooksApi.getPlaybook).toHaveBeenCalledTimes(1);
    expect(useRunsStore.getState().drafts[0].playbook).toBe(other.id);
  });

  it("keeps the draft as it is when the new playbook could not be loaded", async () => {
    vi.mocked(playbooksApi.getPlaybook).mockRejectedValue(new ApiError(404, "not found"));
    const draft = newDraft();

    await pick(draft.id);

    expect(useRunsStore.getState().draftPlaybookPick).toEqual({
      draftId: draft.id,
      playbook: other.id,
      status: "failed",
    });
    expect(useRunsStore.getState().drafts).toEqual([draft]);
  });
});

describe("run details", () => {
  const steps = {
    uuid: "a",
    run_status: "FAILED",
    steps: [
      {
        name: "cluster",
        block: "cluster_network",
        status: "FAILED",
        cached: false,
        cached_from: null,
        start_time: "2026-11-01T10:00:00Z",
        end_time: "2026-11-01T10:01:00Z",
        message: "ValueError: no buses",
        output: null,
      },
      {
        name: "expand",
        block: "expand_capacity",
        status: "SKIPPED",
        cached: false,
        cached_from: null,
        start_time: null,
        end_time: null,
        message: null,
        output: null,
      },
    ],
  };

  it.each(["success", "failure"])(
    "discards late run details after a project switch (%s)",
    async (outcome) => {
      const detail = vi.mocked(runsApi.getRun);
      if (outcome === "success") detail.mockResolvedValue(run("a"));
      else detail.mockRejectedValue(new Error("offline"));
      vi.mocked(runsApi.getRunLogs).mockResolvedValue({
        uuid: "a",
        logs: [],
        run_status: "COMPLETED",
      });
      vi.mocked(runsApi.getRunSteps).mockResolvedValue(steps);
      vi.mocked(runsApi.getRunSummary).mockResolvedValue(page([run("a")]).summary);
      vi.mocked(runsApi.listRuns).mockResolvedValue(page([]));

      const pending = useRunsStore.getState().refreshRunDetails("a");
      await useRunsStore.getState().init("project-2", "ada");
      await pending;

      expect(useRunsStore.getState().runSummary.total).toBe(0);
      expect(useRunsStore.getState().expandedRuns).toEqual({});
    },
  );

  it("loads a run's steps with its logs", async () => {
    vi.mocked(runsApi.getRun).mockResolvedValue(run("a", "FAILED"));
    vi.mocked(runsApi.getRunLogs).mockResolvedValue({ uuid: "a", logs: [], run_status: "FAILED" });
    vi.mocked(runsApi.getRunSteps).mockResolvedValue(steps);

    await useRunsStore.getState().refreshRunDetails("a");

    const expanded = useRunsStore.getState().expandedRuns.a;
    expect(expanded.error).toBeNull();
    expect(expanded.steps).toEqual(steps.steps);
  });

  it("asks for the steps again on every refresh, as their states change", async () => {
    vi.mocked(runsApi.getRun).mockResolvedValue(run("a", "RUNNING"));
    vi.mocked(runsApi.getRunLogs).mockResolvedValue({ uuid: "a", logs: [], run_status: "RUNNING" });
    vi.mocked(runsApi.getRunSteps).mockResolvedValue(steps);

    await useRunsStore.getState().refreshRunDetails("a");
    await useRunsStore.getState().refreshRunDetails("a");

    expect(runsApi.getRunSteps).toHaveBeenCalledTimes(2);
  });

  it("keeps the steps it had when a refresh fails", async () => {
    vi.mocked(runsApi.getRun).mockResolvedValue(run("a", "FAILED"));
    vi.mocked(runsApi.getRunLogs).mockResolvedValue({ uuid: "a", logs: [], run_status: "FAILED" });
    vi.mocked(runsApi.getRunSteps).mockResolvedValueOnce(steps);
    await useRunsStore.getState().refreshRunDetails("a");

    vi.mocked(runsApi.getRunLogs).mockRejectedValueOnce(new Error("backend is down"));
    await useRunsStore.getState().refreshRunDetails("a");

    const expanded = useRunsStore.getState().expandedRuns.a;
    expect(expanded.error).toBe("Backend is down");
    expect(expanded.steps).toEqual(steps.steps);
  });

  it("stores the detail and logs when only the steps fail on the first load", async () => {
    const logs = { uuid: "a", logs: [], run_status: "FAILED" };
    vi.mocked(runsApi.getRun).mockResolvedValue(run("a", "FAILED"));
    vi.mocked(runsApi.getRunLogs).mockResolvedValue(logs);
    vi.mocked(runsApi.getRunSteps).mockRejectedValue(new Error("backend is down"));

    await useRunsStore.getState().refreshRunDetails("a");

    const expanded = useRunsStore.getState().expandedRuns.a;
    expect(expanded.error).toBeNull();
    expect(expanded.logs).toEqual(logs);
    expect(expanded.detail).not.toBeNull();
    expect(expanded.steps).toBeNull();
    expect(expanded.stepsError).toBe("Backend is down");
  });

  it("stores the new logs and keeps the earlier steps when only the steps fail", async () => {
    const newLogs = { uuid: "a", logs: [], run_status: "COMPLETED" };
    vi.mocked(runsApi.getRun).mockResolvedValue(run("a", "RUNNING"));
    vi.mocked(runsApi.getRunLogs).mockResolvedValueOnce({
      uuid: "a",
      logs: [],
      run_status: "RUNNING",
    });
    vi.mocked(runsApi.getRunSteps).mockResolvedValueOnce(steps);
    await useRunsStore.getState().refreshRunDetails("a");

    vi.mocked(runsApi.getRunLogs).mockResolvedValueOnce(newLogs);
    vi.mocked(runsApi.getRunSteps).mockRejectedValueOnce(new Error("backend is down"));
    await useRunsStore.getState().refreshRunDetails("a");

    const failed = useRunsStore.getState().expandedRuns.a;
    expect(failed.error).toBeNull();
    expect(failed.logs).toEqual(newLogs);
    expect(failed.steps).toEqual(steps.steps);
    expect(failed.stepsError).toBe("Backend is down");

    vi.mocked(runsApi.getRunLogs).mockResolvedValueOnce(newLogs);
    vi.mocked(runsApi.getRunSteps).mockResolvedValueOnce(steps);
    await useRunsStore.getState().refreshRunDetails("a");

    expect(useRunsStore.getState().expandedRuns.a.stepsError).toBeNull();
  });

  it("asks the backend what each step of the loaded run received", async () => {
    const started = { ...run("a"), inputs: { solver_name: "highs" }, settings: { cluster: {} } };
    const resolved = { expansion_overnight: { optimize_config: { solver_name: "highs" } } };
    vi.mocked(runsApi.getRun).mockResolvedValue(started);
    vi.mocked(runsApi.getRunLogs).mockResolvedValue({
      uuid: "a",
      logs: [],
      run_status: "COMPLETED",
    });
    vi.mocked(runsApi.getRunSteps).mockResolvedValue(steps);
    vi.mocked(playbooksApi.validatePlaybookConfig).mockResolvedValue({
      ...validPlan,
      resolved_settings: resolved,
    });
    await useRunsStore.getState().refreshRunDetails("a");

    await useRunsStore.getState().resolveRunSettings("a");

    expect(playbooksApi.validatePlaybookConfig).toHaveBeenCalledWith(playbook.id, {
      inputs: started.inputs,
      settings: started.settings,
    });
    expect(useRunsStore.getState().resolvedSettings.a).toEqual(resolved);
  });

  describe("logs", () => {
    const logs = (lines: string[]) => ({ uuid: "a", logs: lines, run_status: "RUNNING" });

    beforeEach(() => {
      vi.mocked(runsApi.getRun).mockResolvedValue(run("a", "RUNNING"));
      vi.mocked(runsApi.getRunSteps).mockResolvedValue(steps);
    });

    it("adds the new lines of the playbook's log and of the step's log to the ones it has", async () => {
      vi.mocked(runsApi.getRunLogs).mockImplementation(async (_runId, { step, offset }) =>
        logs([`${step ?? "playbook"} line ${offset + 1}`]),
      );

      await useRunsStore.getState().refreshRunDetails("a");
      await useRunsStore.getState().refreshRunDetails("a", "dispatch");
      await useRunsStore.getState().refreshRunDetails("a", "dispatch");
      await useRunsStore.getState().refreshRunDetails("a", "cluster");

      const expanded = useRunsStore.getState().expandedRuns.a;
      expect(expanded.logs?.logs).toEqual([
        "playbook line 1",
        "playbook line 2",
        "playbook line 3",
        "playbook line 4",
      ]);
      expect(expanded.stepLogs).toEqual({
        dispatch: ["dispatch line 1", "dispatch line 2"],
        cluster: ["cluster line 1"],
      });
    });

    it("reads the log of a step named like a property every object inherits", async () => {
      vi.mocked(runsApi.getRunLogs).mockImplementation(async (_runId, { step, offset }) =>
        logs([`${step ?? "playbook"} line ${offset + 1}`]),
      );

      await useRunsStore.getState().refreshRunDetails("a", "constructor");

      const expanded = useRunsStore.getState().expandedRuns.a;
      expect(expanded.error, "the first read starts from an empty log").toBeNull();
      expect(expanded.stepLogs).toEqual({
        constructor: ["constructor line 1"],
      });
    });

    it("keeps the lines of a newer refresh when an older one answers last", async () => {
      const answers: ((lines: string[]) => void)[] = [];
      vi.mocked(runsApi.getRunLogs).mockImplementation(
        (_runId, { step }) =>
          new Promise((resolve) => {
            if (step === null) {
              resolve(logs([]));
            } else {
              answers.push((lines) => resolve(logs(lines)));
            }
          }),
      );

      const older = useRunsStore.getState().refreshRunDetails("a", "dispatch");
      const newer = useRunsStore.getState().refreshRunDetails("a", "dispatch");
      answers[1](["line 1", "line 2", "line 3"]);
      await newer;
      answers[0](["line 1", "line 2"]);
      await older;

      expect(
        useRunsStore.getState().expandedRuns.a.stepLogs.dispatch,
        "the older answer started from the same offset, so its lines are in the log already",
      ).toEqual(["line 1", "line 2", "line 3"]);
    });

    it("adds the lines a newer refresh has beyond an older one that answered first", async () => {
      const answers: ((lines: string[]) => void)[] = [];
      vi.mocked(runsApi.getRunLogs).mockImplementation(
        (_runId, { step }) =>
          new Promise((resolve) => {
            if (step === null) {
              resolve(logs([]));
            } else {
              answers.push((lines) => resolve(logs(lines)));
            }
          }),
      );

      const older = useRunsStore.getState().refreshRunDetails("a", "dispatch");
      const newer = useRunsStore.getState().refreshRunDetails("a", "dispatch");
      answers[0](["line 1", "line 2"]);
      await older;
      answers[1](["line 1", "line 2", "line 3"]);
      await newer;

      expect(
        useRunsStore.getState().expandedRuns.a.stepLogs.dispatch,
        "both answers started from the same offset, so only the third line is new",
      ).toEqual(["line 1", "line 2", "line 3"]);
    });
  });
});

describe("stopRun", () => {
  async function listed(...items: GetRunResponse[]) {
    vi.mocked(runsApi.listRuns).mockResolvedValue(page(items));
    await useRunsStore.getState().init(project, "ada");
  }

  it("shows the status the backend answers with, then reads the list again", async () => {
    await listed(run("a", "RUNNING"));
    vi.mocked(runsApi.cancelRun).mockResolvedValue(run("a", "CANCELLING"));
    vi.mocked(runsApi.listRuns).mockResolvedValue(page([run("a", "CANCELLED")]));
    let statusAfterAnswer: string | undefined;
    vi.mocked(runsApi.listRuns).mockImplementationOnce(async () => {
      statusAfterAnswer = useRunsStore.getState().runs[0].status;
      return page([run("a", "CANCELLED")]);
    });

    await useRunsStore.getState().stopRun("a");

    expect(runsApi.cancelRun).toHaveBeenCalledWith("a");
    expect(statusAfterAnswer, "the answer shows before the list is read again").toBe("CANCELLING");
    expect(useRunsStore.getState().runs[0].status).toBe("CANCELLED");
    expect(useRunsStore.getState().stoppingRunIds).toEqual({});
    expect(useRunsStore.getState().stopError).toBeNull();
  });

  it("shows the new status on the open run page as well", async () => {
    await listed(run("a", "RUNNING"));
    vi.mocked(runsApi.getRun).mockResolvedValue(run("a", "RUNNING"));
    vi.mocked(runsApi.getRunLogs).mockResolvedValue({ uuid: "a", logs: [], run_status: "RUNNING" });
    vi.mocked(runsApi.getRunSteps).mockResolvedValue({
      uuid: "a",
      steps: [],
      run_status: "RUNNING",
    });
    await useRunsStore.getState().refreshRunDetails("a");
    vi.mocked(runsApi.cancelRun).mockResolvedValue(run("a", "CANCELLING"));
    // The reads after the stop fail, so what shows is what the stop itself stored.
    vi.mocked(runsApi.getRun).mockRejectedValue(new Error("backend down"));

    await useRunsStore.getState().stopRun("a");

    const expanded = useRunsStore.getState().expandedRuns.a;
    expect(expanded.detail?.status).toBe("CANCELLING");
    expect(expanded.logs?.run_status).toBe("CANCELLING");
  });

  it("reports a refusal, and still reads the list again for the run's real status", async () => {
    await listed(run("a", "RUNNING"));
    vi.mocked(runsApi.cancelRun).mockRejectedValue(
      new ApiError(409, "The run has already finished (COMPLETED), so it cannot be stopped"),
    );
    vi.mocked(runsApi.listRuns).mockResolvedValue(page([run("a", "COMPLETED")]));

    await useRunsStore.getState().stopRun("a");

    expect(useRunsStore.getState().stopError).toEqual({
      runId: "a",
      message: "The run has already finished (COMPLETED), so it cannot be stopped",
    });
    expect(useRunsStore.getState().runs[0].status).toBe("COMPLETED");
    expect(useRunsStore.getState().stoppingRunIds).toEqual({});
  });

  it("sends one request for a run that is already being stopped", async () => {
    await listed(run("a", "RUNNING"));
    let answer: (value: GetRunResponse) => void = () => {};
    vi.mocked(runsApi.cancelRun).mockReturnValue(new Promise((resolve) => (answer = resolve)));

    const first = useRunsStore.getState().stopRun("a");
    expect(useRunsStore.getState().stoppingRunIds).toEqual({ a: true });
    await useRunsStore.getState().stopRun("a");
    answer(run("a", "CANCELLING"));
    await first;

    expect(runsApi.cancelRun).toHaveBeenCalledTimes(1);
  });
});

describe("copyRunToDraft", () => {
  const failed = (): GetRunResponse => ({
    ...run("a", "FAILED"),
    scenario: "scenario-a",
    inputs: { expansion_mode: "myopic" },
    settings: { cluster: { segments: 730 } },
  });

  async function withLoadedDetail() {
    vi.mocked(runsApi.getRun).mockResolvedValue(failed());
    vi.mocked(runsApi.getRunLogs).mockResolvedValue({ uuid: "a", logs: [], run_status: "FAILED" });
    vi.mocked(runsApi.getRunSteps).mockResolvedValue({
      uuid: "a",
      steps: [],
      run_status: "FAILED",
    });
    await useRunsStore.getState().refreshRunDetails("a");
    vi.mocked(runsApi.getRun).mockClear();
  }

  it("makes a draft from the run's loaded detail, without asking for the run again", async () => {
    useRunsStore.setState({ playbookDetails: { [playbook.id]: playbook } });
    await withLoadedDetail();

    const draftId = await useRunsStore.getState().copyRunToDraft("a", "Scenario A");

    expect(runsApi.getRun).not.toHaveBeenCalled();
    expect(useRunsStore.getState().drafts).toHaveLength(1);
    expect(useRunsStore.getState().drafts[0]).toMatchObject({
      id: draftId,
      projectId: project,
      playbook: playbook.id,
      dataRecord,
      scenarioId: "scenario-a",
      scenarioLabel: "Scenario A",
      inputs: { expansion_mode: "myopic" },
      settings: { cluster: { segments: 730 }, dispatch: {} },
    });
    expect(useRunsStore.getState().copyingRunIds).toEqual({});
    expect(useRunsStore.getState().copyError).toBeNull();
  });

  it("asks for a run that is not loaded, and for its playbook", async () => {
    vi.mocked(runsApi.getRun).mockResolvedValue(failed());
    vi.mocked(playbooksApi.getPlaybook).mockResolvedValue(playbook);

    const draftId = await useRunsStore.getState().copyRunToDraft("a", null);

    expect(runsApi.getRun).toHaveBeenCalledWith("a");
    expect(playbooksApi.getPlaybook).toHaveBeenCalledWith(playbook.id);
    expect(useRunsStore.getState().drafts.map((draft) => draft.id)).toEqual([draftId]);
  });

  it("says why a run could not be read, and makes no draft", async () => {
    vi.mocked(runsApi.getRun).mockRejectedValue(new ApiError(500, "backend down"));

    expect(await useRunsStore.getState().copyRunToDraft("a", null)).toBeNull();

    expect(useRunsStore.getState().copyError).toEqual({ runId: "a", message: "Backend down" });
    expect(useRunsStore.getState().drafts).toEqual([]);
    expect(useRunsStore.getState().copyingRunIds, "the button is offered again").toEqual({});

    useRunsStore.getState().clearCopyError();
    expect(useRunsStore.getState().copyError).toBeNull();
  });

  it("says that the library no longer has the run's playbook", async () => {
    vi.mocked(runsApi.getRun).mockResolvedValue({ ...failed(), playbook: "gone" });
    vi.mocked(playbooksApi.getPlaybook).mockRejectedValue(
      new ApiError(404, "Playbook 'gone' not found"),
    );

    expect(await useRunsStore.getState().copyRunToDraft("a", null)).toBeNull();

    expect(useRunsStore.getState().copyError).toEqual({
      runId: "a",
      message: "Playbook 'gone' not found",
    });
    expect(useRunsStore.getState().missingPlaybooks, "the button then says why it is off").toEqual({
      gone: true,
    });
  });

  it("makes no draft from an answer that arrives after the project changed", async () => {
    useRunsStore.setState({ playbookDetails: { [playbook.id]: playbook } });
    vi.mocked(runsApi.listRuns).mockResolvedValue(page([]));
    let answer: (value: GetRunResponse) => void = () => {};
    vi.mocked(runsApi.getRun).mockReturnValue(new Promise((resolve) => (answer = resolve)));

    const copy = useRunsStore.getState().copyRunToDraft("a", null);
    await useRunsStore.getState().init("project-2", "ada");
    answer(failed());

    expect(await copy).toBeNull();
    expect(useRunsStore.getState().drafts, "the draft would be of the project left").toEqual([]);
    expect(useRunsStore.getState().copyError).toBeNull();
    expect(useRunsStore.getState().copyingRunIds).toEqual({});
  });

  it("reports no failure of a copy the project change overtook", async () => {
    let fail: (reason: Error) => void = () => {};
    vi.mocked(runsApi.listRuns).mockResolvedValue(page([]));
    vi.mocked(runsApi.getRun).mockReturnValue(new Promise((_resolve, reject) => (fail = reject)));

    const copy = useRunsStore.getState().copyRunToDraft("a", null);
    await useRunsStore.getState().init("project-2", "ada");
    fail(new Error("backend down"));

    expect(await copy).toBeNull();
    expect(useRunsStore.getState().copyError).toBeNull();
  });

  it("makes one draft for a run that is already being copied", async () => {
    useRunsStore.setState({ playbookDetails: { [playbook.id]: playbook } });
    let answer: (value: GetRunResponse) => void = () => {};
    vi.mocked(runsApi.getRun).mockReturnValue(new Promise((resolve) => (answer = resolve)));

    const first = useRunsStore.getState().copyRunToDraft("a", null);
    expect(useRunsStore.getState().copyingRunIds).toEqual({ a: true });
    expect(await useRunsStore.getState().copyRunToDraft("a", null)).toBeNull();
    answer(failed());
    await first;

    expect(useRunsStore.getState().drafts).toHaveLength(1);
  });
});

describe("renameRun", () => {
  const named = (uuid: string, name: string | null): GetRunResponse => ({ ...run(uuid), name });

  async function listed(...items: GetRunResponse[]) {
    vi.mocked(runsApi.listRuns).mockResolvedValue(page(items));
    await useRunsStore.getState().init(project, "ada");
  }

  async function opened(item: GetRunResponse) {
    vi.mocked(runsApi.getRun).mockResolvedValue(item);
    vi.mocked(runsApi.getRunLogs).mockResolvedValue({
      uuid: item.uuid,
      logs: [],
      run_status: "COMPLETED",
    });
    vi.mocked(runsApi.getRunSteps).mockResolvedValue({
      uuid: item.uuid,
      steps: [],
      run_status: "COMPLETED",
    });
    await useRunsStore.getState().refreshRunDetails(item.uuid);
  }

  it("shows the name the backend stored in the list, on the run page and on a looked-up run", async () => {
    await listed(run("a"), run("b"));
    await opened(run("a"));
    vi.mocked(runsApi.getProjectRun).mockResolvedValue(run("a"));
    await useRunsStore.getState().lookUpRun("a");
    vi.mocked(runsApi.renameRun).mockResolvedValue({ uuid: "a", name: "Base case" });

    const saved = await useRunsStore.getState().renameRun("a", " Base case ");

    const state = useRunsStore.getState();
    expect(saved).toBe(true);
    expect(runsApi.renameRun).toHaveBeenCalledWith("a", " Base case ");
    expect(
      state.runs.map((item) => item.name),
      "the trimmed name of the answer, and only on the renamed run",
    ).toEqual(["Base case", null]);
    expect(state.expandedRuns.a.detail?.name).toBe("Base case");
    expect(state.lookedUpRun?.run?.name).toBe("Base case");
    expect(state.renamingRunIds).toEqual({});
    expect(state.renameError).toBeNull();
  });

  it("reports a refusal and keeps the name the run had", async () => {
    await listed(named("a", "Old name"));
    vi.mocked(runsApi.renameRun).mockRejectedValue(new ApiError(422, "Name is too long"));

    const saved = await useRunsStore.getState().renameRun("a", "New name");

    const state = useRunsStore.getState();
    expect(saved).toBe(false);
    expect(state.renameError).toEqual({ runId: "a", message: "Name is too long" });
    expect(state.runs[0].name).toBe("Old name");
    expect(state.renamingRunIds).toEqual({});
  });

  it("forgets the last refusal when another rename is made or it is dismissed", async () => {
    await listed(run("a"));
    vi.mocked(runsApi.renameRun).mockRejectedValueOnce(new Error("backend down"));
    await useRunsStore.getState().renameRun("a", "New name");
    expect(useRunsStore.getState().renameError?.message).toBe("Backend down");

    useRunsStore.getState().clearRenameError();
    expect(useRunsStore.getState().renameError).toBeNull();

    vi.mocked(runsApi.renameRun).mockRejectedValueOnce(new Error("backend down"));
    await useRunsStore.getState().renameRun("a", "New name");
    vi.mocked(runsApi.renameRun).mockResolvedValue({ uuid: "a", name: "New name" });
    await useRunsStore.getState().renameRun("a", "New name");
    expect(useRunsStore.getState().renameError, "a rename that worked leaves none").toBeNull();
  });

  it("sends one request for a run that is already being renamed", async () => {
    await listed(run("a"));
    let answer: (value: { uuid: string; name: string }) => void = () => {};
    vi.mocked(runsApi.renameRun).mockReturnValue(new Promise((resolve) => (answer = resolve)));

    const first = useRunsStore.getState().renameRun("a", "First");
    expect(useRunsStore.getState().renamingRunIds).toEqual({ a: true });
    const second = await useRunsStore.getState().renameRun("a", "Second");
    answer({ uuid: "a", name: "First" });

    expect(second, "the second rename says it did not save").toBe(false);
    expect(await first).toBe(true);
    expect(runsApi.renameRun).toHaveBeenCalledTimes(1);
    expect(useRunsStore.getState().runs[0].name).toBe("First");
  });

  it("renames two runs at once", async () => {
    await listed(run("a"), run("b"));
    vi.mocked(runsApi.renameRun).mockImplementation(async (uuid, name) => ({ uuid, name }));

    await Promise.all([
      useRunsStore.getState().renameRun("a", "First"),
      useRunsStore.getState().renameRun("b", "Second"),
    ]);

    expect(useRunsStore.getState().runs.map((item) => item.name)).toEqual(["First", "Second"]);
  });

  it("keeps the new name when a list read that started before the rename answers after it", async () => {
    await listed(named("a", "Old name"), run("b"));
    let answerList: (value: ListRunsResponse) => void = () => {};
    vi.mocked(runsApi.listRuns).mockReturnValue(new Promise((resolve) => (answerList = resolve)));
    const refresh = useRunsStore.getState().refresh();
    vi.mocked(runsApi.renameRun).mockResolvedValue({ uuid: "a", name: "New name" });
    await useRunsStore.getState().renameRun("a", "New name");

    answerList(page([named("a", "Old name"), named("b", "Named elsewhere")]));
    await refresh;

    expect(
      useRunsStore.getState().runs.map((item) => item.name),
      "the read's old name of the renamed run is dropped, its news of another run is kept",
    ).toEqual(["New name", "Named elsewhere"]);
  });

  it("keeps the new name when a read of the run page that started before the rename answers after it", async () => {
    await listed(named("a", "Old name"));
    await opened(named("a", "Old name"));
    let answerRun: (value: GetRunResponse) => void = () => {};
    vi.mocked(runsApi.getRun).mockReturnValue(new Promise((resolve) => (answerRun = resolve)));
    const refresh = useRunsStore.getState().refreshRunDetails("a");
    vi.mocked(runsApi.renameRun).mockResolvedValue({ uuid: "a", name: "New name" });
    await useRunsStore.getState().renameRun("a", "New name");

    answerRun(named("a", "Old name"));
    await refresh;

    expect(useRunsStore.getState().expandedRuns.a.detail?.name).toBe("New name");
  });

  it("keeps the new name when a lookup that started before the rename answers after it", async () => {
    let answerLookup: (value: GetRunResponse) => void = () => {};
    vi.mocked(runsApi.getProjectRun).mockReturnValue(
      new Promise((resolve) => (answerLookup = resolve)),
    );
    const lookup = useRunsStore.getState().lookUpRun("a");
    vi.mocked(runsApi.renameRun).mockResolvedValue({ uuid: "a", name: "New name" });
    await useRunsStore.getState().renameRun("a", "New name");

    answerLookup(named("a", "Old name"));
    await lookup;

    expect(useRunsStore.getState().lookedUpRun?.run?.name).toBe("New name");
  });

  it("takes the name of a read that started after the rename, as another tab may have renamed the run again", async () => {
    await listed(run("a"));
    vi.mocked(runsApi.renameRun).mockResolvedValue({ uuid: "a", name: "New name" });
    await useRunsStore.getState().renameRun("a", "New name");
    vi.mocked(runsApi.listRuns).mockResolvedValue(page([named("a", "Newer name")]));

    await useRunsStore.getState().refresh();

    expect(useRunsStore.getState().runs[0].name).toBe("Newer name");
  });
});

describe("playbooks", () => {
  it("loads the list once", async () => {
    vi.mocked(playbooksApi.listPlaybooks).mockResolvedValue({
      items: [{ id: "a", name: "A", description: "", steps: [] }],
      total: 1,
    });

    await useRunsStore.getState().loadPlaybooks();
    await useRunsStore.getState().loadPlaybooks();

    expect(playbooksApi.listPlaybooks).toHaveBeenCalledTimes(1);
    expect(useRunsStore.getState().playbooksStatus).toBe("ready");
  });

  it("can load again after an error", async () => {
    vi.mocked(playbooksApi.listPlaybooks).mockRejectedValueOnce(new Error("offline"));
    vi.mocked(playbooksApi.listPlaybooks).mockResolvedValueOnce({
      items: [],
      total: 0,
    });

    await useRunsStore.getState().loadPlaybooks();
    expect(useRunsStore.getState().playbooksError).toBe("Offline");

    await useRunsStore.getState().loadPlaybooks();
    expect(useRunsStore.getState().playbooksStatus).toBe("ready");
  });

  it("asks for a playbook's detail once however often it is wanted", async () => {
    vi.mocked(playbooksApi.getPlaybook).mockResolvedValue(playbook);

    await Promise.all([
      useRunsStore.getState().loadPlaybookDetail(playbook.id),
      useRunsStore.getState().loadPlaybookDetail(playbook.id),
    ]);
    await useRunsStore.getState().loadPlaybookDetail(playbook.id);

    expect(playbooksApi.getPlaybook).toHaveBeenCalledTimes(1);
    expect(useRunsStore.getState().playbookDetails[playbook.id]).toBe(playbook);
  });

  it.each([
    [new ApiError(404, "Playbook 'expand' not found"), { expand: true }],
    [new ApiError(500, "Internal error"), {}],
  ])("marks a playbook the library no longer has as missing", async (error, missing) => {
    vi.mocked(playbooksApi.getPlaybook).mockRejectedValueOnce(error);

    await useRunsStore.getState().loadPlaybookDetail("expand");

    expect(useRunsStore.getState().missingPlaybooks).toEqual(missing);
    expect(useRunsStore.getState().playbookDetailErrors.expand).toBe(error.message);
  });
});

describe("prepareNewRun", () => {
  it("preselects and starts a new form each time", () => {
    useRunsStore.getState().prepareNewRun({ scenario: "s", playbook: "p", focus: "scenario" });
    const first = useRunsStore.getState();
    expect([first.selectedScenario, first.selectedPlaybook]).toEqual(["s", "p"]);

    useRunsStore.getState().prepareNewRun();
    const second = useRunsStore.getState();
    expect([second.selectedScenario, second.selectedPlaybook]).toEqual([null, null]);
    expect(first.newRunFocus).toBe("scenario");
    expect(second.newRunFocus).toBeUndefined();
    expect(second.newRunSession).toBe(first.newRunSession + 1);
  });
});

describe("publishing results of completed runs", () => {
  it("posts for a run first seen as completed in a loaded page", async () => {
    vi.mocked(runsApi.listRuns).mockResolvedValue(page([run("done"), run("busy", "RUNNING")]));

    await useRunsStore.getState().refresh();

    expect(runsApi.publishRunResults).toHaveBeenCalledWith(project, "done");
    expect(runsApi.publishRunResults).not.toHaveBeenCalledWith(project, "busy");
  });
});
