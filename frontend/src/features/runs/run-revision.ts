// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { listRevisions, type StoreRevisions } from "../project/lib/record-server/api";
import type { DataRecordChoice } from "./types";

/**
 * The revision a run starts from: the one the scenario `name` points to now. A scenario that is
 * no longer in the store is an error, not the root, so a run is never taken for one it did not start from.
 */
export function runRevision(found: StoreRevisions, name: string): string {
  const reference = found.references.find((item) => item.name === name && item.kind === "scenario");
  if (reference === undefined)
    throw new Error(`The scenario "${name}" is no longer in the data record. Pick another one.`);
  return reference.revision;
}

/** The data record `name` of a project, at the revision its `scenario` points to now. */
export async function currentDataRecord(
  projectId: string,
  name: string,
  scenario: string,
): Promise<DataRecordChoice> {
  return { name, revision_uuid: runRevision(await listRevisions(projectId, name), scenario) };
}
