// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { ApiError } from "../../../api/manta";
import {
  commitRevision,
  createReference,
  deleteReference,
  listRevisions,
} from "./record-server/api";
import type { SetOperation, StoreReference } from "./record-server/api";
import type { Revision } from "./record-server/types";
import { expandChanges, type DraftBase } from "./draft-expansion";
import type { DraftScenario } from "./draft-scenarios";

// Saving a draft as a scenario of the project (ADR 699): a reference made
// from the draft's parent, then a commit of the draft's changes to it.

/** Why a draft with a new entity cannot be saved, for the action's title. */
export const NEW_ENTITY_UNSAVABLE =
  "A new entity cannot be saved to the project yet: remove it from the draft to save the rest.";

/** Whether the draft has a change that cannot be committed yet: a new entity. */
export function hasUnsavableChange(draft: DraftScenario): boolean {
  return draft.changes.some((change) => change.kind === "new-entity");
}

/** What the backend answers when a scenario would take a name the project already uses. */
export const nameTakenText = (name: string) =>
  `A scenario called “${name.trim()}” already exists in this project. Pick another name.`;

const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/**
 * Why a draft cannot be called `name`, or null when it can: a scenario or run result of its store
 * has the name, or another of its drafts does. Names compare trimmed and case-insensitive, as the
 * backend compares them, and a draft keeps its own name.
 */
export function draftNameProblem(
  name: string,
  {
    revisions,
    drafts,
    recordId,
    draftId,
  }: {
    revisions: readonly Pick<Revision, "label">[];
    drafts: readonly Pick<DraftScenario, "id" | "recordId" | "name">[];
    recordId: string;
    draftId?: string;
  },
): string | null {
  if (name.trim() === "") return null;
  if (revisions.some((revision) => sameName(revision.label, name))) return nameTakenText(name);
  if (
    drafts.some(
      (draft) => draft.id !== draftId && draft.recordId === recordId && sameName(draft.name, name),
    )
  )
    return "Another draft has this name. Pick another name.";
  return null;
}

/** A refusal of the backend's because the project already has a scenario of that name. */
export const isNameTaken = (error: unknown) =>
  error instanceof ApiError &&
  error.status === 409 &&
  error.message.startsWith("A scenario called ");

const NAME_LENGTH = 48;

/**
 * The name of the reference a draft is saved under: its name in lowercase
 * letters, digits and dashes (what a reference name allows, with no
 * slash), `scenario` when nothing is left, and `-2`, `-3`, … when a reference
 * of that name exists.
 */
