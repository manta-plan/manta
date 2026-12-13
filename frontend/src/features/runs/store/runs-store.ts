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
  renameRun as renameRunRequest,
} from "../api";
import { loadDrafts, saveDrafts } from "../draft-storage";
import {
  appendLogLines,
  describeStepErrors,
  getStepErrors,
  getStepLogLines,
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

type LoadStatus = "idle" | "loading" | "ready" | "error";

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
  searchRunId: string;
  /** The search that is applied; "" for none. */
  activeSearchRunId: string;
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
  /**
   * The top-level steps each draft's inputs leave out, by draft id. No entry until checked, and
   * none of the steps when the check gave no plan.
   */
  draftSkippedSteps: Record<string, string[]>;
  /** The issues that leave each draft without a plan, by draft id; [] when it has a plan. */
  draftPlanIssues: Record<string, PlaybookIssue[]>;
  /**
   * The settings each block step receives, by draft or run id and step path, as the backend's
   * check resolved them: block defaults, the playbook's default settings and `with`, expressions
   * evaluated. A draft's leave out its own settings; a run's are checked with its settings,
   * against the library's playbook as it is now. No entry until checked or when the check
   * failed, and none of the steps when the check gave no plan.
   */
  resolvedSettings: Record<string, RunSettings>;
  /** Preselected in the New Run panel: a scenario's name and a playbook's name. */
  selectedScenario: string | null;
  selectedPlaybook: string | null;
  /** Moves on each time the panel opens, so its form starts again. */
  newRunSession: number;

  /** The runs a request to stop is in flight for, by run id. */
  stoppingRunIds: Record<string, true>;
  /** Why the last request to stop a run failed; null once it is dismissed or another is made. */
  stopError: { runId: string; message: string } | null;

  /** The runs a request to rename is in flight for, by run id. */
  renamingRunIds: Record<string, true>;
  /** Why the last request to rename a run failed; null once it is dismissed or another is made. */
  renameError: { runId: string; message: string } | null;
  /** The last name each run was renamed to, by run id, with a version that grows on every
   * rename: a detail read that started before a rename does not put the old name back. */
  renamedNames: Record<string, { version: number; name: string }>;

  startingDraftId: string | null;
  startPhase: "validating" | "submitting" | null;
  startError: string | null;
  startIssues: PlaybookIssue[];

  init: (projectId: string, owner: string) => Promise<void>;
  refresh: () => Promise<void>;
  setSelectedStatuses: (statuses: RunStatus[]) => Promise<void>;
  setSearchRunId: (text: string) => void;
  submitSearch: () => Promise<void>;
  clearSearch: () => Promise<void>;
  goToPreviousPage: () => Promise<void>;
  goToNextPage: () => Promise<void>;
  /** Reads the run again, with the new lines of its log and, with `step`, of that step's log. */
  refreshRunDetails: (runId: string, step?: string | null) => Promise<void>;
  toggleRunDetails: (runId: string) => Promise<void>;
  lookUpRun: (runId: string) => Promise<void>;

  loadPlaybooks: () => Promise<void>;
  loadPlaybookDetail: (name: string) => Promise<void>;

  prepareNewRun: (selection?: { scenario?: string | null; playbook?: string | null }) => void;
  createDraft: (input: NewDraftInput) => RunDraft;
  setDraftInputs: (id: string, inputs: RunInputs) => void;
  setDraftStepSettings: (id: string, stepId: string, value: StepSettings) => void;
  planDraft: (id: string) => Promise<void>;
  /** Asks the backend what each block step of a loaded run received; see `resolvedSettings`. */
  resolveRunSettings: (runId: string) => Promise<void>;
  deleteDraft: (id: string) => void;
  startDraft: (id: string) => Promise<string | null>;
  clearStartError: () => void;
  /** Asks the backend to stop a run, then reads the run and the list again. */
  stopRun: (runId: string) => Promise<void>;
  clearStopError: () => void;
  /** Gives a run the user's own name. It resolves to whether the name was saved. */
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
    return { steps: null, error: toMessage(error, "Failed to load the run's steps.") };
  }
}

