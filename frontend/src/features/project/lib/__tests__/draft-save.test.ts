// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../../../../api/manta";
import type { StoreReference, StoreRevisions } from "../record-server/api";
import type { DraftAttributeChange, DraftScenario } from "../draft-scenarios";
import { storedKey } from "../draft-expansion";

const api = vi.hoisted(() => ({
  createReference: vi.fn(),
  commitRevision: vi.fn(),
  deleteReference: vi.fn(),
  listRevisions: vi.fn(),
}));
vi.mock("../record-server/api", () => api);

import {
  CONFIRM_BYTES,
  commitBatches,
  draftNameProblem,
  hasUnsavableChange,
  MAX_COMMIT_BYTES,
  MAX_SAVE_BYTES,
  referenceName,
  saveDraft,
  SaveFailure,
  SESSION_LOST_WHILE_READING,
  SaveMayHaveLanded,
  SaveNeedsConfirmation,
} from "../draft-save";

const change: DraftAttributeChange = {
  id: "c1",
  kind: "attribute",
  attribute: "capital_cost",
  target: { kind: "filter", ctype: "Generator", carrier: null, location: null },
  op: "multiply",
  value: 2,
};

const draft = (changes: DraftScenario["changes"] = [change]): DraftScenario => ({
  id: "d1",
  recordId: "store",
  parent: "base",
  name: "Cheaper wind",
  description: "Half the cost",
  changes,
  createdAt: "",
  updatedAt: "",
});

const request = (overrides: Partial<Parameters<typeof saveDraft>[0]> = {}) => ({
  project: "p",
  store: "store",
  draft: draft(),
  parent: { name: "base", id: "rev-base" },
  taken: ["base"],
  read: async () => ({
    matches: { c1: ["g1"] },
    stored: { [storedKey("g1", "capital_cost")]: { constant: 10 } },
    periods: [],
  }),
  ...overrides,
});

const reference = (name: string, revision: string): StoreReference => ({
  name,
  kind: "scenario",
  revision,
  base: "base",
  label: name,
  description: null,
});

const store = (references: StoreReference[]): StoreRevisions => ({
  store: "store",
  revisions: [],
  references,
});

const calls: string[] = [];

const refuseCommit = (error: Error) =>
  api.commitRevision.mockImplementation(async () => {
    calls.push("commit");
    throw error;
  });

beforeEach(() => {
  calls.length = 0;
  for (const fn of Object.values(api)) fn.mockReset();
  api.createReference.mockImplementation(async () => void calls.push("create"));
  api.commitRevision.mockImplementation(async (_p, _s, commit) => {
    calls.push("commit");
    return { reference: reference(commit.reference, "rev-new") };
  });
  api.deleteReference.mockImplementation(async () => void calls.push("delete"));
});

describe("the name of a saved scenario's reference", () => {
  it.each([
    ["Cheaper wind", "cheaper-wind"],
    ["  Été 2030 / high-cost!  ", "ete-2030-high-cost"],
    ["", "scenario"],
    ["***", "scenario"],
    ["a".repeat(80), "a".repeat(48)],
  ])("turns %j into %j", (name, expected) => {
    expect(referenceName(name, [])).toBe(expected);
  });

  it("adds a number when a reference of the name exists, whatever its case", () => {
    expect(referenceName("Cheaper wind", ["Cheaper-Wind"])).toBe("cheaper-wind-2");
    expect(referenceName("Cheaper wind", ["cheaper-wind", "cheaper-wind-2"])).toBe(
      "cheaper-wind-3",
    );
  });
});

