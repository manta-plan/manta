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
import type { StoreReference } from "./record-server/api";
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

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** What a refusal says when the project's scenarios moved under the save: the parent changed, or the session ended. */
function failureText(error: unknown): string {
  if (error instanceof ApiError && error.status === 409)
    return `The project changed while saving: reload the page and save again. ${error.message}`;
  return describe(error);
}

/**
 * Deletes the reference the save made, unless it has moved off the parent's
 * revision: a commit whose answer failed may still have landed, and then the
 * reference holds the scenario. Resolves to whether it was deleted.
 */
async function deleteUnmoved(
  { project, store }: SaveRequest,
  name: string,
  revision: string,
): Promise<boolean> {
  const found = (await listRevisions(project, store)).references.find(
    (reference) => reference.name === name,
  );
  if (!found || found.revision !== revision) return false;
  await deleteReference(project, store, name);
  return true;
}

async function undoReference(request: SaveRequest, name: string, cause: unknown): Promise<never> {
  const message = failureText(cause);
  try {
    if (await deleteUnmoved(request, name, request.parent.id)) throw new SaveFailure(message);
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
 * Saves the draft: expands its changes against the parent, makes the
 * reference, then commits. A failure after the reference was made deletes it
 * (see deleteUnmoved) and throws a SaveFailure; the caller keeps the draft.
 */
export async function saveDraft(request: SaveRequest): Promise<SavedScenario> {
  const { project, store, draft, parent } = request;
  if (hasUnsavableChange(draft)) throw new SaveFailure(NEW_ENTITY_UNSAVABLE);
  const { operations, leftOut } = expandChanges(draft.changes, await request.read());
  if (operations.length === 0)
    throw new SaveFailure(
      draft.changes.length === 0
        ? "The draft has no changes to save."
        : "None of the entities in the draft has a value to change, so there is nothing to save.",
    );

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
  try {
    const { reference } = await commitRevision(project, store, {
      reference: name,
      expected_revision: parent.id,
      changeset: { format: 1, operations },
    });
    return { reference, leftOut };
  } catch (error) {
    return undoReference(request, name, error);
  }
}
