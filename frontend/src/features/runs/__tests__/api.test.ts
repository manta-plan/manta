// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError, getJson, patchJson, postJson } from "../../../api/manta";
import {
  cancelRun,
  createRun,
  getProjectRun,
  getRunLogs,
  getRunSteps,
  getRunSummary,
  listRuns,
  renameRun,
  toFriendlyRunError,
} from "../api";

vi.mock("../../../api/manta", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../api/manta")>()),
  getJson: vi.fn(),
  patchJson: vi.fn(),
  postJson: vi.fn(),
}));

const mockedGetJson = vi.mocked(getJson);
const mockedPatchJson = vi.mocked(patchJson);
const mockedPostJson = vi.mocked(postJson);

beforeEach(() => {
  vi.resetAllMocks();
});

const revision = "e5f2eacd-ba5c-463c-a663-3017ef904d1d";
const storeUrl = "s3://manta/4390c56f-0000-0000-0000-000000000000/ac-dc-meshed";

describe("toFriendlyRunError", () => {
  it("explains a missing revision", () => {
    const error = new ApiError(404, `Revision ${revision} not found in '${storeUrl}'`);
    const result = toFriendlyRunError(error);

    expect(result).toBeInstanceOf(ApiError);
    expect((result as ApiError).status).toBe(404);
    expect((result as ApiError).message).toBe(
      `The data record "ac-dc-meshed" is not available in this project (revision ${revision}). Please select another data record.`,
    );
  });

  it("leaves other 404 messages unchanged", () => {
    const error = new ApiError(404, "Project abc not found");

    expect(toFriendlyRunError(error)).toBe(error);
  });

  it("leaves a matching message with another status unchanged", () => {
    const error = new ApiError(500, `Revision ${revision} not found in '${storeUrl}'`);

    expect(toFriendlyRunError(error)).toBe(error);
  });

  it("leaves non-API errors unchanged", () => {
    const error = new Error("Failed to fetch");

    expect(toFriendlyRunError(error)).toBe(error);
  });
});

