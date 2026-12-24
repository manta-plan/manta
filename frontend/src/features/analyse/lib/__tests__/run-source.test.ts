// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import type { InspectResult } from "../../../project/lib/record-results";
import type { RecordInfo, Revision } from "../../../project/lib/record-server/types";
import type { GetRunResponse } from "../../../runs/types";
import { formatRunStartedAt } from "../../../runs/utils";
import { newerRun, runName } from "../run-refs";
import { runOfResults, runsOf, scenarioRuns } from "../run-source";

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
  name: null,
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

const SUBMITTED = formatRunStartedAt("2026-12-01T10:00:00Z");

const scenarios = [
  { name: "base", label: "Base case" },
  { name: "high", label: "High cost" },
];

const blockResult = (id: string, title: string, revision: string): InspectResult => ({
  ...result(id, "base", revision),
  label: `Run #1 (step: ${title})`,
});

const input = (results: InspectResult[], runs: GetRunResponse[]) => ({
  results,
  scenarios,
  store: STORE,
  runs,
  playbooks: [{ id: "capacity-expansion", name: "Long-term planning" }],
});

describe("runsOf", () => {
  it("lists a result no run wrote with no run details, as the record names it", () => {
    const runs = runsOf(input([result("base/seed", "base", "rev-seed")], []));
    expect(runs).toEqual([
      {
        id: "base/seed",
        scenario: "base",
        scenarioLabel: "Base case",
        label: "base, base/seed",
        block: null,
        playbookName: null,
        shortId: null,
        submittedAt: null,
        finishedAt: null,
        running: false,
      },
    ]);
    expect(runName(runs[0]), "a result no run wrote keeps its label, after its scenario's").toBe(
      "Base case: base, base/seed",
    );
  });

  it("takes the playbook, id and times of the run that wrote a result", () => {
    const runs = runsOf(
      input(
        [
          {
            ...result("high/overnight-1a2b3c4d", "high", "rev-1"),
            label: "Run #3 (step: Overnight capacity expansion)",
          },
        ],
        [backendRun("1a2b3c4d-0000-4000-8000-000000000000", { scenario: "high", number: 3 })],
      ),
    );
    expect(runs).toMatchObject([
      {
        id: "high/overnight-1a2b3c4d",
        scenario: "high",
        playbookName: "Long-term planning",
        shortId: "1a2b3c4d",
        submittedAt: "2026-12-01T10:00:00Z",
        finishedAt: "2026-12-01T10:30:00Z",
      },
    ]);
    expect(runName(runs[0])).toBe(
      `High cost, ${SUBMITTED} (Long-term planning, Overnight capacity expansion, 1a2b3c4d)`,
    );
  });

  it.each([
    ["the id their names end with", "-1a2b3c4d", "rev-dispatch"],
    [
      "the revision linked to one of them, as an example run copied into a project's",
      "-4730654c",
      "rev-dispatch",
    ],
  ])("lists every block result of a run under the run, found by %s", (_, suffix, linked) => {
    const runs = runsOf(
      input(
        [
          blockResult(`base/overnight${suffix}`, "Overnight capacity expansion", "rev-overnight"),
          blockResult(`base/dispatch${suffix}`, "Rolling horizon dispatch", "rev-dispatch"),
        ],
        [backendRun("1a2b3c4d-0000-4000-8000-000000000000", { result_revision_uuid: linked })],
      ),
    );
    expect(runs.map(runName)).toEqual([
      `Base case, ${SUBMITTED} (Long-term planning, Overnight capacity expansion, 1a2b3c4d)`,
      `Base case, ${SUBMITTED} (Long-term planning, Rolling horizon dispatch, 1a2b3c4d)`,
    ]);
    expect(runs.map((run) => run.runUuid)).toEqual([
      "1a2b3c4d-0000-4000-8000-000000000000",
      "1a2b3c4d-0000-4000-8000-000000000000",
    ]);
  });

  it("names a result after the run its name ends with, before the run linked to its revision", () => {
    const ids = ["5e6f7a8b", "1a2b3c4d"];
    const runs = runsOf(
      input(
        ids.map((id) => blockResult(`base/expansion-${id}`, "Expansion", "rev-shared")),
        ids.map((id) =>
          backendRun(`${id}-0000-4000-8000-000000000000`, { result_revision_uuid: "rev-shared" }),
        ),
      ),
    );
    expect(runs.map((run) => run.shortId)).toEqual(ids);
  });

  it("keeps a result under its own scenario when the backend gives its run none", () => {
    const runs = runsOf(
      input(
        [blockResult("base/expansion-1a2b3c4d", "Expansion", "rev-1")],
        [backendRun("1a2b3c4d-0000-4000-8000-000000000000", { scenario: null, number: null })],
      ),
    );
    expect(runs).toMatchObject([
      { scenario: "base", scenarioLabel: "Base case", shortId: "1a2b3c4d" },
    ]);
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
        runUuid: "going",
        scenario: "base",
        scenarioLabel: "Base case",
        label: "Base case",
        block: null,
        playbookName: "Long-term planning",
        shortId: "going",
        submittedAt: "2026-12-01T10:00:00Z",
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

describe("runOfResults", () => {
  const ours = backendRun("1a2b3c4d-0000-0000-0000-000000000000");
  const elsewhere = backendRun("9c9c9c9c-0000-0000-0000-000000000000", {
    data_record: { store_url: "s3://manta/p/other", revision_uuid: "r0" },
  });
  const linked = backendRun("0d0d0d0d-0000-0000-0000-000000000000", {
    scenario: "high",
    result_revision_uuid: "rev-1",
  });
  const runs = [elsewhere, ours, linked];

  it.each([
    ["the run its results' names end with", { runId: "1a2b3c4d" }, "base", ours],
    [
      "no run of another scenario, whatever id its results' names end with",
      { runId: "0d0d0d0d" },
      "base",
      undefined,
    ],
    ["no run of another store", { runId: "9c9c9c9c" }, "base", undefined],
    [
      "the run linked to one of its results, when no run has the id their names end with",
      { runId: "4730654c", revisions: ["rev-0", "rev-1"] },
      "high",
      linked,
    ],
    [
      "no run linked to a result of another scenario",
      { runId: "4730654c", revisions: ["rev-1"] },
      "base",
      undefined,
    ],
    ["no run for a result whose name carries no id", { runId: null }, "base", undefined],
  ])("finds %s", (_, group, scenario, expected) => {
    expect(runOfResults({ revisions: [], ...group }, scenario, STORE, runs)).toBe(expected);
  });
});

describe("scenarioRuns", () => {
  const revision = (name: string, label: string, extra: Partial<Revision> = {}): Revision => ({
    name,
    id: `id-${name}`,
    parent: "base",
    kind: "result",
    label,
    description: "",
    open: false,
    results: [],
    aggregation: null,
    ...extra,
  });
  const info = {
    id: STORE,
    revisions: [
      revision("base", "Base case", { parent: null, kind: "scenario" }),
      revision("base/old", "Base case, old"),
      revision("base/expansion-5e6f7a8b", "Run #1 (step: Expansion)"),
      revision("base/expansion-1a2b3c4d", "Run #2 (step: Expansion)"),
      revision("base/dispatch-1a2b3c4d", "Run #2 (step: Dispatch)"),
    ],
  } as RecordInfo;
  const first = backendRun("5e6f7a8b-0000-0000-0000-000000000000");
  const second = backendRun("1a2b3c4d-0000-0000-0000-000000000000", {
    number: 2,
    created_at: "2026-12-02T10:00:00Z",
  });

  it("lists a scenario's results by run, newest run first, then the results no run wrote", () => {
    const listed = scenarioRuns(info, "base", [first, second]).map(({ group, run }) => [
      run?.uuid,
      group.results.map(({ revision: result }) => result.name),
    ]);
    expect(listed).toEqual([
      [second.uuid, ["base/expansion-1a2b3c4d", "base/dispatch-1a2b3c4d"]],
      [first.uuid, ["base/expansion-5e6f7a8b"]],
      [undefined, ["base/old"]],
    ]);
  });

  it("finds an example run copied into the project by the revision its last step wrote", () => {
    const copied = backendRun("7f7f7f7f-0000-0000-0000-000000000000", {
      result_revision_uuid: "id-base/dispatch-1a2b3c4d",
    });
    const [{ run }] = scenarioRuns(info, "base", [copied]);
    expect(run, "the results' names end with the id of the run that first wrote them").toBe(copied);
  });
});
