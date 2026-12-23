// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { getResultSelection } from "../project/lib/record-server/api";
import type { RecordHandle } from "../project/lib/record-server/handle";

// Which periods a result solved: the one rule that Inspect's period control and Analyse share.

/** The one period that the step which wrote the result selected, or null when it selected none or the result has no recorded run. */
export async function readSelectedPeriod(handle: RecordHandle): Promise<string | null> {
  const { selection } = await getResultSelection(handle.project, handle.store, handle.revision);
  return selection?.period === undefined ? null : String(selection.period);
}

/**
 * The periods a result solved, in order: those its `p` has a value in, of the periods its step
 * solved, which are the one that `readSelected` gives, or all of them when it gives null. A run of
 * some periods has the record's other periods in its snapshots too, with no dispatch, and the
 * result of a later step keeps the `p` that earlier steps wrote in the periods it did not solve
 * itself. A record without periods has one, named "".
 */
export async function readSolvedPeriods(
  handle: RecordHandle,
  hasPeriods: boolean,
  readSelected: (handle: RecordHandle) => Promise<string | null>,
): Promise<string[]> {
  if (!(await handle.register()).views.attributes?.includes("p")) return [];
  const rows = await handle.serverQuery<{ period: string }>(
    `SELECT DISTINCT ${hasPeriods ? "snapshot.period::VARCHAR" : "''"} AS period
    FROM ${handle.name("attributes.p")}
    WHERE snapshot.timestep IS NOT NULL ORDER BY 1`,
  );
  if (rows.length === 0) return [];
  const selected = hasPeriods ? await readSelected(handle) : null;
  return rows.map(({ period }) => period).filter((one) => selected === null || one === selected);
}