describe("saving a draft as a scenario", () => {
  it("makes the reference from the parent, then commits the expanded changes to it", async () => {
    const saved = await saveDraft(request());

    expect(calls, "a commit needs the reference first").toEqual(["create", "commit"]);
    expect(api.createReference).toHaveBeenCalledWith("p", "store", {
      name: "cheaper-wind",
      base: "base",
      revision: "rev-base",
      label: "Cheaper wind",
      description: "Half the cost",
    });
    expect(api.commitRevision).toHaveBeenCalledWith("p", "store", {
      reference: "cheaper-wind",
      expected_revision: "rev-base",
      changeset: {
        format: 1,
        operations: [{ op: "set", name: "capital_cost", at: { entity: ["g1"] }, values: [20] }],
      },
    });
    expect(saved.reference.name).toBe("cheaper-wind");
    expect(saved.leftOut).toBe(0);
  });

  it("reports the entities left out", async () => {
    const saved = await saveDraft(
      request({
        read: async () => ({
          matches: { c1: ["g1", "g2", "g3"] },
          stored: { [storedKey("g1", "capital_cost")]: { constant: 1 } },
          periods: [],
        }),
      }),
    );

    expect(saved.leftOut, "g2 and g3 store nothing").toBe(2);
  });

  it("refuses a draft with a new entity before anything is made", async () => {
    const withEntity = draft([
      {
        id: "n",
        kind: "new-entity",
        entity: "x",
        ctype: "Generator",
        carrier: null,
        buses: {},
        values: {},
      },
    ]);

    await expect(saveDraft(request({ draft: withEntity }))).rejects.toThrow(/new entity/);
    expect(hasUnsavableChange(withEntity)).toBe(true);
    expect(calls, "nothing was made").toEqual([]);
  });

  it("makes nothing when no entity has a value to change", async () => {
    await expect(
      saveDraft(
        request({ read: async () => ({ matches: { c1: ["g1"] }, stored: {}, periods: [] }) }),
      ),
    ).rejects.toThrow(/nothing to save/);
    expect(calls).toEqual([]);
  });

  it("says the session stopped when a 502 ends the read of the parent, and makes nothing", async () => {
    const read = async () => {
      throw new Error(
        "IO Error: Failed to send message: HTTP Error: Request returned HTTP 502 for HTTP POST to 'http://localhost:80/quack'",
      );
    };

    const failure = (await saveDraft(request({ read })).catch(
      (error: unknown) => error,
    )) as SaveFailure;

    expect(failure).toBeInstanceOf(SaveFailure);
    expect(failure.message).toBe(SESSION_LOST_WHILE_READING);
    expect(calls, "no reference was made").toEqual([]);
  });

  it("passes on another error of the read as it is", async () => {
    const read = async () => {
      throw new Error("Catalog Error: no such view");
    };

    await expect(saveDraft(request({ read }))).rejects.toThrow("Catalog Error: no such view");
  });

  it("deletes the reference when the commit is refused and the reference has not moved", async () => {
    refuseCommit(new ApiError(422, "operation refused"));
    api.listRevisions.mockResolvedValue(store([reference("cheaper-wind", "rev-base")]));

    const failure = await saveDraft(request()).catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(SaveFailure);
    expect((failure as SaveFailure).message).toBe("operation refused");
    expect((failure as SaveFailure).kept, "no scenario is left").toBeNull();
    expect(calls).toEqual(["create", "commit", "delete"]);
    expect(api.deleteReference).toHaveBeenCalledWith("p", "store", "cheaper-wind");
  });

  it("keeps the reference when the commit failed after it moved", async () => {
    refuseCommit(new Error("connection lost"));
    api.listRevisions.mockResolvedValue(store([reference("cheaper-wind", "rev-new")]));

    const failure = (await saveDraft(request()).catch((error: unknown) => error)) as SaveFailure;

    expect(failure.kept, "the commit landed, so the scenario stays").toBe("cheaper-wind");
    expect(failure.message).toMatch(/connection lost.*kept/);
    expect(api.deleteReference).not.toHaveBeenCalled();
  });

  it("keeps the reference when it cannot be read back", async () => {
    refuseCommit(new Error("connection lost"));
    api.listRevisions.mockRejectedValue(new Error("offline"));

    const failure = (await saveDraft(request()).catch((error: unknown) => error)) as SaveFailure;

    expect(failure.kept).toBe("cheaper-wind");
    expect(api.deleteReference).not.toHaveBeenCalled();
  });

  it("tells the user to reload when the parent has moved", async () => {
    api.commitRevision.mockRejectedValue(
      new ApiError(409, "Reference 'base' points to revision x"),
    );
    api.listRevisions.mockResolvedValue(store([reference("cheaper-wind", "rev-base")]));

    await expect(saveDraft(request())).rejects.toThrow(/reload the page.*points to revision x/);
    expect(api.deleteReference, "the reference made for the save is removed").toHaveBeenCalled();
  });

  it("says the backend's refusal of a name the project already uses, with no reload", async () => {
    const detail =
      "A scenario called “Cheaper wind” already exists in this project. Pick another name.";
    api.createReference.mockRejectedValue(new ApiError(409, detail));

    const failure = await saveDraft(request()).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(SaveFailure);
    expect(
      (failure as SaveFailure).message,
      "the backend's own words, nothing about reloading",
    ).toBe(detail);
    expect(api.commitRevision).not.toHaveBeenCalled();
  });

  it("tells the user to reload when the reference cannot be made because the project changed", async () => {
    api.createReference.mockRejectedValue(
      new ApiError(409, "Reference 'cheaper-wind' already exists"),
    );

    await expect(saveDraft(request())).rejects.toThrow(/reload the page.*already exists/);
    expect(api.commitRevision).not.toHaveBeenCalled();
    expect(api.listRevisions, "there is no reference of ours to undo").not.toHaveBeenCalled();
  });
});

