// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import type { RunInputs, RunSettings } from "../../utils/playbookTypes";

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
  /** The revision the run wrote, once its results are published; null until then. */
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

export type RunStep = {
  /**
   * The step's id after the ids of the nested playbook steps that contain it: `["dispatch"]` is
   * a top-level step, and `["plan", "dispatch"]` a step of the playbook that `plan` runs.
   */
  path: string[];
  block: string;
  /**
   * The state of the step's block run, or for a step without one: SKIPPED (its `if`, or that
   * of a nested playbook step that contains it, is false for the run's inputs) or NOT_STARTED.
   */
  status: string;
  start_time: string | null;
  end_time: string | null;
  /** Why a failed step failed; null for a step that completed or has not run. */
  message: string | null;
  /** The revision the step wrote; null until the step has completed. */
  output: { store_url: string; revision_uuid: string } | null;
};

export type GetRunStepsResponse = {
  uuid: string;
  /**
   * Every block step of the run's playbook and of its nested playbooks, in playbook order. A
   * step that runs a nested playbook has no entry of its own.
   */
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
  name: string;
  playbook: string;
  status: RunStatus;
  startedAt: string;
  /** The scenario the run started from, and its number among that scenario's runs. */
  scenario: string | null;
  number: number | null;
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
