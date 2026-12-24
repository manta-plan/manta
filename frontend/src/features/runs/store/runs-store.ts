// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { create } from "zustand";
import { ApiError } from "../../../api/manta";
import { buildSettings } from "../../playbook-config/buildSettings";
import { getPlaybook, listPlaybooks, validatePlaybookConfig } from "../../playbooks/api";
import type {
  PlaybookDetail,
  PlaybookIssue,
  PlaybookSummary,
  RunInputs,
  RunSettings,
  StepSettings,
  ValidatePlaybookConfigRequest,
} from "../../../utils/playbookTypes";
import {
  cancelRun,
  createRun,
  getProjectRun,
  getRun,
  getRunLogs,
  getRunSteps,
  getRunSummary,
  listRuns,
} from "../api";
import { loadDrafts, saveDrafts } from "../draft-storage";
import { toRecordRequest } from "../record-request";
import { currentDataRecord } from "../run-revision";
import { toMessage } from "../../../utils/text";
import { appendLogLines, getStepLogLines } from "../run-draft";
import { publishCompletedRuns } from "../publish-run-results";
import { normalizeRunStatus } from "../status";
import { splitStatusFilter } from "../status-groups";
import { runDurationSeconds } from "../utils";
import type {
  DataRecordChoice,
  DraftCheck,
  ExpandedRunState,
  GetRunResponse,
  GetRunSummaryResponse,
  RunDraft,
  RunListItem,
  RunStatus,
  RunStep,
} from "../types";

export const runsPageSize = 10;
/** The longest search the backend accepts (ListRunsRequest.search); a longer one is a 422. */
export const runSearchMaxLength = 200;
const draftIdPrefix = "draft-";
// A text field changes with every key: an edited draft is checked once the typing pauses.
const checkDelayMs = 300;
/** The key in `draftChecks` of the inputs in the New Run panel, which are not a draft yet. */
export const newRunCheckKey = "new-run";
export const emptyRunSummary: GetRunSummaryResponse = { total: 0, statuses: {} };

export type NewDraftInput = Omit<RunDraft, "id" | "createdAt">;

type LoadStatus = "idle" | "loading" | "ready" | "error";

/** Whether `id` is of a draft: its prefix tells it from the UUID of a run in the URL. */
export function isDraftId(id: string): boolean {
  return id.startsWith(draftIdPrefix);
}

export function getDraftStartError(state: RunsState, draftId: string) {
  return state.startError?.draftId === draftId ? state.startError : null;
}

export type NewRunSelection = {
  scenario?: string | null;
  playbook?: string | null;
  focus?: "scenario" | "playbook";
};