describe("a draft's name", () => {
  const revisions = [
    { label: "Base" },
    { label: "Cheaper offshore wind" },
    { label: "Dear wind #1" },
  ];
  const drafts = [
    { id: "d1", recordId: "store", name: "Dear solar" },
    { id: "d2", recordId: "other", name: "Dear gas" },
  ];
  const problem = (name: string, draftId?: string) =>
    draftNameProblem(name, { revisions, drafts, recordId: "store", draftId });

  it("is refused when a scenario of the project has it, trimmed and in any case", () => {
    expect(problem("  cheaper OFFSHORE wind ")).toBe(
      "A scenario called “cheaper OFFSHORE wind” already exists in this project. Pick another name.",
    );
  });

  it("is refused when another draft of the store has it", () => {
    expect(problem("dear solar")).toMatch(/Another draft has this name/);
  });

  it("is refused when a run result has it, as the backend refuses any reference's label", () => {
    expect(problem("dear wind #1")).toMatch(/already exists in this project/);
  });

  it("is allowed when it is new, or only a draft of another store has it", () => {
    expect(problem("Cheaper solar"), "a new name").toBeNull();
    expect(problem("Dear gas"), "drafts of another store do not count").toBeNull();
    expect(problem("   "), "an empty name is refused elsewhere").toBeNull();
  });

  it("is allowed when a draft keeps its own name", () => {
    expect(problem(" Dear Solar", "d1")).toBeNull();
  });
});

const operation = (bytes: number) => ({
  op: "set" as const,
  name: "x".repeat(bytes),
  at: {},
  value: 1,
});

describe("the commits of a save", () => {
  it("keeps the operations in order, in runs under the byte limit", () => {
    const half = MAX_COMMIT_BYTES / 2 - 100;
    const sizes = [half, half, half, 100, MAX_COMMIT_BYTES * 2];
    const batches = commitBatches(sizes.map(operation));

    expect(batches.map((batch) => batch.length)).toEqual([2, 2, 1]);
    for (const batch of batches.filter((run) => run.length > 1))
      expect(
        JSON.stringify(batch).length,
        "a run of several operations fits one commit",
      ).toBeLessThanOrEqual(MAX_COMMIT_BYTES + batch.length);
  });

  it("gives an operation over the limit a commit of its own", () => {
    expect(
      commitBatches([operation(10), operation(MAX_COMMIT_BYTES + 1), operation(10)]),
    ).toHaveLength(3);
  });

  const bigDraft = () =>
    draft(
      ["c1", "c2"].map((id) => ({
        id,
        kind: "attribute" as const,
        attribute: "capital_cost",
        target: { kind: "filter" as const, ctype: "Generator", carrier: null, location: null },
        op: "set" as const,
        value: 3,
      })),
    );
  const bigRead = async () => ({
    matches: { c1: ["a".repeat(MAX_COMMIT_BYTES * 0.6)], c2: ["b".repeat(MAX_COMMIT_BYTES * 0.6)] },
    stored: {},
    periods: [],
  });

  it("commits each run on the revision the one before made", async () => {
    api.commitRevision.mockImplementation(async (_p, _s, commit) => {
      calls.push("commit");
      return { reference: reference(commit.reference, `rev-${calls.length}`) };
    });

    const saved = await saveDraft(request({ draft: bigDraft(), read: bigRead, confirmed: true }));

    expect(api.commitRevision.mock.calls.map(([, , commit]) => commit.expected_revision)).toEqual([
      "rev-base",
      "rev-2",
    ]);
    expect(saved.reference.revision, "the scenario is the last commit's revision").toBe("rev-3");
  });

  it("deletes the reference when a later commit fails, whatever it moved to", async () => {
    api.commitRevision
      .mockResolvedValueOnce({ reference: reference("cheaper-wind", "rev-1") })
      .mockRejectedValueOnce(new Error("connection lost"));
    api.listRevisions.mockResolvedValue(store([reference("cheaper-wind", "rev-1")]));

    const failure = (await saveDraft(
      request({ draft: bigDraft(), read: bigRead, confirmed: true }),
    ).catch((error: unknown) => error)) as SaveFailure;

    expect(failure.kept, "a part of a scenario is no scenario").toBeNull();
    expect(api.deleteReference).toHaveBeenCalledWith("p", "store", "cheaper-wind");
  });
});

