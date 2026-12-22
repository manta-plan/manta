// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import type {
  RunInputs,
  RunSettings,
  ValidatePlaybookConfigResponse,
} from "../../utils/playbookTypes";

export type RunStatus = string;

export type CreateProjectResponse = {
  uuid: string;
  name: string;
  description: string | null;
  created_at: string;
};

/** A data record to start a run from: a store's name within the project, and the revision. */
export type DataRecordChoice = {
  name: string;
  revision_uuid: string;
};

export type CreateRunResponse = {
  uuid: string;
  project_uuid: string;
  created_at: string;
};

export type GetRunResponse = {
  uuid: string;
  project_uuid: string;
  playbook: string;
  status: string;
  created_at: string;
  /** When the run started to execute; null while it is queued. */
  start_time: string | null;
  /** When the run reached its final status; null until then. */
  end_time: string | null;
  /** The store the run started from and wrote into, and the revision it started from. */
  data_record: { store_url: string; revision_uuid: string };
  /** The scenario the run started from; null when its store has no such scenario. */
  scenario: string | null;
  /** 1 for the first run of the scenario in the project, counting up in creation order. */
  number: number | null;
  /**
   * The revision the run wrote, once its results are published; null until then. An example
   * run's is the revision its last step wrote.
   */
  result_revision_uuid: string | null;
  /** The input values the run was started with, as they were sent. */
  inputs: RunInputs;
  /** The settings the run was started with, by step path, as they were sent. */
  settings: RunSettings;
};

export type ListRunsResponse = {
  items: GetRunResponse[];
  total: number;
  limit: number;
  offset: number;
  summary: GetRunSummaryResponse;
};

export type GetRunSummaryResponse = {
  total: number;
  statuses: Record<string, number>;
};

/** The run and step that computed the output a cached step reused. */
export type CachedFrom = {
  run_uuid: string;
  /** The step's name in that run, which may differ from the cached step's own. */
  step: string;
};

export type RunStep = {
  /** The step's id within the run's playbook. */
  name: string;
  /** null for a step that runs a nested playbook. */
  block: string | null;
  /**
   * The state of the step's block run, or for a step without one: SKIPPED (its `if` is false
   * for the run's inputs), NOT_STARTED, or UNKNOWN (it runs a nested playbook).
   */
  status: string;
  /**
   * Whether the step COMPLETED without running its block, because it reused the output of an
   * earlier run with the same block, settings and input.
   */
  cached: boolean;
  /**
   * The run that computed the output a cached step reused; null for a step that is not cached,
   * or whose source run is gone.
   */
  cached_from: CachedFrom | null;
  start_time: string | null;
  end_time: string | null;
  /** Why a failed step failed; null for a step that completed or has not run. */
  message: string | null;
  /** The revision the step wrote; null until the step has completed. */
  output: { store_url: string; revision_uuid: string } | null;
};

export type GetRunStepsResponse = {
  uuid: string;
  /** Every top-level step of the run's playbook, in playbook order. */
  steps: RunStep[];
  run_status: string;
};

export type GetRunLogsResponse = {
  uuid: string;
  /** Each line starts with the time it was logged at, in UTC. */
  logs: string[];
  run_status: string;
};

export type RunResult = {
  name: string;
  revision: string;
  label: string;
  base: string;
  kind: string;
  run: string;
  step: string;
};

export type PublishRunResultsResponse = { results: RunResult[] };

export type RunListItem = {
  id: string;
  storeUrl: string;
  resultRevision: string | null;
  name: string;
  playbook: string;
  status: RunStatus;
  startedAt: string;
  /** The scenario the run started from. */
  scenario: string | null;
  /** How long the run took, or has taken so far when it was read; null before it starts. */
  durationSeconds: number | null;
  trigger: string;
  owner: string;
};

export type ExpandedRunState = {
  isLoading: boolean;
  error: string | null;
  detail: GetRunResponse | null;
  /** The log of the playbook's own run: every line read so far, without its blocks' lines. */
  logs: GetRunLogsResponse | null;
  /** The log lines read so far of each step whose log was opened, by step name. */
  stepLogs: Record<string, string[]>;
  /** The run's steps, with the state of each and which of them it skipped. */
  steps: RunStep[] | null;
  /** Why the last load of the steps failed, when the detail and logs loaded; `steps` keeps the earlier ones. */
  stepsError: string | null;
};

/**
 * A run that has been set up but not started. The backend has no draft, so it
 * lives in the runs store and in the browser's localStorage (see draft-storage.ts);
 * Start sends it as a run and removes it.
 */
export type RunDraft = {
  id: string;
  /** The project route it was created in. */
  projectId: string;
  playbook: string;
  dataRecord: DataRecordChoice;
  scenarioId: string | null;
  scenarioLabel: string | null;
  inputs: RunInputs;
  settings: RunSettings;
  createdAt: string;
};

/** The backend's last check of a draft, which every part of the run page reads. */
export type DraftCheck = {
  /**
   * `outdated`: the draft changed and the next check has not started. `checking`: the backend is
   * asked. `checked`: `answer` is about the draft as it is. `failed`: the check gave no answer.
   */
  state: "outdated" | "checking" | "checked" | "failed";
  /** Why the check failed; null in the other states. */
  error: string | null;
  /** The last answer, which stays until the next one; null before the first. */
  answer: ValidatePlaybookConfigResponse | null;
  /**
   * The last answer with a plan, which the flow shows: an issue with an input leaves none. null
   * before the first.
   */
  plan: ValidatePlaybookConfigResponse | null;
};
