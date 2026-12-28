// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { ApiError, getJson, patchJson, postJson } from "../../api/manta";
import type { RunInputs, RunSettings } from "../../utils/playbookTypes";
import type {
  CreateRunResponse,
  DataRecordChoice,
  GetRunLogsResponse,
  GetRunResponse,
  GetRunStepsResponse,
  GetRunSummaryResponse,
  ListRunsResponse,
  PublishRunResultsResponse,
  RenameRunResponse,
  RunStatus,
} from "./types";

type CreateRunOptions = {
  playbook: string;
  inputs: RunInputs;
  settings: RunSettings;
  dataRecord: DataRecordChoice;
  /** The scenario the run starts from, which the backend keeps as the run's own. */
  scenario: string | null;
};

// The bucket the backend stores projects in (S3_BUCKET in its env). Set VITE_S3_BUCKET
// when the backend uses another one.
const storageBucket: string = import.meta.env.VITE_S3_BUCKET ?? "manta";

const missingRevisionPattern = /^Revision (\S+) not found in '(.+)'$/;

// The backend refuses a run whose data record revision is missing from the store. Turns that
// into a message the user can act on; any other error is returned unchanged.
export function toFriendlyRunError(error: unknown): unknown {
  if (!(error instanceof ApiError) || error.status !== 404) {
    return error;
  }

  const match = missingRevisionPattern.exec(error.message);

  if (match === null) {
    return error;
  }

  const [, revisionUuid, storeUrl] = match;
  const storeName = storeUrl.split("/").filter(Boolean).pop() ?? storeUrl;

  return new ApiError(
    error.status,
    `The data record "${storeName}" is not available in this project (revision ${revisionUuid}). Please select another data record.`,
  );
}

export async function createRun(projectUuid: string, options: CreateRunOptions) {
  try {
    return await postJson<CreateRunResponse>("/v1/runs", {
      project_uuid: projectUuid,
      playbook: { id: options.playbook, inputs: options.inputs, settings: options.settings },
      data_record: {
        store_url: `s3://${storageBucket}/${projectUuid}/${options.dataRecord.name}`,
        revision_uuid: options.dataRecord.revision_uuid,
        scenario: options.scenario,
      },
    });
  } catch (error) {
    throw toFriendlyRunError(error);
  }
}

type ListRunsParams = {
  limit: number;
  offset: number;
  statuses: RunStatus[];
  /** Text the runs must contain, in their UUID, name, playbook, data record or scenario; "" for all. */
  search: string;
};

export function listRuns(projectUuid: string, params: ListRunsParams) {
  const searchParams = new URLSearchParams({
    project_uuid: projectUuid,
    limit: String(params.limit),
    offset: String(params.offset),
  });
  params.statuses.forEach((status) => {
    searchParams.append("statuses", status);
  });

  if (params.search.length > 0) {
    searchParams.set("search", params.search);
  }

  return getJson<ListRunsResponse>(`/v1/runs?${searchParams.toString()}`);
}

const RUNS_PAGE_SIZE = 100;

/** Every run of the project, oldest first by creation, read a page at a time. */
export async function listAllRuns(projectUuid: string): Promise<GetRunResponse[]> {
  const runs: GetRunResponse[] = [];
  for (;;) {
    const page = await listRuns(projectUuid, {
      limit: RUNS_PAGE_SIZE,
      offset: runs.length,
      statuses: [],
      search: "",
    });
    runs.push(...page.items);
    if (page.items.length === 0 || runs.length >= page.total) break;
  }
  return runs.toSorted((a, b) => a.created_at.localeCompare(b.created_at));
}

export function getRunSummary(projectUuid: string) {
  const searchParams = new URLSearchParams({ project_uuid: projectUuid });
  return getJson<GetRunSummaryResponse>(`/v1/runs/summary?${searchParams.toString()}`);
}

export async function getProjectRun(projectUuid: string, runId: string) {
  try {
    const run = await getRun(runId);

    if (run.project_uuid !== projectUuid) {
      return null;
    }

    return run;
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) {
      return null;
    }

    throw error;
  }
}

export function getRun(runId: string) {
  return getJson<GetRunResponse>(`/v1/runs/${runId}`);
}

/**
 * Asks the backend to stop a run that has not finished. Returns the run as it is then:
 * cancelled if it was still queued, and else cancelling until its step has been stopped.
 */
export function cancelRun(runId: string) {
  return postJson<GetRunResponse>(`/v1/runs/${runId}/cancel`, {});
}

/**
 * Gives a run the name `name`, which the backend trims and returns as it stored it. A run's
 * name cannot be cleared, so there is no rename to nothing.
 */
export function renameRun(runId: string, name: string) {
  return patchJson<RenameRunResponse>(`/v1/runs/${runId}`, { name });
}

/** Has the backend list a finished run's result steps as references of the project's store. */
export function publishRunResults(projectUuid: string, runId: string) {
  return postJson<PublishRunResultsResponse>(
    `/v1/projects/${projectUuid}/runs/${runId}/results`,
    {},
  );
}

export function getRunSteps(runId: string) {
  return getJson<GetRunStepsResponse>(`/v1/runs/${runId}/steps`);
}

type RunLogsParams = {
  /** A step's name, for the log of its block; null for the log of the playbook's own run. */
  step: string | null;
  /** How many lines the caller already has; the lines after them are returned. */
  offset: number;
};

/**
 * Every line of a log after the first `offset`. The backend returns a log one page at a time,
 * and an empty page says there are no more lines so far.
 */
export async function getRunLogs(
  runId: string,
  { step, offset }: RunLogsParams,
): Promise<GetRunLogsResponse> {
  const lines: string[] = [];

  for (;;) {
    const searchParams = new URLSearchParams({ offset: String(offset + lines.length) });

    if (step !== null) {
      searchParams.set("step", step);
    }

    const page = await getJson<GetRunLogsResponse>(
      `/v1/runs/${runId}/logs?${searchParams.toString()}`,
    );

    if (page.logs.length === 0) {
      return { ...page, logs: lines };
    }

    lines.push(...page.logs);
  }
}
