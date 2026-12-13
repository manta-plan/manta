// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { beforeEach, describe, expect, it, vi } from "vitest";
import fixture from "../../playbook-config/__fixtures__/playbook-detail.json";
import { getInitialSettings } from "../../playbook-config/steps";
import type {
  PlaybookDetail,
  PlaybookIssue,
  RunInputs,
  ValidatePlaybookConfigResponse,
} from "../../../utils/playbookTypes";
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
vi.mock("../../playbooks/api", () => ({
  getPlaybook: vi.fn(),
  listPlaybooks: vi.fn(),
  validatePlaybookConfig: vi.fn(),
}));

import { ApiError } from "../../../api/manta";
import * as runsApi from "../api";
import * as playbooksApi from "../../playbooks/api";
import { runsPageSize, useRunsStore } from "../store/runs-store";

const playbook = fixture as unknown as PlaybookDetail;
const defaultSettings = getInitialSettings(playbook);
const validPlan: ValidatePlaybookConfigResponse = {
  valid: true,
  issues: [],
  skipped_steps: [["expansion_myopic"]],
  resolved_settings: {},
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

function run(uuid: string, status = "COMPLETED", name: string | null = null): GetRunResponse {
  return {
    uuid,
    project_uuid: project,
    playbook: playbook.name,
    name,
    status,
    created_at: "2026-11-01T10:00:00Z",
    start_time: "2026-11-01T10:00:05Z",
    end_time: "2026-11-01T10:02:10Z",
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

function newDraft(settings = defaultSettings, inputs: RunInputs = {}) {
  return useRunsStore.getState().createDraft({
    projectId: project,
    playbook: playbook.name,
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
  it("asks the backend for the selected states, back on the first page and without a search", async () => {
    vi.mocked(runsApi.listRuns).mockResolvedValue(page([run("a", "FAILED")]));
    useRunsStore.setState({ runsOffset: 20, searchRunId: "x", activeSearchRunId: "x" });

    await useRunsStore.getState().setSelectedStatuses(["FAILED", "CRASHED"]);

    expect(runsApi.listRuns).toHaveBeenCalledWith(project, {
      limit: runsPageSize,
      offset: 0,
      statuses: ["FAILED", "CRASHED"],
    });
    expect(useRunsStore.getState().activeSearchRunId).toBe("");
    expect(useRunsStore.getState().searchRunId).toBe("");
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
  it("looks a run up by its UUID and clears the status filter", async () => {
    vi.mocked(runsApi.getProjectRun).mockResolvedValue(run("abc"));
    useRunsStore.setState({ selectedStatuses: ["FAILED"], searchRunId: "  abc " });

    await useRunsStore.getState().submitSearch();

    const state = useRunsStore.getState();
    expect(runsApi.getProjectRun).toHaveBeenCalledWith(project, "abc");
    expect(state.selectedStatuses).toEqual([]);
    expect(state.activeSearchRunId).toBe("abc");
    expect(state.runs.map((item) => item.id)).toEqual(["abc"]);
  });

  it("shows no run when the UUID is unknown", async () => {
    vi.mocked(runsApi.getProjectRun).mockResolvedValue(null);
    useRunsStore.setState({ searchRunId: "nope" });

    await useRunsStore.getState().submitSearch();

    expect(useRunsStore.getState().runs).toEqual([]);
    expect(useRunsStore.getState().runsTotal).toBe(0);
  });

  it("returns to the list when the search is empty", async () => {
    vi.mocked(runsApi.listRuns).mockResolvedValue(page([run("a")]));
    useRunsStore.setState({ searchRunId: "  ", activeSearchRunId: "old" });

    await useRunsStore.getState().submitSearch();

    expect(useRunsStore.getState().activeSearchRunId).toBe("");
    expect(runsApi.listRuns).toHaveBeenCalled();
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
    const first = newDraft(defaultSettings, inputs);
    const second = newDraft();

    expect(useRunsStore.getState().drafts.map((draft) => draft.id)).toEqual([second.id, first.id]);
    expect(first.inputs).toEqual(inputs);
    expect(first.inputs).not.toBe(inputs);
    expect(first.settings).toEqual(defaultSettings);
    expect(first.settings).not.toBe(defaultSettings);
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
    const draft = newDraft(defaultSettings, { expansion_mode: "overnight" });
    useRunsStore.setState({ startError: "This configuration cannot be run yet." });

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
    const draft = newDraft(defaultSettings, { expansion_mode: "overnight" });

    await useRunsStore.getState().planDraft(draft.id);

    expect(playbooksApi.validatePlaybookConfig).toHaveBeenCalledWith(playbook.name, {
      inputs: { expansion_mode: "overnight" },
      settings: {},
    });
    expect(useRunsStore.getState().draftSkippedSteps[draft.id]).toEqual(["expansion_myopic"]);
  });

  it("drops the last plan when the answer has issues, and keeps the issues about the draft", async () => {
    const draft = newDraft();
    const resolved = { dispatch: { optimize_config: { solver_name: "highs" } } };
    vi.mocked(playbooksApi.validatePlaybookConfig).mockResolvedValue({
      ...validPlan,
      resolved_settings: resolved,
    });
    await useRunsStore.getState().planDraft(draft.id);
    expect(useRunsStore.getState().resolvedSettings[draft.id]).toEqual(resolved);

    const ofInput = { ...noPlanIssue, kind: "inputs", input_path: ["expansion_mode"] };
    const ofStep = { ...noPlanIssue, kind: "dims", step_path: ["expansion_myopic"] };
    const ofDefaults = { ...noPlanIssue, kind: "config", step_path: ["cluster"] };
    vi.mocked(playbooksApi.validatePlaybookConfig).mockResolvedValue({
      valid: false,
      issues: [ofInput, ofStep, ofDefaults],
      skipped_steps: null,
      resolved_settings: null,
    });
    await useRunsStore.getState().planDraft(draft.id);

    const state = useRunsStore.getState();
    expect(state.draftSkippedSteps[draft.id], "no step is known to be skipped").toEqual([]);
    expect(state.resolvedSettings[draft.id], "no setting is known to be resolved").toEqual({});
    expect(
      state.draftPlanIssues[draft.id],
      "a config issue is about the settings the check leaves out",
    ).toEqual([ofInput, ofStep]);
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
    useRunsStore.setState({ playbookDetails: { [playbook.name]: playbook } });
    vi.mocked(playbooksApi.validatePlaybookConfig).mockResolvedValue(validPlan);
    vi.mocked(runsApi.createRun).mockResolvedValue({
      uuid: "run-1",
      project_uuid: project,
      name: null,
      created_at: "2026-11-01T10:00:00Z",
    });
    vi.mocked(runsApi.listRuns).mockResolvedValue(page([run("run-1", "SCHEDULED")]));
  }

  it("sends the inputs and settings it checked, removes the draft and refreshes the list", async () => {
    ready();
    const inputs = { expansion_mode: "overnight" };
    const draft = newDraft(defaultSettings, inputs);

    const uuid = await useRunsStore.getState().startDraft(draft.id);

    expect(uuid).toBe("run-1");
    expect(playbooksApi.validatePlaybookConfig).toHaveBeenCalledWith(playbook.name, {
      inputs,
      settings: playbook.default_settings,
    });
    expect(runsApi.createRun).toHaveBeenCalledWith(project, {
      playbook: playbook.name,
      inputs,
      settings: playbook.default_settings,
      dataRecord,
    });
    expect(useRunsStore.getState().drafts).toEqual([]);
    expect(useRunsStore.getState().runs.map((item) => item.id)).toEqual(["run-1"]);
    expect(useRunsStore.getState().startingDraftId).toBeNull();
  });

  it("keeps the draft when the backend refuses the run", async () => {
    ready();
    vi.mocked(runsApi.createRun).mockRejectedValue(new Error("revision missing"));
    const draft = newDraft();

    const uuid = await useRunsStore.getState().startDraft(draft.id);

    expect(uuid).toBeNull();
    expect(useRunsStore.getState().drafts).toHaveLength(1);
    expect(useRunsStore.getState().startError).toBe("Revision missing");
    expect(useRunsStore.getState().startingDraftId).toBeNull();
  });

  it("does not send a draft with a step error", async () => {
    ready();
    const draft = newDraft({ ...defaultSettings, cluster: { name: "hourly", n_hours: 2.5 } });

    expect(await useRunsStore.getState().startDraft(draft.id)).toBeNull();

    expect(playbooksApi.validatePlaybookConfig).not.toHaveBeenCalled();
    expect(runsApi.createRun).not.toHaveBeenCalled();
    expect(useRunsStore.getState().startError).toBe(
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
    });
    const draft = newDraft();

    expect(await useRunsStore.getState().startDraft(draft.id)).toBeNull();

    expect(runsApi.createRun).not.toHaveBeenCalled();
    expect(useRunsStore.getState().startIssues).toEqual(issues);
    expect(useRunsStore.getState().drafts).toHaveLength(1);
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
        playbookDetails: { [playbook.name]: { ...playbook, doc: { ...playbook.doc, steps } } },
      });
      vi.mocked(playbooksApi.validatePlaybookConfig).mockResolvedValue({
        ...validPlan,
        resolved_settings: { cluster: { ...cluster, segments: null } },
      });
      const draft = newDraft({ ...defaultSettings, cluster });

      expect(await useRunsStore.getState().startDraft(draft.id)).toBe(expectedUuid);
      expect(useRunsStore.getState().startError).toBe(expectedError);
    },
  );

  it("waits for the playbook", async () => {
    const draft = newDraft();

    expect(await useRunsStore.getState().startDraft(draft.id)).toBeNull();

    expect(useRunsStore.getState().startError).toMatch(/still loading/);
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
        start_time: "2026-11-01T10:00:00Z",
        end_time: "2026-11-01T10:01:00Z",
        message: "ValueError: no buses",
        output: null,
      },
      {
        name: "expand",
        block: "expand_capacity",
        status: "SKIPPED",
        start_time: null,
        end_time: null,
        message: null,
        output: null,
      },
    ],
  };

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

  it("keeps a name renamed while the details were being read", async () => {
    vi.mocked(runsApi.listRuns).mockResolvedValue(page([run("a", "COMPLETED", "Old name")]));
    await useRunsStore.getState().init(project, "ada");
    let answer: (value: GetRunResponse) => void = () => {};
    vi.mocked(runsApi.getRun).mockReturnValue(new Promise((resolve) => (answer = resolve)));
    vi.mocked(runsApi.getRunLogs).mockResolvedValue({
      uuid: "a",
      logs: [],
      run_status: "COMPLETED",
    });
    vi.mocked(runsApi.getRunSteps).mockResolvedValue({
      uuid: "a",
      steps: [],
      run_status: "COMPLETED",
    });
    vi.mocked(runsApi.renameRun).mockResolvedValue({ uuid: "a", name: "Base case" });

    const refreshing = useRunsStore.getState().refreshRunDetails("a");
    await useRunsStore.getState().renameRun("a", "Base case");
    answer(run("a", "COMPLETED", "Old name"));
    await refreshing;

    const state = useRunsStore.getState();
    expect(state.runs[0].name).toBe("Base case");
    expect(state.expandedRuns.a.detail?.name).toBe("Base case");

    vi.mocked(runsApi.getRun).mockResolvedValue(run("a", "COMPLETED", "Server name"));
    await useRunsStore.getState().refreshRunDetails("a");

    expect(useRunsStore.getState().runs[0].name).toBe("Server name");
    expect(useRunsStore.getState().expandedRuns.a.detail?.name).toBe("Server name");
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

    expect(playbooksApi.validatePlaybookConfig).toHaveBeenCalledWith(playbook.name, {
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
      expect(expanded.stepLogs).toEqual({ constructor: ["constructor line 1"] });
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

describe("renameRun", () => {
  async function listed(...items: GetRunResponse[]) {
    vi.mocked(runsApi.listRuns).mockResolvedValue(page(items));
    await useRunsStore.getState().init(project, "ada");
  }

  it("shows a run under its own name, and under its playbook's while it has none", async () => {
    vi.mocked(runsApi.listRuns).mockResolvedValue(
      page([run("named", "COMPLETED", "Base case"), run("unnamed")]),
    );

    await useRunsStore.getState().init(project, "ada");

    expect(useRunsStore.getState().runs.map((item) => item.name)).toEqual([
      "Base case",
      playbook.name,
    ]);
  });

  it("saves the trimmed name and shows it in the list and on the open run", async () => {
    await listed(run("a"));
    vi.mocked(runsApi.getRun).mockResolvedValue(run("a"));
    vi.mocked(runsApi.getRunLogs).mockResolvedValue({ uuid: "a", logs: [], run_status: "RUNNING" });
    vi.mocked(runsApi.getRunSteps).mockResolvedValue({
      uuid: "a",
      steps: [],
      run_status: "RUNNING",
    });
    await useRunsStore.getState().refreshRunDetails("a");
    vi.mocked(runsApi.renameRun).mockResolvedValue({ uuid: "a", name: "Base case" });

    const saved = await useRunsStore.getState().renameRun("a", "  Base case  ");

    const state = useRunsStore.getState();
    expect(saved).toBe(true);
    expect(runsApi.renameRun).toHaveBeenCalledWith("a", "Base case");
    expect(state.runs[0].name).toBe("Base case");
    expect(state.expandedRuns.a.detail?.name).toBe("Base case");
    expect(state.renameError).toBeNull();
    expect(state.renamingRunIds).toEqual({});
  });

  it("shows a name renamed elsewhere in the cached detail once the list is read again", async () => {
    await listed(run("a", "COMPLETED", "Old"));
    vi.mocked(runsApi.getRun).mockResolvedValue(run("a", "COMPLETED", "Old"));
    vi.mocked(runsApi.getRunLogs).mockResolvedValue({
      uuid: "a",
      logs: [],
      run_status: "COMPLETED",
    });
    vi.mocked(runsApi.getRunSteps).mockResolvedValue({
      uuid: "a",
      steps: [],
      run_status: "COMPLETED",
    });
    await useRunsStore.getState().refreshRunDetails("a");

    vi.mocked(runsApi.listRuns).mockResolvedValue(page([run("a", "COMPLETED", "New")]));
    await useRunsStore.getState().refresh();

    const state = useRunsStore.getState();
    expect(state.runs[0].name).toBe("New");
    expect(
      state.expandedRuns.a.detail?.name,
      "the cached detail takes the list's newer name, so reopening the run shows it",
    ).toBe("New");
  });

  it("keeps a name renamed while the list was being read", async () => {
    await listed(run("a", "COMPLETED", "Old"));
    vi.mocked(runsApi.getRun).mockResolvedValue(run("a", "COMPLETED", "Old"));
    vi.mocked(runsApi.getRunLogs).mockResolvedValue({
      uuid: "a",
      logs: [],
      run_status: "COMPLETED",
    });
    vi.mocked(runsApi.getRunSteps).mockResolvedValue({
      uuid: "a",
      steps: [],
      run_status: "COMPLETED",
    });
    await useRunsStore.getState().refreshRunDetails("a");

    let answer: (value: ListRunsResponse) => void = () => {};
    vi.mocked(runsApi.listRuns).mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
    const refreshing = useRunsStore.getState().refresh();
    vi.mocked(runsApi.renameRun).mockResolvedValue({ uuid: "a", name: "Base case" });
    await useRunsStore.getState().renameRun("a", "Base case");
    answer(page([run("a", "COMPLETED", "Old")]));
    await refreshing;

    const state = useRunsStore.getState();
    expect(state.runs[0].name).toBe("Base case");
    expect(
      state.expandedRuns.a.detail?.name,
      "a list read from before the rename does not put the old name back",
    ).toBe("Base case");
  });

  it("keeps a newer detail name when an older list read answers last", async () => {
    await listed(run("a", "COMPLETED", "Old"));

    let answerList: (value: ListRunsResponse) => void = () => {};
    vi.mocked(runsApi.listRuns).mockReturnValueOnce(
      new Promise((resolve) => (answerList = resolve)),
    );
    const refreshingList = useRunsStore.getState().refresh();

    vi.mocked(runsApi.getRun).mockResolvedValue(run("a", "COMPLETED", "New"));
    vi.mocked(runsApi.getRunLogs).mockResolvedValue({
      uuid: "a",
      logs: [],
      run_status: "COMPLETED",
    });
    vi.mocked(runsApi.getRunSteps).mockResolvedValue({
      uuid: "a",
      steps: [],
      run_status: "COMPLETED",
    });
    await useRunsStore.getState().refreshRunDetails("a");

    answerList(page([run("a", "COMPLETED", "Old")]));
    await refreshingList;

    const state = useRunsStore.getState();
    expect(state.runs[0].name, "the older list read keeps the detail's newer name").toBe("New");
    expect(
      state.expandedRuns.a.detail?.name,
      "the older list read does not put its name back in the cached detail",
    ).toBe("New");
  });

  it("keeps a newer list name when an older detail read answers last", async () => {
    await listed(run("a", "COMPLETED", "Old"));

    let answerDetail: (value: GetRunResponse) => void = () => {};
    vi.mocked(runsApi.getRun).mockReturnValueOnce(
      new Promise((resolve) => (answerDetail = resolve)),
    );
    vi.mocked(runsApi.getRunLogs).mockResolvedValue({
      uuid: "a",
      logs: [],
      run_status: "COMPLETED",
    });
    vi.mocked(runsApi.getRunSteps).mockResolvedValue({
      uuid: "a",
      steps: [],
      run_status: "COMPLETED",
    });
    const refreshingDetails = useRunsStore.getState().refreshRunDetails("a");

    vi.mocked(runsApi.listRuns).mockResolvedValue(page([run("a", "COMPLETED", "New")]));
    await useRunsStore.getState().refresh();

    answerDetail(run("a", "COMPLETED", "Old"));
    await refreshingDetails;

    const state = useRunsStore.getState();
    expect(state.runs[0].name, "the older detail read keeps the list's newer name").toBe("New");
    expect(
      state.expandedRuns.a.detail?.name,
      "the older detail read does not put its name back in the cached detail",
    ).toBe("New");
  });

  it("shows a refreshed detail's name for a run that is not on the loaded page", async () => {
    await listed(run("b", "COMPLETED", "Other"));
    vi.mocked(runsApi.getProjectRun).mockResolvedValue(run("a", "COMPLETED", "Old"));
    await useRunsStore.getState().lookUpRun("a");
    vi.mocked(runsApi.getRun).mockResolvedValue(run("a", "COMPLETED", "New"));
    vi.mocked(runsApi.getRunLogs).mockResolvedValue({
      uuid: "a",
      logs: [],
      run_status: "COMPLETED",
    });
    vi.mocked(runsApi.getRunSteps).mockResolvedValue({
      uuid: "a",
      steps: [],
      run_status: "COMPLETED",
    });

    await useRunsStore.getState().refreshRunDetails("a");

    const state = useRunsStore.getState();
    expect(
      state.lookedUpRun?.run?.name,
      "the looked-up run takes the detail's name, so the run page shows the refreshed one",
    ).toBe("New");
    expect(state.expandedRuns.a.detail?.name).toBe("New");
  });

  it("keeps the name and reports why when the backend refuses", async () => {
    await listed(run("a"));
    vi.mocked(runsApi.renameRun).mockRejectedValue(new Error("backend down"));

    const saved = await useRunsStore.getState().renameRun("a", "Base case");

    const state = useRunsStore.getState();
    expect(saved).toBe(false);
    expect(state.runs[0].name).toBe(playbook.name);
    expect(state.renameError).toEqual({ runId: "a", message: "Backend down" });
    expect(state.renamingRunIds).toEqual({});
  });

  it("sends nothing for a blank name", async () => {
    await listed(run("a"));

    expect(await useRunsStore.getState().renameRun("a", "   ")).toBe(false);
    expect(runsApi.renameRun).not.toHaveBeenCalled();
  });

  it("sends one request while a rename of the run is already in flight", async () => {
    await listed(run("a"));
    let answer: (value: { uuid: string; name: string }) => void = () => {};
    vi.mocked(runsApi.renameRun).mockReturnValue(new Promise((resolve) => (answer = resolve)));

    const first = useRunsStore.getState().renameRun("a", "Base case");
    expect(useRunsStore.getState().renamingRunIds).toEqual({ a: true });
    expect(await useRunsStore.getState().renameRun("a", "Other")).toBe(false);
    answer({ uuid: "a", name: "Base case" });
    await first;

    expect(runsApi.renameRun).toHaveBeenCalledTimes(1);
  });
});

describe("playbooks", () => {
  it("loads the list once", async () => {
    vi.mocked(playbooksApi.listPlaybooks).mockResolvedValue({
      items: [{ name: "a", steps: [] }],
      total: 1,
    });

    await useRunsStore.getState().loadPlaybooks();
    await useRunsStore.getState().loadPlaybooks();

    expect(playbooksApi.listPlaybooks).toHaveBeenCalledTimes(1);
    expect(useRunsStore.getState().playbooksStatus).toBe("ready");
  });

  it("can load again after an error", async () => {
    vi.mocked(playbooksApi.listPlaybooks).mockRejectedValueOnce(new Error("offline"));
    vi.mocked(playbooksApi.listPlaybooks).mockResolvedValueOnce({ items: [], total: 0 });

    await useRunsStore.getState().loadPlaybooks();
    expect(useRunsStore.getState().playbooksError).toBe("Offline");

    await useRunsStore.getState().loadPlaybooks();
    expect(useRunsStore.getState().playbooksStatus).toBe("ready");
  });

  it("asks for a playbook's detail once however often it is wanted", async () => {
    vi.mocked(playbooksApi.getPlaybook).mockResolvedValue(playbook);

    await Promise.all([
      useRunsStore.getState().loadPlaybookDetail(playbook.name),
      useRunsStore.getState().loadPlaybookDetail(playbook.name),
    ]);
    await useRunsStore.getState().loadPlaybookDetail(playbook.name);

    expect(playbooksApi.getPlaybook).toHaveBeenCalledTimes(1);
    expect(useRunsStore.getState().playbookDetails[playbook.name]).toBe(playbook);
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
    useRunsStore.getState().prepareNewRun({ scenario: "s", playbook: "p" });
    const first = useRunsStore.getState();
    expect([first.selectedScenario, first.selectedPlaybook]).toEqual(["s", "p"]);

    useRunsStore.getState().prepareNewRun();
    const second = useRunsStore.getState();
    expect([second.selectedScenario, second.selectedPlaybook]).toEqual([null, null]);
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