export function referenceName(draftName: string, taken: Iterable<string>): string {
  const slug = draftName
    .normalize("NFKD")
    .replace(/\p{M}+/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .slice(0, NAME_LENGTH)
    .replace(/^-+|-+$/g, "");
  const base = slug === "" ? "scenario" : slug;
  const used = new Set([...taken].map((name) => name.toLowerCase()));
  if (!used.has(base)) return base;
  for (let n = 2; ; n++) if (!used.has(`${base}-${n}`)) return `${base}-${n}`;
}

/**
 * The most bytes of operations one commit carries. The backend waits 60
 * seconds for the session to apply a commit, and on the example project a
 * commit of 8 MB of series values took longer, while Caddy accepts 10 MB.
 * This size is a guess that ends well inside the wait.
 */
export const MAX_COMMIT_BYTES = 2_000_000;

/**
 * The operations in runs that each serialise to at most MAX_COMMIT_BYTES, in
 * order. An operation larger than that is a run of its own.
 */
export function commitBatches(operations: SetOperation[]): SetOperation[][] {
  const batches: SetOperation[][] = [];
  let bytes = 0;
  for (const operation of operations) {
    const size = JSON.stringify(operation).length + 1;
    if (batches.length === 0 || bytes + size > MAX_COMMIT_BYTES) {
      batches.push([]);
      bytes = 0;
    }
    batches[batches.length - 1].push(operation);
    bytes += size;
  }
  return batches;
}

/** The size of a save above which the user is asked to confirm it: it takes more than one commit. */
export const CONFIRM_BYTES = 2_000_000;

/** The size of a save above which it is refused: about ten commits, and several minutes. */
export const MAX_SAVE_BYTES = 25_000_000;

/** What one measured save did: 11 MB of series values took a few minutes. A rough rate, for the estimate shown. */
const BYTES_PER_MINUTE = 3_000_000;

export const megabytes = (bytes: number) => Math.max(0.1, Math.round(bytes / 100_000) / 10);

/** About how many minutes a save of `bytes` takes. */
export const estimatedMinutes = (bytes: number) =>
  Math.max(1, Math.round(bytes / BYTES_PER_MINUTE));

const minutesText = (bytes: number) =>
  estimatedMinutes(bytes) === 1 ? "about a minute" : `about ${estimatedMinutes(bytes)} minutes`;

/** The save is large enough to ask first: nothing was made, and `confirmed: true` saves it. */
export class SaveNeedsConfirmation extends Error {
  readonly bytes: number;

  constructor(bytes: number) {
    super(`This save is about ${megabytes(bytes)} MB of values and takes ${minutesText(bytes)}.`);
    this.bytes = bytes;
  }
}

/** The bytes of the operations as the commits carry them. */
export function operationBytes(operations: SetOperation[]): number {
  return operations.reduce((sum, operation) => sum + JSON.stringify(operation).length + 1, 0);
}

/** What a save needs: where the draft goes, the scenario it starts from, and how to read that scenario. */
export interface SaveRequest {
  project: string;
  store: string;
  draft: DraftScenario;
  /** The scenario the draft starts from: its reference name and the revision it was read at. */
  parent: { name: string; id: string };
  /** The names of the references the store holds. */
  taken: string[];
  /** Reads what the parent stores for the draft's changes. */
  read: () => Promise<DraftBase>;
  /** The user agreed to a save over CONFIRM_BYTES. */
  confirmed?: boolean;
}

export interface SavedScenario {
  reference: StoreReference;
  /** Entities a `multiply` or `add` had no value to change on. */
  leftOut: number;
}

/** A save that failed, with what to tell the user. */
export class SaveFailure extends Error {
  /** The scenario made and kept: the commit may have landed although its answer failed. */
  readonly kept: string | null;

  constructor(message: string, kept: string | null = null) {
    super(message);
    this.kept = kept;
  }
}

/**
 * A save onto a scenario whose commit may have landed although its answer failed, or whose
 * reference another writer moved: the scenario may already hold the changes, and saving again
 * would apply them twice. The draft is kept, and the user chooses.
 */
export class SaveMayHaveLanded extends Error {}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** The text as a sentence: with a full stop at its end. */
function sentence(text: string): string {
  return /[.!?]$/.test(text) ? text : `${text}.`;
}

/** Whether the error is the session ending a read with a 502, as it does when it is killed for running out of memory. */
export const isSessionLost = (error: unknown): boolean =>
  /HTTP 502|Bad Gateway/i.test(describe(error));

/** What a read of the parent says when the session ended it. */
export const SESSION_LOST_WHILE_READING =
  "The session stopped while reading the values these changes apply to, most likely because there are too many of them. Nothing was saved. Narrow the changes to fewer entities, for example one carrier or one location, and save them in separate drafts.";

/** What a refusal says when the project's scenarios moved under the save: the parent changed, or the session ended. */
function failureText(error: unknown): string {
  if (isNameTaken(error)) return describe(error);
  if (error instanceof ApiError && error.status === 409)
    return `The project changed while saving: reload the page and save again. ${error.message}`;
  return describe(error);
}

/**
 * Deletes the reference the save made after a failed commit, unless the failed
 * commit was the last and the reference moved past the revisions the save
 * knows: that commit may have landed although its answer failed, and then the
 * reference holds the whole scenario. Any other reference holds none of it or
 * only a part, so it is deleted. Resolves to whether it was deleted.
 */
async function deleteUnlessWhole(
  { project, store }: SaveRequest,
  name: string,
  known: string[],
  lastCommit: boolean,
): Promise<boolean> {
  const found = (await listRevisions(project, store)).references.find(
    (reference) => reference.name === name,
  );
  if (!found) return true;
  if (lastCommit && !known.includes(found.revision)) return false;
  await deleteReference(project, store, name);
  return true;
}

async function undoReference(
  request: SaveRequest,
  name: string,
  cause: unknown,
  known: string[],
  lastCommit: boolean,
): Promise<never> {
  const message = failureText(cause);
  try {
    if (await deleteUnlessWhole(request, name, known, lastCommit)) throw new SaveFailure(message);
  } catch (error) {
    if (error instanceof SaveFailure) throw error;
    throw new SaveFailure(
      `${message} The scenario ${name} could not be checked and was kept: ${describe(error)}`,
      name,
    );
  }
  throw new SaveFailure(
    `${message} The commit may have gone through, so the scenario ${name} was kept.`,
    name,
  );
}

/**
 * Adds the operations to the draft's parent scenario with one commit, which either moves its
 * reference or leaves it. Operations that need more than one commit are refused, because no route
 * moves a reference back. A commit whose answer failed may have landed, or another writer may have
 * moved the reference: the draft is kept, and the user is asked before it is saved again.
 */
async function amendScenario(
  request: SaveRequest,
  operations: SetOperation[],
  leftOut: number,
): Promise<SavedScenario> {
  const { project, store, parent } = request;
  if (operationBytes(operations) > MAX_COMMIT_BYTES)
    throw new SaveFailure(
      `These changes are about ${megabytes(operationBytes(operations))} MB of values, over the ${megabytes(MAX_COMMIT_BYTES)} MB that one save onto a scenario takes. Narrow them to fewer entities, for example one carrier or one location, and add them in separate drafts.`,
    );
  try {
    const { reference } = await commitRevision(project, store, {
      reference: parent.name,
      expected_revision: parent.id,
      changeset: { format: 1, operations },
    });
    return { reference, leftOut };
  } catch (error) {
    const message = failureText(error);
    if (error instanceof ApiError && error.status === 409) throw new SaveFailure(message);
    let moved: boolean;
    try {
      const found = (await listRevisions(project, store)).references.find(
        (reference) => reference.name === parent.name,
      );
      moved = found !== undefined && found.revision !== parent.id;
    } catch (checkError) {
      throw new SaveFailure(
        `${sentence(message)} The scenario ${parent.name} could not be checked: ${describe(checkError)}`,
      );
    }
    if (moved)
      throw new SaveMayHaveLanded(
        `${sentence(message)} The scenario ${parent.name} has moved on since this save began, so it may already hold these changes, and saving again would add them a second time. The scenario is shown as it is now.`,
      );
    throw new SaveFailure(message);
  }
}

/**
 * Saves the draft: expands its changes against the parent, makes the
 * reference, then commits the operations in as many commits as the size limit
 * needs. A failure after the reference was made deletes it (see
 * deleteUnlessWhole) and throws a SaveFailure; the caller keeps the draft.
 */
export async function saveDraft(request: SaveRequest): Promise<SavedScenario> {
  const { project, store, draft, parent } = request;
  if (hasUnsavableChange(draft)) throw new SaveFailure(NEW_ENTITY_UNSAVABLE);
  let base: DraftBase;
  try {
    base = await request.read();
  } catch (error) {
    if (isSessionLost(error)) throw new SaveFailure(SESSION_LOST_WHILE_READING);
    throw error;
  }
  const { operations, leftOut } = expandChanges(draft.changes, base);
  if (operations.length === 0)
    throw new SaveFailure(
      draft.changes.length === 0
        ? "The draft has no changes to save."
        : "None of the entities in the draft has a value to change, so there is nothing to save.",
    );

  if (draft.amend) return amendScenario(request, operations, leftOut);

  const bytes = operationBytes(operations);
  if (bytes > MAX_SAVE_BYTES)
    throw new SaveFailure(
      `This draft is about ${megabytes(bytes)} MB of values, over the ${megabytes(MAX_SAVE_BYTES)} MB that one save takes. Narrow its changes to fewer entities, for example one carrier or one location, and save them in separate drafts.`,
    );
  if (bytes > CONFIRM_BYTES && !request.confirmed) throw new SaveNeedsConfirmation(bytes);

  const name = referenceName(draft.name, request.taken);
  try {
    await createReference(project, store, {
      name,
      base: parent.name,
      revision: parent.id,
      label: draft.name,
      ...(draft.description ? { description: draft.description } : {}),
    });
  } catch (error) {
    throw new SaveFailure(failureText(error));
  }
  const batches = commitBatches(operations);
  const known = [parent.id];
  let reference: StoreReference | null = null;
  for (const [index, batch] of batches.entries()) {
    try {
      ({ reference } = await commitRevision(project, store, {
        reference: name,
        expected_revision: known[known.length - 1],
        changeset: { format: 1, operations: batch },
      }));
      known.push(reference.revision);
    } catch (error) {
      return undoReference(request, name, error, known, index === batches.length - 1);
    }
  }
  return { reference: reference!, leftOut };
}
