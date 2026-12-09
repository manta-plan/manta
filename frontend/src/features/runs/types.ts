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
  /** The input values the run was started with, as they were sent. */
  inputs: RunInputs;
  /** The settings the run was started with, by step path, as they were sent. */
  settings: RunSettings;
  /**
   * Whether the run was created in debug: the default for a step that neither it nor a
   * playbook around it sets `debug` for. RunStep.debug says whether a step ran in debug.
   */
  debug: boolean;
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
  /** The step's id within the run's playbook. */
  name: string;
  /** null for a step that runs a nested playbook. */
  block: string | null;
  /**
   * The state of the step's block run, or for a step without one: SKIPPED (its `if` is false
   * for the run's inputs), NOT_STARTED, or UNKNOWN (it runs a nested playbook).
   */
  status: string;
  start_time: string | null;
  end_time: string | null;
  /** Why a failed step failed; null for a step that completed or has not run. */
  message: string | null;
  /** The revision the step wrote; null until the step has completed. */
  output: { store_url: string; revision_uuid: string } | null;
  /** Whether the step's block run ran in debug, keeping its LP files and solver logs. */
  debug: boolean;
};

export type GetRunStepsResponse = {
  uuid: string;
  /** Every top-level step of the run's playbook, in playbook order. */
  steps: RunStep[];
  run_status: string;
};

export type GetRunLogsResponse = {
  uuid: string;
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

/** A file an optimisation step of a debug run kept: its LP file or its solver log, gzip-compressed. */
export type RunDebugFile = {
  name: string;
  /** In bytes. */
  size: number;
};

export type ListRunStepDebugFilesResponse = {
  uuid: string;
  step: string;
  files: RunDebugFile[];
};

export type RunDebugFilesLinkResponse = {
  url: string;
};

/** A step's debug files as listed, or why they could not be listed. */
export type RunDebugFilesListing =
  | { files: RunDebugFile[]; error: null }
  | { files: null; error: string };

export type RunListItem = {
  id: string;
  name: string;
  playbook: string;
  status: RunStatus;
  startedAt: string;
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
  /** The debug files of each ended step of a debug run, by step name. */
  debugFiles: Record<string, RunDebugFilesListing>;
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
  debug: boolean;
  createdAt: string;
};