describe("project scoped requests", () => {
  it("lists the runs of the given project", async () => {
    mockedGetJson.mockResolvedValue({});
    await listRuns("uuid-a", {
      limit: 10,
      offset: 20,
      statuses: ["RUNNING", "COMPLETED"],
      search: "",
    });

    expect(mockedGetJson).toHaveBeenCalledWith(
      "/v1/runs?project_uuid=uuid-a&limit=10&offset=20&statuses=RUNNING&statuses=COMPLETED",
    );
  });

  it("sends the search of a run list as it was typed", async () => {
    mockedGetJson.mockResolvedValue({});
    await listRuns("uuid-a", {
      limit: 10,
      offset: 0,
      statuses: [],
      search: "capacity & co",
    });

    expect(mockedGetJson).toHaveBeenCalledWith(
      "/v1/runs?project_uuid=uuid-a&limit=10&offset=0&search=capacity+%26+co",
    );
  });

  it("summarises the runs of the given project", async () => {
    mockedGetJson.mockResolvedValue({});
    await getRunSummary("uuid-a");

    expect(mockedGetJson).toHaveBeenCalledWith("/v1/runs/summary?project_uuid=uuid-a");
  });

  it("reads the steps of a run", async () => {
    mockedGetJson.mockResolvedValue({ uuid: "run-1", steps: [], run_status: "RUNNING" });

    await getRunSteps("run-1");

    expect(mockedGetJson).toHaveBeenCalledWith("/v1/runs/run-1/steps");
  });

  it("reads a step's log page by page, from the lines the caller has, until an empty page", async () => {
    const page = (logs: string[]) => ({ uuid: "run-1", logs, run_status: "RUNNING" });
    mockedGetJson
      .mockResolvedValueOnce(page(["c", "d"]))
      .mockResolvedValueOnce(page(["e"]))
      .mockResolvedValueOnce(page([]));

    const result = await getRunLogs("run-1", { step: "dispatch", offset: 2 });

    expect(result).toEqual(page(["c", "d", "e"]));
    expect(mockedGetJson.mock.calls.map(([url]) => url)).toEqual([
      "/v1/runs/run-1/logs?offset=2&step=dispatch",
      "/v1/runs/run-1/logs?offset=4&step=dispatch",
      "/v1/runs/run-1/logs?offset=5&step=dispatch",
    ]);
  });

  it("names no step to read the playbook's own log", async () => {
    mockedGetJson.mockResolvedValue({ uuid: "run-1", logs: [], run_status: "COMPLETED" });

    await getRunLogs("run-1", { step: null, offset: 0 });

    expect(mockedGetJson).toHaveBeenCalledWith("/v1/runs/run-1/logs?offset=0");
  });

  it("creates a run with the project uuid and a store url from the same uuid", async () => {
    mockedPostJson.mockResolvedValue({});
    await createRun("uuid-a", {
      playbook: "pb",
      inputs: { expansion_mode: "myopic" },
      settings: { cluster: { segments: 5 } },
      dataRecord: { name: "ac-dc-meshed", revision_uuid: revision } as never,
      scenario: "base/other",
    });

    const [url, body] = mockedPostJson.mock.calls[0] as [string, Record<string, unknown>];
    expect(url).toBe("/v1/runs");
    expect(body.project_uuid).toBe("uuid-a");
    expect(body.playbook).toEqual({
      id: "pb",
      inputs: { expansion_mode: "myopic" },
      settings: { cluster: { segments: 5 } },
    });
    expect(body.data_record).toEqual({
      store_url: "s3://manta/uuid-a/ac-dc-meshed",
      revision_uuid: revision,
      scenario: "base/other",
    });
    expect(mockedPostJson).not.toHaveBeenCalledWith("/v1/projects", expect.anything());
  });

  it("explains a missing revision when creating a run", async () => {
    mockedPostJson.mockRejectedValue(
      new ApiError(404, `Revision ${revision} not found in '${storeUrl}'`),
    );

    await expect(
      createRun("uuid-a", {
        playbook: "pb",
        inputs: {},
        settings: {},
        dataRecord: { name: "x", revision_uuid: revision } as never,
        scenario: null,
      }),
    ).rejects.toThrow(/is not available in this project/);
  });

  it("passes on the backend's refusal of a run beyond the user's active run limit", async () => {
    const refusal = new ApiError(
      429,
      "Active run limit reached (2). Wait for one of your runs to finish, or stop one, then try again.",
    );
    mockedPostJson.mockRejectedValue(refusal);

    await expect(
      createRun("uuid-a", {
        playbook: "pb",
        inputs: {},
        settings: {},
        dataRecord: { name: "x", revision_uuid: revision } as never,
        scenario: null,
      }),
    ).rejects.toBe(refusal);
  });
});

describe("cancelRun", () => {
  it("asks the backend to cancel the run and returns the run as it is then", async () => {
    const cancelling = { uuid: "r1", project_uuid: "uuid-a", status: "CANCELLING" };
    mockedPostJson.mockResolvedValue(cancelling);

    await expect(cancelRun("r1")).resolves.toBe(cancelling);
    expect(mockedPostJson).toHaveBeenCalledWith("/v1/runs/r1/cancel", {});
  });
});

describe("renameRun", () => {
  it("sends the name as a PATCH of the run and returns the name the backend stored", async () => {
    const renamed = { uuid: "r1", name: "Base case" };
    mockedPatchJson.mockResolvedValue(renamed);

    await expect(renameRun("r1", "Base case")).resolves.toBe(renamed);
    expect(mockedPatchJson, "the body holds the name and nothing else").toHaveBeenCalledWith(
      "/v1/runs/r1",
      { name: "Base case" },
    );
  });
});

describe("getProjectRun", () => {
  it("returns the run of the project", async () => {
    const run = { uuid: "r1", project_uuid: "uuid-a" };
    mockedGetJson.mockResolvedValue(run);

    await expect(getProjectRun("uuid-a", "r1")).resolves.toBe(run);
  });

  it("returns null for a run of another project", async () => {
    mockedGetJson.mockResolvedValue({ uuid: "r1", project_uuid: "uuid-b" });

    await expect(getProjectRun("uuid-a", "r1")).resolves.toBeNull();
  });

  it("returns null on 404", async () => {
    mockedGetJson.mockRejectedValue(new ApiError(404, "Run r1 not found"));

    await expect(getProjectRun("uuid-a", "r1")).resolves.toBeNull();
  });

  it("rethrows other errors", async () => {
    mockedGetJson.mockRejectedValue(new ApiError(500, "boom"));

    await expect(getProjectRun("uuid-a", "r1")).rejects.toThrow("boom");
  });
});
