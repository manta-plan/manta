// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { lineageOf, rootOf } from "../project/lib/record-server/record-info";
import type { StoreRevisions } from "../project/lib/record-server/api";

/**
 * The revision a run starts from: the one the scenario `name` points to now, or the root
 * scenario's when no scenario is picked. A scenario that is no longer in the store is an error,
 * not the root, so a run is never taken for one it did not start from.
 */
export function runRevision(found: StoreRevisions, name: string | null): string {
  if (name === null) return rootOf(found.references, lineageOf(found)).revision;
  const reference = found.references.find((item) => item.name === name && item.kind === "scenario");
  if (reference === undefined)
    throw new Error(`The scenario "${name}" is no longer in the data record. Pick another one.`);
  return reference.revision;
}