describe("the size of a save", () => {
  const sized = (bytes: number) => ({
    draft: draft([{ ...change, op: "set" as const, value: 3 }]),
    read: async () => ({ matches: { c1: ["e".repeat(bytes)] }, stored: {}, periods: [] }),
  });

  it("asks first above the confirm size, and makes nothing until it is confirmed", async () => {
    const failure = await saveDraft(request(sized(CONFIRM_BYTES + 1000))).catch(
      (error: unknown) => error,
    );

    expect(failure).toBeInstanceOf(SaveNeedsConfirmation);
    expect((failure as SaveNeedsConfirmation).message).toMatch(/about 2 MB.*about a minute/);
    expect(calls, "nothing was made").toEqual([]);

    await saveDraft(request({ ...sized(CONFIRM_BYTES + 1000), confirmed: true }));
    expect(calls).toEqual(["create", "commit"]);
  });

  it("refuses a save above the largest size, confirmed or not", async () => {
    const failure = (await saveDraft(
      request({ ...sized(MAX_SAVE_BYTES + 1000), confirmed: true }),
    ).catch((error: unknown) => error)) as SaveFailure;

    expect(failure).toBeInstanceOf(SaveFailure);
    expect(failure.message).toMatch(/over the .* MB that one save takes/);
    expect(calls, "nothing was made").toEqual([]);
  });

  it("saves a small change with no question", async () => {
    await saveDraft(request(sized(1000)));
    expect(calls).toEqual(["create", "commit"]);
  });
});

describe("adding the changes of a draft to its scenario", () => {
  const amending = (overrides: Partial<Parameters<typeof saveDraft>[0]> = {}) =>
    request({
      draft: { ...draft(), parent: "wind", amend: true },
      parent: { name: "wind", id: "rev-wind" },
      ...overrides,
    });

  it("commits once to the scenario's own reference and makes none", async () => {
    const saved = await saveDraft(amending());

    expect(calls, "no reference is made").toEqual(["commit"]);
    expect(api.commitRevision).toHaveBeenCalledWith("p", "store", {
      reference: "wind",
      expected_revision: "rev-wind",
      changeset: {
        format: 1,
        operations: [{ op: "set", name: "capital_cost", at: { entity: ["g1"] }, values: [20] }],
      },
    });
    expect(saved.reference.revision).toBe("rev-new");
  });

  it("refuses changes that need more than one commit before anything is sent", async () => {
    const half = Math.floor(MAX_COMMIT_BYTES * 0.8);
    const two = draft([
      { ...change, id: "a", op: "set", value: 3 },
      { ...change, id: "b", attribute: "marginal_cost", op: "set", value: 3 },
    ]);
    const failure = (await saveDraft(
      amending({
        draft: { ...two, parent: "wind", amend: true },
        read: async () => ({
          matches: { a: ["e".repeat(half)], b: ["f".repeat(half)] },
          stored: {},
          periods: [],
        }),
      }),
    ).catch((error: unknown) => error)) as SaveFailure;

    expect(failure).toBeInstanceOf(SaveFailure);
    expect(failure.message).toMatch(/separate drafts/);
    expect(calls, "nothing was sent").toEqual([]);
  });

  it("refuses a stale scenario with the project-changed text and keeps nothing", async () => {
    refuseCommit(new ApiError(409, "reference moved"));

    const failure = (await saveDraft(amending()).catch((error: unknown) => error)) as SaveFailure;

    expect(failure.message).toMatch(/project changed while saving.*reference moved/);
    expect(api.listRevisions, "a refusal is not checked").not.toHaveBeenCalled();
    expect(api.deleteReference, "the user's scenario is never deleted").not.toHaveBeenCalled();
  });

  it("asks before saving again when its answer failed after the reference moved, whoever moved it", async () => {
    refuseCommit(new Error("connection lost"));
    api.listRevisions.mockResolvedValue(store([reference("wind", "rev-new")]));

    const failure = await saveDraft(amending()).catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(SaveMayHaveLanded);
    expect((failure as Error).message).toMatch(
      /connection lost.*may already hold these changes.*a second time/,
    );
    expect(api.deleteReference).not.toHaveBeenCalled();
  });

  it("refuses one operation above the commit size, not only several", async () => {
    const failure = (await saveDraft(
      amending({
        draft: { ...draft([{ ...change, op: "set", value: 3 }]), parent: "wind", amend: true },
        read: async () => ({
          matches: { c1: ["e".repeat(MAX_COMMIT_BYTES + 1000)] },
          stored: {},
          periods: [],
        }),
      }),
    ).catch((error: unknown) => error)) as SaveFailure;

    expect(failure).toBeInstanceOf(SaveFailure);
    expect(failure.message).toMatch(/separate drafts/);
    expect(calls, "nothing was sent").toEqual([]);
  });

  it("fails and leaves the scenario alone when its answer failed and the reference did not move", async () => {
    refuseCommit(new Error("connection lost"));
    api.listRevisions.mockResolvedValue(store([reference("wind", "rev-wind")]));

    const failure = (await saveDraft(amending()).catch((error: unknown) => error)) as SaveFailure;

    expect(failure).toBeInstanceOf(SaveFailure);
    expect(failure.message).toBe("connection lost");
    expect(failure.kept).toBeNull();
    expect(api.deleteReference).not.toHaveBeenCalled();
  });
});