export function toRunListItem(run: GetRunResponse, owner: string): RunListItem {
  return {
    id: run.uuid,
    name: run.name ?? run.playbook,
    playbook: run.playbook,
    status: normalizeRunStatus(run.status),
    startedAt: run.created_at,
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
 * The parts of the state that hold the name of the run `runId`, with `name` in each. The
 * table, the sidebar and the run page read different ones.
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
      expanded === undefined
        ? state.expandedRuns
        : {
            ...state.expandedRuns,
            [runId]: {
              ...expanded,
              detail: expanded.detail === null ? null : { ...expanded.detail, name },
            },
          },
  };
}

/** The rename version of each run, taken when a read starts so its answer can tell a newer rename. */
function renameVersionsOf(state: RunsState): Map<string, number> {
  return new Map(
    Object.entries(state.renamedNames).map(([runId, renamed]) => [runId, renamed.version]),
  );
}

/**
 * The name a run was renamed to while a read taken at `renameVersions` was in flight, or null
 * when no rename landed meanwhile: that read's name is stale, so it must not replace it.
 */
function keptRenamedName(
  state: RunsState,
  runId: string,
  renameVersions: ReadonlyMap<string, number>,
): string | null {
  const renamed = state.renamedNames[runId];
  return renamed !== undefined && renamed.version !== (renameVersions.get(runId) ?? 0)
    ? renamed.name
    : null;
}

/** The newest accepted name of each run, with the sequence of the read or rename that accepted it. */
const acceptedRunNames = new Map<string, { sequence: number; name: string | null }>();

let nameReadSequence = 0;

/** Takes the next name-read sequence, ordering reads by when they were asked for. */
function beginNameRead(): number {
  return ++nameReadSequence;
}

/**
 * The name to show for a fetched run: the accepted name when a read asked for after this
 * one, or a rename, was accepted meanwhile, since this read's snapshot predates it;
 * otherwise the fetched name, accepted for the reads asked for after it.
 */
function nameToShowForFetchedRun(
  state: RunsState,
  run: GetRunResponse,
  readSequence: number,
  renameVersions: ReadonlyMap<string, number>,
): string | null {
  const keptName = keptRenamedName(state, run.uuid, renameVersions);

  if (keptName !== null) {
    return keptName;
  }

  const accepted = acceptedRunNames.get(run.uuid);

  if (accepted !== undefined && accepted.sequence > readSequence) {
    return accepted.name;
  }

  acceptedRunNames.set(run.uuid, { sequence: readSequence, name: run.name });
  return run.name;
}

/** The names to show for fetched runs, by run id; see `nameToShowForFetchedRun`. */
function fetchedNamesByRun(
  state: RunsState,
  fetched: GetRunResponse[],
  readSequence: number,
  renameVersions: ReadonlyMap<string, number>,
): Map<string, string | null> {
  return new Map(
    fetched.map((run) => [
      run.uuid,
      nameToShowForFetchedRun(state, run, readSequence, renameVersions),
    ]),
  );
}

/** Accepts a saved rename ahead of every read already asked for: their snapshots predate it. */
function acceptRenamedName(runId: string, name: string) {
  acceptedRunNames.set(runId, { sequence: ++nameReadSequence, name });
}

/**
 * The cached copies of each fetched run's name — its detail, and its looked-up list item —
 * with the fetched name in each, so a list read and a detail read cannot leave the run
 * page showing whichever of the two names is older.
 */
function withFetchedNames(
  state: RunsState,
  fetched: GetRunResponse[],
  namesByRun: ReadonlyMap<string, string | null>,
): Partial<RunsState> {
  let expandedRuns = state.expandedRuns;
  let lookedUpRun = state.lookedUpRun;

  for (const run of fetched) {
    const name = namesByRun.has(run.uuid) ? (namesByRun.get(run.uuid) ?? null) : run.name;
    const expanded = expandedRuns[run.uuid];

    if (expanded !== undefined && expanded.detail !== null && expanded.detail.name !== name) {
      expandedRuns = {
        ...expandedRuns,
        [run.uuid]: { ...expanded, detail: { ...expanded.detail, name } },
      };
    }

    if (lookedUpRun !== null && lookedUpRun.id === run.uuid && lookedUpRun.run !== null) {
      const displayName = name ?? run.playbook;

      if (lookedUpRun.run.name !== displayName) {
        lookedUpRun = { ...lookedUpRun, run: { ...lookedUpRun.run, name: displayName } };
      }
    }
  }

  return { expandedRuns, lookedUpRun };
}

// Each list request takes a number; one that is no longer the latest is ignored, so a slow
// response for an earlier filter or page never replaces a newer one.
let latestListRequest = 0;
// Details being fetched, so a playbook is asked for once however many components want it.
const detailRequests = new Set<string>();

