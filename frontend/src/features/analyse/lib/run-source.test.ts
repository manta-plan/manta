// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import type { InspectResult } from "../../project/lib/record-results";
import type { GetRunResponse } from "../../runs/types";
import { newerRun, runName } from "./run-refs";
import { runsOf } from "./run-source";

const STORE = "model";

const result = (id: string, scenario: string, revision: string): InspectResult => ({
  id,
  label: `${scenario}, ${id}`,
  scenario,
  scenarioLabel: scenario === "base" ? "Base case" : "High cost",
  revision,
});

const backendRun = (uuid: string, extra: Partial<GetRunResponse> = {}): GetRunResponse => ({
  uuid,
  project_uuid: "p",
  playbook: "capacity-expansion",
  status: "COMPLETED",
  created_at: "2026-12-01T10:00:00Z",
  start_time: "2026-12-01T10:00:05Z",
  end_time: "2026-12-01T10:30:00Z",
  data_record: { store_url: `s3://manta/p/${STORE}`, revision_uuid: "r0" },
  scenario: "base",
  number: 1,
  result_revision_uuid: null,
  inputs: {},
  settings: {},
  ...extra,
});

const scenarios = [
  { name: "base", label: "Base case" },
  { name: "high", label: "High cost" },
];

const input = (results: InspectResult[], runs: GetRunResponse[]) => ({
  results,
  scenarios,
  store: STORE,
  runs,
  playbooks: [{ id: "capacity-expansion", name: "Long-term planning" }],
});

describe("runsOf", () => {
  it("lists a result no run wrote with no number, as the record names it", () => {
    const runs = runsOf(input([result("base/seed", "base", "rev-seed")], []));
    expect(runs).toEqual([
      {
        id: "base/seed",
        scenario: "base",
        scenarioLabel: "Base case",
        label: "base, base/seed",
        number: null,
        playbookName: null,
        shortId: null,
        finishedAt: null,
        running: false,
      },
    ]);
    expect(runName(runs[0]), "a result no run wrote keeps its label, after its scenario's").toBe(
      "Base case: base, base/seed",
    );
  });

  it("takes the number and finish time of the run that wrote a result", () => {
    const runs = runsOf(
      input(
        [result("high/overnight", "high", "rev-1")],
        [
          backendRun("1a2b3c4d-0000-4000-8000-000000000000", {
            scenario: "high",
            number: 3,
            result_revision_uuid: "rev-1",
          }),
        ],
      ),
    );
    expect(runs).toMatchObject([
      {
        id: "high/overnight",
        scenario: "high",
        number: 3,
        playbookName: "Long-term planning",
        shortId: "1a2b3c4d",
        finishedAt: "2026-12-01T10:30:00Z",
      },
    ]);
    expect(runName(runs[0])).toBe("High cost #3 (Long-term planning, run 1a2b3c4d)");
  });

  it("names the playbook by its id when the library has no such playbook", () => {
    const runs = runsOf(
      input([], [backendRun("a", { status: "RUNNING", playbook: "retired-playbook" })]),
    );
    expect(runs.map((run) => run.playbookName)).toEqual(["retired-playbook"]);
  });

  it("lists a run that is going, which has no result yet, and leaves out one that ended without", () => {
    const runs = runsOf(
      input(
        [],
        [
          backendRun("going", { status: "RUNNING", end_time: null, number: 2 }),
          backendRun("failed", { status: "FAILED", number: 1 }),
          backendRun("no-scenario", { status: "RUNNING", scenario: null, number: null }),
        ],
      ),
    );
    expect(runs).toEqual([
      {
        id: "going",
        scenario: "base",
        scenarioLabel: "Base case",
        label: "Base case",
        number: 2,
        playbookName: "Long-term planning",
        shortId: "going",
        finishedAt: null,
        running: true,
      },
    ]);
  });

  it("leaves out the runs of another store", () => {
    const other = backendRun("other", {
      status: "RUNNING",
      data_record: { store_url: "s3://manta/p/other-store", revision_uuid: "r0" },
    });
    expect(runsOf(input([], [other]))).toEqual([]);
  });

  it("puts results no run wrote before the runs, so the newest run is last", () => {
    const runs = runsOf(
      input(
        [result("base/seed", "base", "rev-seed"), result("base/new", "base", "rev-new")],
        [backendRun("a", { result_revision_uuid: "rev-new" })],
      ),
    );
    expect(runs.map((run) => run.id)).toEqual(["base/seed", "base/new"]);
    expect(newerRun(runs, "base/seed")?.id, "the run after a seeded result is newer").toBe(
      "base/new",
    );
  });
});
