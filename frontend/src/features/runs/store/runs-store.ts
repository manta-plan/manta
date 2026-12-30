// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { create } from "zustand";
import { ApiError } from "../../../api/manta";
import { buildSettings } from "../../playbook-config/buildSettings";
import { getInitialInputs } from "../../playbook-config/inputs";
import { getInitialSettings } from "../../playbook-config/steps";
import { getPlaybook, listPlaybooks, validatePlaybookConfig } from "../../playbooks/api";
import type {
  PlaybookDetail,
  PlaybookIssue,
  PlaybookSummary,
  RunInputs,
  RunSettings,
  StepSelections,
  StepSettings,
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
  renameRun,
} from "../api";
import { loadDrafts, saveDrafts } from "../draft-storage";
import { listRevisions } from "../../project/lib/record-server/api";
import { runRevision } from "../run-revision";
import {
  appendLogLines,
  describeStepErrors,
  draftInputFromRun,
  getStepErrors,
  getStepLogLines,
  hasPlaybookEdits,
  toMessage,
  toPlanIssues,
  toSkippedStepIds,
} from "../run-draft";
import { publishCompletedRuns } from "../publish-run-results";
import { normalizeRunStatus } from "../status";
import { splitStatusFilter } from "../status-groups";
import { runDurationSeconds } from "../utils";
import type {
  DataRecordChoice,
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
// A draft's id starts with this, which tells it from a run's UUID in the URL.
export const draftIdPrefix = "draft-";
export const emptyRunSummary: GetRunSummaryResponse = { total: 0, statuses: {} };

export type NewDraftInput = {
  projectId: string;
  playbook: string;
  dataRecord: DataRecordChoice;
  scenarioId: string | null;
  scenarioLabel: string | null;
  inputs: RunInputs;
  settings: RunSettings;
};

/** What a draft holds about the scenario it starts from. */
export type DraftScenario = Pick<RunDraft, "scenarioId" | "scenarioLabel" | "dataRecord">;

type LoadStatus = "idle" | "loading" | "ready" | "error";

export function getDraftStartError(state: RunsState, draftId: string) {
  return state.startError?.draftId === draftId ? state.startError : null;
}

/** Why no run can be started now, or null when one can: Manta starts one run at a time. */
export function getRunStartingReason(state: RunsState): string | null {
  return state.rerun !== null || state.startingDraftId !== null
    ? "A run is starting. You can start another one once it has started."
    : null;
}

function clearDraftResolution(state: RunsState, id: string) {
  const { [id]: _settings, ...resolvedSettings } = state.resolvedSettings;
  const { [id]: _selection, ...draftSelections } = state.draftSelections;
  return { resolvedSettings, draftSelections };
}

/** The state without anything a check of the draft `id` gave for its last playbook. */
function clearDraftPlan(state: RunsState, id: string) {
  const { [id]: _skipped, ...draftSkippedSteps } = state.draftSkippedSteps;
  const { [id]: _issues, ...draftPlanIssues } = state.draftPlanIssues;
  return { ...clearDraftResolution(state, id), draftSkippedSteps, draftPlanIssues };
}

export type NewRunSelection = {
  scenario?: string | null;
  playbook?: string | null;
  focus?: "scenario" | "playbook";
};

export type RunsState = {
  /** The project that is open; null until the first one opens. */
  projectId: string | null;
  /**
   * Moves on each time another project opens. Work that outlasts a request compares it with the
   * one it began in: the id alone is the same again after leaving a project and returning.
   */
  projectVersion: number;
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
   * The search that is applied; "" for none. The backend looks for it in a run's UUID, name,
   * playbook, data record and scenario, and the sidebar in a draft's (see draftMatchesSearch).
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
  draftSkippedSteps: Record<string, string[]>;
  draftSelections: Record<string, StepSelections | null>;
  /** The issues that leave each draft without a plan, by draft id; [] when it has a plan. */
  draftPlanIssues: Record<string, PlaybookIssue[]>;
  /**
   * The settings each block step receives, by draft or run id and step path, as the backend's
   * check resolved them: block defaults and `with`, expressions evaluated. A draft's leave out
   * its own settings; a run's are checked with its settings, against the library's playbook as
   * it is now. No entry until checked or when the check failed, and none of the steps when the
   * check gave no plan.
   */
  resolvedSettings: Record<string, RunSettings>;
  /**
   * The playbook picked for a draft in place of its own, until the draft has it: its detail is
   * loading or failed to load, or the user is asked whether to replace the draft's edits.
   */
  draftPlaybookPick: {
    draftId: string;
    playbook: string;
    status: "loading" | "confirming" | "failed";
  } | null;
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

  /** The runs being copied into a draft, by run id. */
  copyingRunIds: Record<string, true>;
  /** Why the last copy of a run failed; null once it is dismissed or another is made. */
  copyError: { runId: string; message: string } | null;

  /** The runs a request to rename is in flight for, by run id. */
  renamingRunIds: Record<string, true>;
  /** Why the last request to rename a run failed; null once it is dismissed or another is made. */
  renameError: { runId: string; message: string } | null;

  /** The re-run under way, from the click until it ends; `draftId` is null until it has a draft. */
  rerun: { draftId: string | null } | null;
  startingDraftId: string | null;
  startPhase: "validating" | "submitting" | null;
  startError: { draftId: string; message: string; issues: PlaybookIssue[] } | null;

  /**
   * Tells the store which project is open, on whichever tab, so work begun in the last one stops
   * also when the Run tab is not opened. Another project starts with an empty list and no filter.
   */
  openProject: (projectId: string) => void;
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
  /** Resolves once the detail or its error is stored, also when it was already being loaded. */
  loadPlaybookDetail: (id: string) => Promise<void>;

  prepareNewRun: (selection?: NewRunSelection) => void;
  createDraft: (input: NewDraftInput) => RunDraft;
  setDraftInputs: (id: string, inputs: RunInputs) => void;
  setDraftStepSettings: (id: string, stepId: string, value: StepSettings) => void;
  /** Moves a draft to another scenario. Its playbook, inputs, settings and plan stay. */
  setDraftScenario: (id: string, scenario: DraftScenario) => void;
  /**
   * Gives a draft another playbook, with that playbook's default inputs and settings. When the
   * draft has edits to lose, it waits for `confirmDraftPlaybook`; see `draftPlaybookPick`.
   */
  pickDraftPlaybook: (id: string, playbook: string) => Promise<void>;
  confirmDraftPlaybook: () => void;
  cancelDraftPlaybook: () => void;
  planDraft: (id: string) => Promise<void>;
  /** Asks the backend what each block step of a loaded run received; see `resolvedSettings`. */
  resolveRunSettings: (runId: string) => Promise<void>;
  deleteDraft: (id: string) => void;
  /**
   * Checks a draft and starts it as a run, and resolves to the run's id. Resolves to null when
   * another run is starting, when the start failed, which `startError` explains, or when the
   * draft or the project changed meanwhile.
   */
  startDraft: (id: string) => Promise<string | null>;
  clearStartError: () => void;
  /** Asks the backend to stop a run, then reads the run and the list again. */
  stopRun: (runId: string) => Promise<void>;
  clearStopError: () => void;
  /**
   * Makes a draft with the playbook, data record, scenario, inputs and settings of a run, and
   * resolves to the draft's id. `scenarioLabel` is the label of the run's scenario. Resolves to
   * null when the copy failed, which `copyError` explains, or when the project changed meanwhile.
   */
  copyRunToDraft: (runId: string, scenarioLabel: string | null) => Promise<string | null>;
  clearCopyError: () => void;
  /**
   * Asks the backend to name a run `name`. Resolves to whether the run now has that name:
   * false when the backend refused it, or while another rename of the run is in flight.
   */
  renameRun: (runId: string, name: string) => Promise<boolean>;
  clearRenameError: () => void;
};

type RunStepsResult = { steps: RunStep[]; error: null } | { steps: null; error: string };

/**
 * A run's steps, or why they did not load. It never rejects, so a failure of the steps
 * alone leaves the run's detail and logs, which load with them, to be stored.
 */
async function loadRunSteps(runId: string): Promise<RunStepsResult> {
  try {
    return { steps: (await getRunSteps(runId)).steps, error: null };
  } catch (error) {
    return { steps: null, error: toMessage(error, "Failed to load the run's blocks.") };
  }
}

export function toRunListItem(run: GetRunResponse, owner: string): RunListItem {
  return {
    id: run.uuid,
    storeUrl: run.data_record.store_url,
    resultRevision: run.result_revision_uuid,
    name: run.name,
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

/**
 * The parts of the state that hold the name of the run `runId`, with `name` in each. The table,
 * the sidebar and the run page read different ones.
 */
function withRunName(state: RunsState, runId: string, name: string): Partial<RunsState> {
  const expanded = state.expandedRuns[runId];
  const lookedUp = state.lookedUpRun;

  return {
    runs: state.runs.map((run) => (run.id === runId ? { ...run, name } : run)),
    lookedUpRun:
      lookedUp !== null && lookedUp.id === runId && lookedUp.run !== null
        ? { ...lookedUp, run: { ...lookedUp.run, name } }
        : lookedUp,
    expandedRuns:
      expanded === undefined || expanded.detail === null
        ? state.expandedRuns
        : { ...state.expandedRuns, [runId]: { ...expanded, detail: { ...expanded.detail, name } } },
  };
}

/** The renames the backend has answered since the page loaded, counted. */
let renameCount = 0;
/** The name the latest rename gave each run, and which rename it was, by run id. */
const latestRenames = new Map<string, { name: string; count: number }>();

/**
 * For a read of runs that starts now: a function that gives each run it fetched the name to
 * store. That is the name a rename answered with after the read started, which the read may
 * have missed, and else the fetched one.
 */
function startNameRead(): (run: GetRunResponse) => GetRunResponse {
  const startedAt = renameCount;

  return (run) => {
    const renamed = latestRenames.get(run.uuid);

    return renamed !== undefined && renamed.count > startedAt
      ? { ...run, name: renamed.name }
      : run;
  };
}

// Each list request takes a number; one that is no longer the latest is ignored, so a slow
// response for an earlier filter or page never replaces a newer one.
let latestListRequest = 0;
// Details being fetched, so a playbook is asked for once however many components want it.
const detailRequests = new Map<string, Promise<void>>();

export const useRunsStore = create<RunsState>((set, get) => {
  let latestLookup = 0;

  async function loadPage(project: string, offset: number, selected: RunStatus[]) {
    const search = get().activeSearch;
    const request = ++latestListRequest;
    const { serverStatuses, isDraftOnly } = splitStatusFilter(selected);
    const withCurrentName = startNameRead();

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
          runs: fetched.items.map((run) => toRunListItem(withCurrentName(run), owner)),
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

  /** Gives the draft of `draftPlaybookPick` the picked playbook, whose detail has loaded. */
  function applyPickedPlaybook() {
    set((state) => {
      const pick = state.draftPlaybookPick;
      const detail = pick === null ? undefined : state.playbookDetails[pick.playbook];

      if (pick === null || detail === undefined) {
        return state;
      }

      return {
        drafts: state.drafts.map((draft) =>
          draft.id === pick.draftId
            ? {
                ...draft,
                playbook: pick.playbook,
                inputs: structuredClone(getInitialInputs(detail)),
                settings: getInitialSettings(detail),
              }
            : draft,
        ),
        ...clearDraftPlan(state, pick.draftId),
        draftPlaybookPick: null,
        startError: null,
      };
    });
  }

  async function fetchPlaybookDetail(id: string) {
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
    }
  }

  return {
    projectId: null,
    projectVersion: 0,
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
    draftSkippedSteps: {},
    draftSelections: {},
    draftPlanIssues: {},
    resolvedSettings: {},
    draftPlaybookPick: null,
    selectedScenario: null,
    selectedPlaybook: null,
    newRunFocus: undefined,
    newRunSession: 0,

    stoppingRunIds: {},
    stopError: null,

    copyingRunIds: {},
    copyError: null,

    renamingRunIds: {},
    renameError: null,

    rerun: null,
    startingDraftId: null,
    startPhase: null,
    startError: null,

    openProject: (projectId) => {
      if (get().projectId !== projectId) {
        latestLookup++;
        latestListRequest++;
        // Another project: it starts on its first page, with no filter, search or open run
        // of the last one. (The tab is not remounted when only the project changes.)
        set((state) => ({
          projectId,
          projectVersion: state.projectVersion + 1,
          rerun: null,
          isRefreshingRuns: false,
          runsError: null,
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
          copyError: null,
          renameError: null,
        }));
      }
    },

    init: async (projectId, owner) => {
      get().openProject(projectId);
      set({ owner });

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
      const version = get().projectVersion;
      const previous = get().expandedRuns[runId];
      const knownLines = previous?.logs?.logs ?? [];
      const knownStepLines =
        step === null ? [] : (getStepLogLines(previous?.stepLogs ?? {}, step) ?? []);
      const withCurrentName = startNameRead();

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
        if (version !== get().projectVersion) return;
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
                detail: withCurrentName(detail),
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
        if (version !== get().projectVersion) return;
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
      const withCurrentName = startNameRead();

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
            run: run === null ? null : toRunListItem(withCurrentName(run), get().owner),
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
      if (get().playbookDetails[id] !== undefined) {
        return;
      }

      const underWay = detailRequests.get(id);

      if (underWay !== undefined) {
        return underWay;
      }

      const request = fetchPlaybookDetail(id).finally(() => detailRequests.delete(id));

      detailRequests.set(id, request);

      return request;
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

    setDraftInputs: (id, inputs) =>
      set((state) => {
        // Resolved for the old inputs: the plan of the new inputs resolves them again.
        return {
          // The plan and Start compare the inputs object to tell a draft edited meanwhile.
          drafts: state.drafts.map((draft) => (draft.id === id ? { ...draft, inputs } : draft)),
          ...clearDraftResolution(state, id),
          startError: null,
        };
      }),

    setDraftStepSettings: (id, stepId, value) =>
      set((state) => ({
        drafts: state.drafts.map((draft) =>
          // A new settings object: Start compares it to tell a draft edited while it checked.
          draft.id === id ? { ...draft, settings: { ...draft.settings, [stepId]: value } } : draft,
        ),
        startError: null,
      })),

    setDraftScenario: (id, scenario) =>
      set((state) => ({
        drafts: state.drafts.map((draft) => (draft.id === id ? { ...draft, ...scenario } : draft)),
        startError: null,
      })),

    pickDraftPlaybook: async (id, playbook) => {
      const findDraft = () => get().drafts.find((item) => item.id === id);

      if (findDraft()?.playbook === playbook) {
        set({ draftPlaybookPick: null });
        return;
      }

      const pick = { draftId: id, playbook, status: "loading" as const };

      set({ draftPlaybookPick: pick });
      await get().loadPlaybookDetail(playbook);

      if (get().draftPlaybookPick !== pick) {
        return;
      }

      const draft = findDraft();

      if (draft === undefined) {
        set({ draftPlaybookPick: null });
      } else if (get().playbookDetails[playbook] === undefined) {
        set({ draftPlaybookPick: { ...pick, status: "failed" } });
      } else if (hasPlaybookEdits(draft, get().playbookDetails[draft.playbook])) {
        set({ draftPlaybookPick: { ...pick, status: "confirming" } });
      } else {
        applyPickedPlaybook();
      }
    },

    confirmDraftPlaybook: applyPickedPlaybook,

    cancelDraftPlaybook: () => set({ draftPlaybookPick: null }),

    planDraft: async (id) => {
      const draft = get().drafts.find((item) => item.id === id);

      if (draft === undefined) {
        return;
      }

      // Deleted, or its inputs changed while it was checked: the answer is not this draft's.
      const isStale = () => get().drafts.find((item) => item.id === id)?.inputs !== draft.inputs;

      try {
        // Which steps run follows from the inputs alone, so the settings are left out: an
        // issue in them would cost the answer its plan.
        const result = await validatePlaybookConfig(draft.playbook, {
          inputs: draft.inputs,
          settings: {},
        });
        const skippedSteps = result.skipped_steps;

        if (isStale()) {
          return;
        }

        set((state) => ({
          draftSkippedSteps:
            skippedSteps === null
              ? state.draftSkippedSteps
              : { ...state.draftSkippedSteps, [id]: toSkippedStepIds(skippedSteps) },
          draftSelections: { ...state.draftSelections, [id]: result.resolved_select },
          draftPlanIssues: {
            ...state.draftPlanIssues,
            [id]: skippedSteps === null ? toPlanIssues(result.issues) : [],
          },
          resolvedSettings: {
            ...state.resolvedSettings,
            [id]: result.resolved_settings ?? {},
          },
        }));
      } catch {
        if (isStale()) {
          return;
        }

        // The check itself failed: the flow keeps its plan, and Start checks the draft again.
        set((state) => clearDraftResolution(state, id));
      }
    },

    resolveRunSettings: async (runId) => {
      const detail = get().expandedRuns[runId]?.detail;

      if (detail === null || detail === undefined) {
        return;
      }

      try {
        const result = await validatePlaybookConfig(detail.playbook, {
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

    deleteDraft: (id) =>
      set((state) => ({ drafts: state.drafts.filter((draft) => draft.id !== id) })),

    startDraft: async (id) => {
      const draft = get().drafts.find((item) => item.id === id);

      const { rerun, startingDraftId, projectVersion: version } = get();

      if (
        draft === undefined ||
        startingDraftId !== null ||
        (rerun !== null && rerun.draftId !== id)
      ) {
        return null;
      }

      const hasProjectChanged = () => version !== get().projectVersion;
      /** Whether the draft was deleted or edited, as every edit makes a new object, or its project left. */
      const isOutdated = () =>
        hasProjectChanged() || get().drafts.find((item) => item.id === id) !== draft;
      const fail = (message: string, issues: PlaybookIssue[] = []) => {
        if (!hasProjectChanged()) {
          set({ startError: { draftId: id, message, issues } });
        }

        return null;
      };
      const detail = get().playbookDetails[draft.playbook];

      if (detail === undefined) {
        return fail("The playbook is still loading. Try again in a moment.");
      }

      const stepErrorFor = (skippedStepIds: string[], resolved?: RunSettings) =>
        describeStepErrors(getStepErrors(detail, draft.settings, skippedStepIds, resolved));
      const stepError = stepErrorFor(get().draftSkippedSteps[id] ?? [], get().resolvedSettings[id]);

      if (stepError !== null) {
        return fail(stepError);
      }

      set({ startingDraftId: id, startPhase: "validating", startError: null });

      // Values are taken before the first await and used after it.
      const request = {
        inputs: draft.inputs,
        settings: buildSettings(detail, draft.settings),
      };

      try {
        // The backend's own check, so every problem is shown here instead of the run being
        // refused afterwards.
        try {
          const result = await validatePlaybookConfig(draft.playbook, request);

          if (isOutdated()) {
            return null;
          }

          if (!result.valid) {
            return fail(
              "This configuration cannot be run yet. Please resolve the following issues:",
              result.issues,
            );
          }

          // The local check leaves out what an expression sets until it is resolved: it is now.
          const resolvedError = stepErrorFor(
            toSkippedStepIds(result.skipped_steps ?? []),
            result.resolved_settings ?? {},
          );

          if (resolvedError !== null) {
            return fail(resolvedError);
          }
        } catch (error) {
          return isOutdated()
            ? null
            : fail(toMessage(error, "Unable to validate the configuration. Please try again."));
        }

        set({ startPhase: "submitting" });

        let created: Awaited<ReturnType<typeof createRun>>;

        try {
          const dataRecord =
            draft.scenarioId === null
              ? draft.dataRecord
              : {
                  name: draft.dataRecord.name,
                  revision_uuid: runRevision(
                    await listRevisions(draft.projectId, draft.dataRecord.name),
                    draft.scenarioId,
                  ),
                };

          if (isOutdated()) {
            return null;
          }

          created = await createRun(draft.projectId, {
            playbook: draft.playbook,
            ...request,
            dataRecord,
            scenario: draft.scenarioId,
          });
        } catch (error) {
          return fail(toMessage(error, "Failed to create run."));
        }

        get().deleteDraft(id);

        if (hasProjectChanged()) {
          return null;
        }

        set({ searchText: "", activeSearch: "", runsOffset: 0 });
        await loadPage(draft.projectId, 0, get().selectedStatuses);

        return hasProjectChanged() ? null : created.uuid;
      } finally {
        set({ startingDraftId: null, startPhase: null });
      }
    },

    clearStartError: () => set({ startError: null }),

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

    copyRunToDraft: async (runId, scenarioLabel) => {
      if (get().copyingRunIds[runId] === true) {
        return null;
      }

      const version = get().projectVersion;
      const loaded = get().expandedRuns[runId]?.detail ?? null;

      set((state) => ({
        copyingRunIds: { ...state.copyingRunIds, [runId]: true },
        copyError: null,
      }));

      try {
        const run = loaded ?? (await getRun(runId));

        await get().loadPlaybookDetail(run.playbook);

        if (version !== get().projectVersion) {
          return null;
        }

        const detail = get().playbookDetails[run.playbook];

        if (detail === undefined) {
          throw new Error(
            get().playbookDetailErrors[run.playbook] ??
              "The playbook is still loading. Try again in a moment.",
          );
        }

        return get().createDraft(draftInputFromRun(run, detail, scenarioLabel)).id;
      } catch (error) {
        if (version === get().projectVersion) {
          set({ copyError: { runId, message: toMessage(error, "Failed to copy the run.") } });
        }

        return null;
      } finally {
        set((state) => {
          const { [runId]: _copied, ...copyingRunIds } = state.copyingRunIds;

          return { copyingRunIds };
        });
      }
    },

    clearCopyError: () => set({ copyError: null }),

    renameRun: async (runId, name) => {
      if (get().renamingRunIds[runId] === true) {
        return false;
      }

      set((state) => ({
        renamingRunIds: { ...state.renamingRunIds, [runId]: true },
        renameError: null,
      }));

      try {
        const renamed = await renameRun(runId, name);

        latestRenames.set(runId, { name: renamed.name, count: ++renameCount });
        set((state) => withRunName(state, runId, renamed.name));

        return true;
      } catch (error) {
        set({ renameError: { runId, message: toMessage(error, "Failed to rename the run.") } });

        return false;
      } finally {
        set((state) => {
          const { [runId]: _renamed, ...renamingRunIds } = state.renamingRunIds;

          return { renamingRunIds };
        });
      }
    },

    clearRenameError: () => set({ renameError: null }),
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