export const useRunsStore = create<RunsState>((set, get) => {
  async function loadPage(project: string, offset: number, selected: RunStatus[]) {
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

      const renameVersions = renameVersionsOf(get());
      const nameRead = beginNameRead();
      const fetched = await listRuns(project, {
        limit: runsPageSize,
        offset,
        statuses: serverStatuses,
      });

      if (request === latestListRequest) {
        const owner = get().owner;
        const namesByRun = fetchedNamesByRun(get(), fetched.items, nameRead, renameVersions);

        set((state) => ({
          runs: fetched.items.map((run) => {
            const item = toRunListItem(run, owner);
            const name = namesByRun.get(run.uuid) ?? null;

            return name === run.name ? item : { ...item, name: name ?? run.playbook };
          }),
          ...withFetchedNames(state, fetched.items, namesByRun),
          runsTotal: fetched.total,
          runsOffset: fetched.offset,
          runSummary: fetched.summary,
        }));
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

  async function loadSearch(project: string, runId: string) {
    const request = ++latestListRequest;

    set({ isRefreshingRuns: true, runsError: null });

    const renameVersions = renameVersionsOf(get());
    const nameRead = beginNameRead();

    try {
      const [run, summary] = await Promise.all([
        getProjectRun(project, runId),
        getRunSummary(project),
      ]);

      if (request === latestListRequest) {
        const owner = get().owner;
        const namesByRun =
          run === null
            ? new Map<string, string | null>()
            : fetchedNamesByRun(get(), [run], nameRead, renameVersions);

        const item = run === null ? null : toRunListItem(run, owner);
        const name = run === null ? null : (namesByRun.get(run.uuid) ?? null);
        const namedItem =
          run === null || item === null || name === run.name
            ? item
            : { ...item, name: name ?? run.playbook };

        set((state) => {
          return {
            runs: namedItem === null ? [] : [namedItem],
            ...withFetchedNames(state, run === null ? [] : [run], namesByRun),
            runsTotal: run === null ? 0 : 1,
            runsOffset: 0,
            runSummary: summary,
          };
        });
      }
    } catch (error) {
      if (request === latestListRequest) {
        set({ runsError: toMessage(error, "Failed to search run.") });
      }
    } finally {
      if (request === latestListRequest) {
        set({ isRefreshingRuns: false });
      }
    }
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
    searchRunId: "",
    activeSearchRunId: "",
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
    draftSkippedSteps: {},
    draftPlanIssues: {},
    resolvedSettings: {},
    selectedScenario: null,
    selectedPlaybook: null,
    newRunSession: 0,

    stoppingRunIds: {},
    stopError: null,

    renamingRunIds: {},
    renameError: null,
    renamedNames: {},

    startingDraftId: null,
    startPhase: null,
    startError: null,
    startIssues: [],

    init: async (projectId, owner) => {
      if (get().projectId !== projectId) {
        // Another project: it starts on its first page, with no filter, search or open run
        // of the last one. (The tab is not remounted when only the project changes.)
        acceptedRunNames.clear();
        set({
          projectId,
          owner,
          runsOffset: 0,
          selectedStatuses: [],
          searchRunId: "",
          activeSearchRunId: "",
          expandedRunId: null,
          expandedRuns: {},
          lookedUpRun: null,
          stopError: null,
          renameError: null,
          renamedNames: {},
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

      const { activeSearchRunId, runsOffset, selectedStatuses } = get();

      if (activeSearchRunId.length > 0) {
        await loadSearch(project, activeSearchRunId);
        return;
      }

      await loadPage(project, runsOffset, selectedStatuses);
    },

    setSelectedStatuses: async (statuses) => {
      set({ selectedStatuses: statuses, searchRunId: "", activeSearchRunId: "", runsOffset: 0 });

      const project = get().projectId;

      if (project !== null) {
        await loadPage(project, 0, statuses);
      }
    },

    setSearchRunId: (text) => set({ searchRunId: text }),

    submitSearch: async () => {
      const runId = get().searchRunId.trim();
      const project = get().projectId;

      if (project === null) {
        return;
      }

      if (runId.length === 0) {
        set({ activeSearchRunId: "", runsOffset: 0 });
        await loadPage(project, 0, get().selectedStatuses);
        return;
      }

      set({ selectedStatuses: [], activeSearchRunId: runId });
      await loadSearch(project, runId);
    },

    clearSearch: async () => {
      set({ searchRunId: "", activeSearchRunId: "", runsOffset: 0 });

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
      const previous = get().expandedRuns[runId];
      const knownLines = previous?.logs?.logs ?? [];
      const knownStepLines =
        step === null ? [] : (getStepLogLines(previous?.stepLogs ?? {}, step) ?? []);
      const renameVersions = new Map([[runId, get().renamedNames[runId]?.version ?? 0]]);
      const nameRead = beginNameRead();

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
        const status = normalizeRunStatus(newLogs.run_status || detail.status);
        const name = nameToShowForFetchedRun(get(), detail, nameRead, renameVersions);
        const displayName = name ?? detail.playbook;

        set((state) => {
          const current = state.expandedRuns[runId];
          const stepLogs = current?.stepLogs ?? {};

          return {
            runs: state.runs.map((run) =>
              run.id === runId
                ? {
                    ...run,
                    name: displayName,
                    status,
                    startedAt: detail.created_at,
                  }
                : run,
            ),
            lookedUpRun:
              state.lookedUpRun !== null &&
              state.lookedUpRun.id === runId &&
              state.lookedUpRun.run !== null
                ? {
                    ...state.lookedUpRun,
                    run: {
                      ...state.lookedUpRun.run,
                      name: displayName,
                    },
                  }
                : state.lookedUpRun,
            expandedRuns: {
              ...state.expandedRuns,
              [runId]: {
                isLoading: false,
                error: null,
                detail: name === detail.name ? detail : { ...detail, name },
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

      if (project === null) {
        set({ lookedUpRun: { id: runId, run: null, error: "No project to look the run up in." } });
        return;
      }

      const renameVersions = new Map([[runId, get().renamedNames[runId]?.version ?? 0]]);
      const nameRead = beginNameRead();

      try {
        const run = await getProjectRun(project, runId);
        const name =
          run === null ? null : nameToShowForFetchedRun(get(), run, nameRead, renameVersions);
        const item = run === null ? null : toRunListItem(run, get().owner);
        const namedItem =
          run === null || item === null || name === run.name
            ? item
            : { ...item, name: name ?? run.playbook };

        set({
          lookedUpRun: {
            id: runId,
            run: namedItem,
            error: null,
          },
        });
      } catch (error) {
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
        const names = new Set(response.items.map((item) => item.name));

        set((state) => ({
          playbooks: response.items,
          playbooksStatus: "ready",
          drafts: state.drafts.filter((draft) => names.has(draft.playbook)),
        }));
      } catch (error) {
        set({
          playbooksStatus: "error",
          playbooksError: toMessage(error, "Failed to load playbooks."),
        });
      }
    },

    loadPlaybookDetail: async (name) => {
      if (get().playbookDetails[name] !== undefined || detailRequests.has(name)) {
        return;
      }

      detailRequests.add(name);

      set((state) => {
        const { [name]: _cleared, ...errors } = state.playbookDetailErrors;

        return { playbookDetailErrors: errors };
      });

      try {
        const detail = await getPlaybook(name);

        set((state) => {
          const { [name]: _found, ...missingPlaybooks } = state.missingPlaybooks;

          return {
            playbookDetails: { ...state.playbookDetails, [name]: detail },
            missingPlaybooks,
          };
        });
      } catch (error) {
        const isMissing = error instanceof ApiError && error.status === 404;

        set((state) => ({
          playbookDetailErrors: {
            ...state.playbookDetailErrors,
            [name]: toMessage(error, "Failed to load playbook."),
          },
          missingPlaybooks: isMissing
            ? { ...state.missingPlaybooks, [name]: true }
            : state.missingPlaybooks,
        }));
      } finally {
        detailRequests.delete(name);
      }
    },

    prepareNewRun: (selection) =>
      set((state) => ({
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
        const { [id]: _dropped, ...resolvedSettings } = state.resolvedSettings;

        return {
          // The plan and Start compare the inputs object to tell a draft edited meanwhile.
          drafts: state.drafts.map((draft) => (draft.id === id ? { ...draft, inputs } : draft)),
          resolvedSettings,
          startError: null,
          startIssues: [],
        };
      }),

    setDraftStepSettings: (id, stepId, value) =>
      set((state) => ({
        drafts: state.drafts.map((draft) =>
          // A new settings object: Start compares it to tell a draft edited while it checked.
          draft.id === id ? { ...draft, settings: { ...draft.settings, [stepId]: value } } : draft,
        ),
        startError: null,
        startIssues: [],
      })),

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

        // An answer with issues has no plan. The last plan was for other inputs, so it goes:
        // the flow shows every step, next to the issues that say why.
        set((state) => ({
          draftSkippedSteps: {
            ...state.draftSkippedSteps,
            [id]: skippedSteps === null ? [] : toSkippedStepIds(skippedSteps),
          },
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
        set((state) => {
          const { [id]: _dropped, ...resolvedSettings } = state.resolvedSettings;
          return { resolvedSettings };
        });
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

      if (draft === undefined || get().startingDraftId !== null) {
        return null;
      }

      const detail = get().playbookDetails[draft.playbook];

      if (detail === undefined) {
        set({
          startError: "The playbook is still loading. Try again in a moment.",
          startIssues: [],
        });
        return null;
      }

      const stepErrorFor = (skippedStepIds: string[], resolved?: RunSettings) =>
        describeStepErrors(getStepErrors(detail, draft.settings, skippedStepIds, resolved));
      const stepError = stepErrorFor(get().draftSkippedSteps[id] ?? [], get().resolvedSettings[id]);

      if (stepError !== null) {
        set({ startError: stepError, startIssues: [] });
        return null;
      }

      set({ startingDraftId: id, startPhase: "validating", startError: null, startIssues: [] });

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
          const current = get().drafts.find((item) => item.id === id);

          // Deleted or edited while it was checked: that check says nothing of this draft.
          if (
            current === undefined ||
            current.inputs !== draft.inputs ||
            current.settings !== draft.settings
          ) {
            return null;
          }

          if (!result.valid) {
            set({
              startError:
                "This configuration cannot be run yet. Please resolve the following issues:",
              startIssues: result.issues,
            });
            return null;
          }

          // The local check leaves out what an expression sets until it is resolved: it is now.
          const resolvedError = stepErrorFor(
            toSkippedStepIds(result.skipped_steps ?? []),
            result.resolved_settings ?? {},
          );

          if (resolvedError !== null) {
            set({ startError: resolvedError, startIssues: [] });
            return null;
          }
        } catch (error) {
          set({
            startError: toMessage(error, "Unable to validate the configuration. Please try again."),
          });
          return null;
        }

        set({ startPhase: "submitting" });

        let created: Awaited<ReturnType<typeof createRun>>;

        try {
          created = await createRun(draft.projectId, {
            playbook: draft.playbook,
            ...request,
            dataRecord: draft.dataRecord,
          });
        } catch (error) {
          set({ startError: toMessage(error, "Failed to create run.") });
          return null;
        }

        set((state) => ({
          drafts: state.drafts.filter((item) => item.id !== id),
          searchRunId: "",
          activeSearchRunId: "",
          runsOffset: 0,
        }));
        await loadPage(draft.projectId, 0, get().selectedStatuses);

        return created.uuid;
      } finally {
        set({ startingDraftId: null, startPhase: null });
      }
    },

    clearStartError: () => set({ startError: null, startIssues: [] }),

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

    renameRun: async (runId, name) => {
      const trimmed = name.trim();

      if (!trimmed || get().renamingRunIds[runId] === true) {
        return false;
      }

      set((state) => ({
        renamingRunIds: { ...state.renamingRunIds, [runId]: true },
        renameError: null,
      }));

      try {
        const saved = await renameRunRequest(runId, trimmed);

        acceptRenamedName(runId, saved.name);
        set((state) => ({
          ...withRunName(state, runId, saved.name),
          renamedNames: {
            ...state.renamedNames,
            [runId]: { version: (state.renamedNames[runId]?.version ?? 0) + 1, name: saved.name },
          },
        }));
        return true;
      } catch (error) {
        set({ renameError: { runId, message: toMessage(error, "Failed to rename the run.") } });
        return false;
      } finally {
        set((state) => {
          const { [runId]: _renaming, ...renamingRunIds } = state.renamingRunIds;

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
    saveDrafts(state.drafts);
  }
});

useRunsStore.subscribe((state, previous) => {
  if (state.runs !== previous.runs && state.projectId !== null) {
    publishCompletedRuns(state.projectId, state.runs);
  }
});