export type RunsState = {
  /** The project the Run tab is open in; null until init. */
  projectId: string | null;
  /** Who started the runs listed; the backend does not say. */
  owner: string;

  // The backend page: the source of truth for runs. The sidebar, stats and table all read it.
  runs: RunListItem[];
  runsTotal: number;
  runsOffset: number;
  runSummary: GetRunSummaryResponse;
  isRefreshingRuns: boolean;
  runsError: string | null;
  selectedStatuses: RunStatus[];
  /** What the search box holds. */
  searchText: string;
  /**
   * The search that is applied; "" for none. The backend looks for it in a run's UUID, playbook,
   * data record and scenario, and the sidebar in a draft's (see draftMatchesSearch).
   */
  activeSearch: string;
  expandedRunId: string | null;
  expandedRuns: Record<string, ExpandedRunState>;
  /** A run opened by its URL that is not on the page loaded; null if the backend has none. */
  lookedUpRun: { id: string; run: RunListItem | null; error: string | null } | null;

  playbooks: PlaybookSummary[];
  playbooksStatus: LoadStatus;
  playbooksError: string | null;
  playbookDetails: Record<string, PlaybookDetail>;
  playbookDetailErrors: Record<string, string>;
  /** Playbooks the library no longer has, such as the one an old run was started with. */
  missingPlaybooks: Record<string, true>;

  drafts: RunDraft[];
  draftsSaved: boolean;
  /**
   * The backend's check of each draft, by draft id, with no entry until the draft is opened; and
   * of the New Run panel, under `newRunCheckKey`.
   */
  draftChecks: Record<string, DraftCheck>;
  /**
   * The settings each block step of a loaded run received, by run id and step path, with every
   * expression evaluated. The backend resolves them against the library's playbook as it is
   * now. No entry until it has answered, and none of the steps when the run has no plan.
   */
  resolvedSettings: Record<string, RunSettings>;
  /** Preselected in the New Run panel: a scenario's name and a playbook's id. */
  selectedScenario: string | null;
  selectedPlaybook: string | null;
  /** Moves on each time the panel opens, so its form starts again. */
  newRunFocus: NewRunSelection["focus"];
  newRunSession: number;

  /** The runs a request to stop is in flight for, by run id. */
  stoppingRunIds: Record<string, true>;
  /** Why the last request to stop a run failed; null once it is dismissed or another is made. */
  stopError: { runId: string; message: string } | null;

  startingDraftId: string | null;
  /** Why the backend refused to create the run of a draft; null once the draft changes. */
  startError: { draftId: string; message: string } | null;

  init: (projectId: string, owner: string) => Promise<void>;
  refresh: () => Promise<void>;
  setSelectedStatuses: (statuses: RunStatus[]) => Promise<void>;
  setSearchText: (text: string) => void;
  submitSearch: () => Promise<void>;
  clearSearch: () => Promise<void>;
  goToPreviousPage: () => Promise<void>;
  goToNextPage: () => Promise<void>;
  /** Reads the run again, with the new lines of its log and, with `step`, of that step's log. */
  refreshRunDetails: (runId: string, step?: string | null) => Promise<void>;
  toggleRunDetails: (runId: string) => Promise<void>;
  lookUpRun: (runId: string) => Promise<void>;

  loadPlaybooks: () => Promise<void>;
  loadPlaybookDetail: (id: string) => Promise<void>;

  prepareNewRun: (selection?: NewRunSelection) => void;
  createDraft: (input: NewDraftInput) => RunDraft;
  setDraftInputs: (id: string, inputs: RunInputs) => void;
  setDraftStepSettings: (id: string, stepId: string, value: StepSettings) => void;
  /** Asks the backend to check a draft now, in place of any check of it under way. */
  checkDraft: (id: string) => Promise<void>;
  /** Checks the inputs of the New Run panel once they have not changed for `checkDelayMs`. */
  checkNewRun: (
    projectId: string,
    dataRecord: DataRecordChoice,
    playbook: string,
    inputs: RunInputs,
  ) => void;
  /** Drops the answer about the New Run panel, which is of one playbook. */
  dropNewRunCheck: () => void;
  /** Asks the backend what each block step of a loaded run received; see `resolvedSettings`. */
  resolveRunSettings: (runId: string) => Promise<void>;
  deleteDraft: (id: string) => void;
  startDraft: (id: string) => Promise<string | null>;
  /** Asks the backend to stop a run, then reads the run and the list again. */
  stopRun: (runId: string) => Promise<void>;
  clearStopError: () => void;
};

type CheckRequest = { playbook: string; config: ValidatePlaybookConfigRequest };
type RunStepsResult = { steps: RunStep[]; error: null } | { steps: null; error: string };

/**
 * A run's steps, or why they did not load. It never rejects, so a failure of the steps
 * alone leaves the run's detail and logs, which load with them, to be stored.
 */
async function loadRunSteps(runId: string): Promise<RunStepsResult> {
  try {
    return { steps: (await getRunSteps(runId)).steps, error: null };
  } catch (error) {
    return { steps: null, error: toMessage(error, "Failed to load the run's steps.") };
  }
}

export function toRunListItem(run: GetRunResponse, owner: string): RunListItem {
  return {
    id: run.uuid,
    storeUrl: run.data_record.store_url,
    resultRevision: run.result_revision_uuid,
    name: run.playbook,
    playbook: run.playbook,
    status: normalizeRunStatus(run.status),
    startedAt: run.created_at,
    scenario: run.scenario,
    durationSeconds: runDurationSeconds(run.start_time, run.end_time),
    trigger: "Manual",
    owner,
  };
}

/**
 * The parts of the state that hold the status of the run `runId`, with `status` in each. The
 * table, the sidebar and the run page read different ones.
 */
function withRunStatus(state: RunsState, runId: string, status: RunStatus): Partial<RunsState> {
  const expanded = state.expandedRuns[runId];
  const lookedUp = state.lookedUpRun;

  return {
    runs: state.runs.map((run) => (run.id === runId ? { ...run, status } : run)),
    lookedUpRun:
      lookedUp !== null && lookedUp.id === runId && lookedUp.run !== null
        ? { ...lookedUp, run: { ...lookedUp.run, status } }
        : lookedUp,
    expandedRuns:
      expanded === undefined
        ? state.expandedRuns
        : {
            ...state.expandedRuns,
            [runId]: {
              ...expanded,
              detail: expanded.detail === null ? null : { ...expanded.detail, status },
              logs: expanded.logs === null ? null : { ...expanded.logs, run_status: status },
            },
          },
  };
}

// Each list request takes a number; one that is no longer the latest is ignored, so a slow
// response for an earlier filter or page never replaces a newer one.
let latestListRequest = 0;
// Details being fetched, so a playbook is asked for once however many components want it.
const detailRequests = new Set<string>();
// Each check that is waiting or under way, which a newer one aborts.
const checkRequests = new Map<string, AbortController>();

/** Aborts the check under `id`, if there is one, and returns the controller of the next. */
function replaceCheck(id: string): AbortController {
  const controller = new AbortController();

  checkRequests.get(id)?.abort();
  checkRequests.set(id, controller);

  return controller;
}

export const useRunsStore = create<RunsState>((set, get) => {
  let latestLookup = 0;
  let projectVersion = 0;

  async function loadPage(project: string, offset: number, selected: RunStatus[]) {
    const search = get().activeSearch;
    const request = ++latestListRequest;
    const { serverStatuses, isDraftOnly } = splitStatusFilter(selected);

    set({ isRefreshingRuns: true, runsError: null });

    try {
      if (isDraftOnly) {
        // Drafts are local: nothing of the backend matches, only its totals are needed.
        const summary = await getRunSummary(project);

        if (request === latestListRequest) {
          set({ runs: [], runsTotal: 0, runsOffset: 0, runSummary: summary });
        }

        return;
      }

      const fetched = await listRuns(project, {
        limit: runsPageSize,
        offset,
        statuses: serverStatuses,
        search,
      });

      if (request === latestListRequest) {
        const owner = get().owner;

        set({
          runs: fetched.items.map((run) => toRunListItem(run, owner)),
          runsTotal: fetched.total,
          runsOffset: fetched.offset,
          runSummary: fetched.summary,
        });
      }
    } catch (error) {
      if (request === latestListRequest) {
        set({ runsError: toMessage(error, "Failed to refresh runs.") });
      }
    } finally {
      if (request === latestListRequest) {
        set({ isRefreshingRuns: false });
      }
    }
  }

  function setCheck(id: string, change: Partial<DraftCheck>) {
    const previous = get().draftChecks[id] ?? {
      state: "outdated",
      error: null,
      answer: null,
    };

    set((state) => ({
      draftChecks: { ...state.draftChecks, [id]: { ...previous, ...change } },
    }));
  }

  function draftRequest(id: string): CheckRequest | null {
    const draft = get().drafts.find((item) => item.id === id);
    const detail = draft === undefined ? undefined : get().playbookDetails[draft.playbook];

    return draft === undefined || detail === undefined
      ? null
      : {
          playbook: draft.playbook,
          config: {
            ...toRecordRequest(draft.projectId, draft.dataRecord),
            inputs: draft.inputs,
            settings: buildSettings(detail, draft.settings),
          },
        };
  }

  async function runCheck(id: string, request: CheckRequest | null, signal: AbortSignal) {
    if (request === null) {
      return;
    }

    setCheck(id, { state: "checking", error: null });

    try {
      const answer = await validatePlaybookConfig(request.playbook, request.config, signal);

      if (!signal.aborted) {
        setCheck(id, { state: "checked", answer });
      }
    } catch (error) {
      if (!signal.aborted) {
        setCheck(id, { state: "failed", error: toMessage(error, "The check failed.") });
      }
    }
  }

  /** Runs a check once no other edit has followed for `checkDelayMs`. */
  function scheduleCheck(id: string, request: CheckRequest | null) {
    const { signal } = replaceCheck(id);
    const timer = setTimeout(() => void runCheck(id, request, signal), checkDelayMs);

    signal.addEventListener("abort", () => clearTimeout(timer));
    setCheck(id, { state: "outdated", error: null });
  }

  /** Changes a draft, and checks it again once the edits pause. */
  function editDraft(id: string, change: (draft: RunDraft) => Partial<RunDraft>) {
    set((state) => ({
      drafts: state.drafts.map((draft) =>
        draft.id === id ? { ...draft, ...change(draft) } : draft,
      ),
      startError: null,
    }));
    scheduleCheck(id, draftRequest(id));
  }

  /** Moves `draft` to the revision it starts from now, so its next check reads that one too. */
  function moveDraft(draft: RunDraft, dataRecord: DataRecordChoice): RunDraft {
    if (draft.dataRecord.revision_uuid === dataRecord.revision_uuid) {
      return draft;
    }

    const moved = { ...draft, dataRecord };
    set((state) => ({ drafts: state.drafts.map((item) => (item === draft ? moved : item)) }));

    return moved;
  }

  function dropCheck(id: string) {
    checkRequests.get(id)?.abort();
    checkRequests.delete(id);
    set((state) => {
      const { [id]: _removed, ...draftChecks } = state.draftChecks;

      return { draftChecks };
    });
  }

  /** Drops a draft that was deleted or started, with its check. */
  function removeDraft(id: string) {
    dropCheck(id);
    set((state) => ({ drafts: state.drafts.filter((draft) => draft.id !== id) }));
  }

  return {
    projectId: null,
    owner: "",
    runs: [],
    runsTotal: 0,
    runsOffset: 0,
    runSummary: emptyRunSummary,
    isRefreshingRuns: false,
    runsError: null,
    selectedStatuses: [],
    searchText: "",
    activeSearch: "",
    expandedRunId: null,
    expandedRuns: {},
    lookedUpRun: null,

    playbooks: [],
    playbooksStatus: "idle",
    playbooksError: null,
    playbookDetails: {},
    playbookDetailErrors: {},
    missingPlaybooks: {},

    drafts: loadDrafts(),
    draftsSaved: true,
    draftChecks: {},
    resolvedSettings: {},
    selectedScenario: null,
    selectedPlaybook: null,
    newRunFocus: undefined,
    newRunSession: 0,

    stoppingRunIds: {},
    stopError: null,

    startingDraftId: null,
    startError: null,

    init: async (projectId, owner) => {
      if (get().projectId !== projectId) {
        latestLookup++;
        projectVersion++;
        // Another project: it starts on its first page, with no filter, search or open run
        // of the last one. (The tab is not remounted when only the project changes.)
        set({
          projectId,
          owner,
          runs: [],
          runsTotal: 0,
          runSummary: emptyRunSummary,
          runsOffset: 0,
          selectedStatuses: [],
          searchText: "",
          activeSearch: "",
          expandedRunId: null,
          expandedRuns: {},
          lookedUpRun: null,
          stopError: null,
        });
      } else {
        set({ owner });
      }

      await get().refresh();
    },

    refresh: async () => {
      const project = get().projectId;

      if (project === null) {
        return;
      }

      const { runsOffset, selectedStatuses } = get();

      await loadPage(project, runsOffset, selectedStatuses);
    },

    setSelectedStatuses: async (statuses) => {
      set({ selectedStatuses: statuses, runsOffset: 0 });

      const project = get().projectId;

      if (project !== null) {
        await loadPage(project, 0, statuses);
      }
    },

    setSearchText: (text) => set({ searchText: text }),

    submitSearch: async () => {
      const project = get().projectId;

      if (project === null) {
        return;
      }

      const activeSearch = get().searchText.trim().slice(0, runSearchMaxLength);

      set({ activeSearch, runsOffset: 0 });
      await loadPage(project, 0, get().selectedStatuses);
    },

    clearSearch: async () => {
      set({ searchText: "", activeSearch: "", runsOffset: 0 });

      const project = get().projectId;

      if (project !== null) {
        await loadPage(project, 0, get().selectedStatuses);
      }
    },

    goToPreviousPage: async () => {
      const project = get().projectId;

      if (project !== null) {
        const { runsOffset, selectedStatuses } = get();

        await loadPage(project, Math.max(runsOffset - runsPageSize, 0), selectedStatuses);
      }
    },

    goToNextPage: async () => {
      const project = get().projectId;

      if (project !== null) {
        const { runsOffset, selectedStatuses } = get();

        await loadPage(project, runsOffset + runsPageSize, selectedStatuses);
      }
    },

    refreshRunDetails: async (runId, step = null) => {
      const version = projectVersion;
      const previous = get().expandedRuns[runId];
      const knownLines = previous?.logs?.logs ?? [];
      const knownStepLines =
        step === null ? [] : (getStepLogLines(previous?.stepLogs ?? {}, step) ?? []);

      set((state) => ({
        expandedRuns: {
          ...state.expandedRuns,
          [runId]: {
            isLoading: true,
            error: null,
            detail: previous?.detail ?? null,
            logs: previous?.logs ?? null,
            stepLogs: previous?.stepLogs ?? {},
            steps: previous?.steps ?? null,
            stepsError: previous?.stepsError ?? null,
          },
        },
      }));

      try {
        const projectId = get().projectId;
        const [detail, newLogs, newStepLogs, stepsResult, latestSummary] = await Promise.all([
          getRun(runId),
          getRunLogs(runId, { step: null, offset: knownLines.length }),
          step === null ? null : getRunLogs(runId, { step, offset: knownStepLines.length }),
          loadRunSteps(runId),
          projectId === null ? Promise.resolve(null) : getRunSummary(projectId),
        ]);
        if (version !== projectVersion) return;
        const status = normalizeRunStatus(newLogs.run_status || detail.status);

        set((state) => {
          const current = state.expandedRuns[runId];
          const stepLogs = current?.stepLogs ?? {};

          return {
            runs: state.runs.map((run) =>
              run.id === runId ? { ...run, status, startedAt: detail.created_at } : run,
            ),
            expandedRuns: {
              ...state.expandedRuns,
              [runId]: {
                isLoading: false,
                error: null,
                detail,
                logs: {
                  ...newLogs,
                  logs: appendLogLines(current?.logs?.logs ?? [], knownLines.length, newLogs.logs),
                },
                stepLogs:
                  step === null || newStepLogs === null
                    ? stepLogs
                    : {
                        ...stepLogs,
                        [step]: appendLogLines(
                          getStepLogLines(stepLogs, step) ?? [],
                          knownStepLines.length,
                          newStepLogs.logs,
                        ),
                      },
                steps: stepsResult.steps ?? current?.steps ?? null,
                stepsError: stepsResult.error,
              },
            },
            runSummary: latestSummary ?? state.runSummary,
          };
        });
      } catch (error) {
        if (version !== projectVersion) return;
        set((state) => ({
          expandedRuns: {
            ...state.expandedRuns,
            [runId]: {
              isLoading: false,
              error: toMessage(error, "Failed to load run details."),
              detail: state.expandedRuns[runId]?.detail ?? null,
              logs: state.expandedRuns[runId]?.logs ?? null,
              stepLogs: state.expandedRuns[runId]?.stepLogs ?? {},
              steps: state.expandedRuns[runId]?.steps ?? null,
              stepsError: state.expandedRuns[runId]?.stepsError ?? null,
            },
          },
        }));
      }
    },

    toggleRunDetails: async (runId) => {
      if (get().expandedRunId === runId) {
        set({ expandedRunId: null });
        return;
      }

      set({ expandedRunId: runId });

      const expanded = get().expandedRuns[runId];

      if (expanded !== undefined && expanded.detail !== null && expanded.logs !== null) {
        return;
      }

      await get().refreshRunDetails(runId);
    },

    lookUpRun: async (runId) => {
      const project = get().projectId;
      const request = ++latestLookup;

      if (project === null) {
        set({ lookedUpRun: { id: runId, run: null, error: "No project to look the run up in." } });
        return;
      }

      try {
        const run = await getProjectRun(project, runId);
        if (request !== latestLookup) return;

        set({
          lookedUpRun: {
            id: runId,
            run: run === null ? null : toRunListItem(run, get().owner),
            error: null,
          },
        });
      } catch (error) {
        if (request !== latestLookup) return;
        set({
          lookedUpRun: { id: runId, run: null, error: toMessage(error, "Failed to load run.") },
        });
      }
    },

    loadPlaybooks: async () => {
      if (get().playbooksStatus === "loading" || get().playbooksStatus === "ready") {
        return;
      }

      set({ playbooksStatus: "loading", playbooksError: null });

      try {
        const response = await listPlaybooks();

        // A saved draft of a playbook that is gone cannot be run: drop it.
        const ids = new Set(response.items.map((item) => item.id));

        set((state) => ({
          playbooks: response.items,
          playbooksStatus: "ready",
          drafts: state.drafts.filter((draft) => ids.has(draft.playbook)),
        }));
      } catch (error) {
        set({
          playbooksStatus: "error",
          playbooksError: toMessage(error, "Failed to load playbooks."),
        });
      }
    },

    loadPlaybookDetail: async (id) => {
      if (get().playbookDetails[id] !== undefined || detailRequests.has(id)) {
        return;
      }

      detailRequests.add(id);

      set((state) => {
        const { [id]: _cleared, ...errors } = state.playbookDetailErrors;

        return { playbookDetailErrors: errors };
      });

      try {
        const detail = await getPlaybook(id);

        set((state) => {
          const { [id]: _found, ...missingPlaybooks } = state.missingPlaybooks;

          return {
            playbookDetails: { ...state.playbookDetails, [id]: detail },
            missingPlaybooks,
          };
        });
      } catch (error) {
        const isMissing = error instanceof ApiError && error.status === 404;

        set((state) => ({
          playbookDetailErrors: {
            ...state.playbookDetailErrors,
            [id]: toMessage(error, "Failed to load playbook."),
          },
          missingPlaybooks: isMissing
            ? { ...state.missingPlaybooks, [id]: true }
            : state.missingPlaybooks,
        }));
      } finally {
        detailRequests.delete(id);
      }
    },

    prepareNewRun: (selection) =>
      set((state) => ({
        newRunFocus: selection?.focus,
        selectedScenario: selection?.scenario ?? null,
        selectedPlaybook: selection?.playbook ?? null,
        newRunSession: state.newRunSession + 1,
      })),

    createDraft: (input) => {
      const draft: RunDraft = {
        ...input,
        id: `${draftIdPrefix}${crypto.randomUUID()}`,
        inputs: structuredClone(input.inputs),
        settings: structuredClone(input.settings),
        createdAt: new Date().toISOString(),
      };

      set((state) => ({ drafts: [draft, ...state.drafts] }));

      return draft;
    },

    setDraftInputs: (id, inputs) => editDraft(id, () => ({ inputs })),

    setDraftStepSettings: (id, stepId, value) =>
      editDraft(id, ({ settings }) => ({ settings: { ...settings, [stepId]: value } })),

    checkDraft: (id) => runCheck(id, draftRequest(id), replaceCheck(id).signal),
    checkNewRun: (projectId, dataRecord, playbook, inputs) =>
      scheduleCheck(newRunCheckKey, {
        playbook,
        config: { ...toRecordRequest(projectId, dataRecord), inputs, settings: {} },
      }),
    dropNewRunCheck: () => dropCheck(newRunCheckKey),

    resolveRunSettings: async (runId) => {
      const detail = get().expandedRuns[runId]?.detail;

      if (detail === null || detail === undefined) {
        return;
      }

      try {
        const result = await validatePlaybookConfig(detail.playbook, {
          project_uuid: detail.project_uuid,
          data_record: detail.data_record,
          inputs: detail.inputs,
          settings: detail.settings,
        });

        set((state) => ({
          resolvedSettings: { ...state.resolvedSettings, [runId]: result.resolved_settings ?? {} },
        }));
      } catch {
        // The form shows what the playbook writes instead.
      }
    },

    deleteDraft: removeDraft,

    startDraft: async (id) => {
      let draft = get().drafts.find((item) => item.id === id);
      const detail = draft && get().playbookDetails[draft.playbook];
      const answer = get().draftChecks[id]?.answer;

      if (!draft || !detail || !answer || get().startingDraftId !== null) {
        return null;
      }

      const fail = (message: string) => {
        set({ startError: { draftId: id, message } });
        return null;
      };

      set({ startingDraftId: id, startError: null });

      try {
        let created: Awaited<ReturnType<typeof createRun>>;

        try {
          const dataRecord = await currentDataRecord(
            draft.projectId,
            draft.dataRecord.name,
            draft.scenarioId,
          );
          draft = moveDraft(draft, dataRecord);

          created = await createRun(draft.projectId, {
            playbook: draft.playbook,
            inputs: draft.inputs,
            settings: buildSettings(detail, draft.settings),
            dataRecord,
            scenario: draft.scenarioId,
          });
        } catch (error) {
          if (error instanceof ApiError && error.code === "run.has_issues") {
            const issues = error.issues as PlaybookIssue[];

            if (get().drafts.includes(draft)) {
              setCheck(id, { answer: { ...answer, valid: false, issues } });
            }

            return null;
          }

          return fail(toMessage(error, "Failed to create run."));
        }

        removeDraft(id);
        set({ searchText: "", activeSearch: "", runsOffset: 0 });
        await loadPage(draft.projectId, 0, get().selectedStatuses);

        return created.uuid;
      } finally {
        set({ startingDraftId: null });
      }
    },

    stopRun: async (runId) => {
      if (get().stoppingRunIds[runId] === true) {
        return;
      }

      set((state) => ({
        stoppingRunIds: { ...state.stoppingRunIds, [runId]: true },
        stopError: null,
      }));

      try {
        const run = await cancelRun(runId);

        // Shown at once: the reads below take a moment, and the button must not come back.
        set((state) => withRunStatus(state, runId, normalizeRunStatus(run.status)));
      } catch (error) {
        set({ stopError: { runId, message: toMessage(error, "Failed to stop the run.") } });
      } finally {
        set((state) => {
          const { [runId]: _stopped, ...stoppingRunIds } = state.stoppingRunIds;

          return { stoppingRunIds };
        });
      }

      // Also after a refusal: a run that finished meanwhile then shows as finished.
      await Promise.all([
        get().refresh(),
        get().expandedRuns[runId] === undefined ? null : get().refreshRunDetails(runId),
      ]);
    },

    clearStopError: () => set({ stopError: null }),
  };
});

// Every change to the drafts (create, edit, delete, start) is saved, so a reload keeps them.
useRunsStore.subscribe((state, previous) => {
  if (state.drafts !== previous.drafts) {
    const draftsSaved = saveDrafts(state.drafts);
    if (draftsSaved !== state.draftsSaved) useRunsStore.setState({ draftsSaved });
  }
});

useRunsStore.subscribe((state, previous) => {
  if (state.runs !== previous.runs && state.projectId !== null) {
    publishCompletedRuns(state.projectId, state.runs);
  }
});
