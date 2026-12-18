// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import type { RecordInfo } from "../../project/lib/record-server/types";
import { recordResults } from "../../project/lib/record-results";
import { DEFAULT_RESULT_REF } from "../data/dashboards";
import { isDataPageId } from "./data-pages";
import { isLatestRef, refScenario } from "./run-refs";

const DASHBOARD_ADDRESS = /\/analyse\/([^/?#]+)$/;

function decoded(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

/**
 * The result a dashboard at `pathname` most likely shows, as the record's revision name: the last
 * result of the scenario a dashboard's reference follows by default. A guess made from the
 * address alone, before the record is read: a dashboard that shows another result switches to it
 * as before. Null for any other address.
 */
export function likelyDashboardResult(info: RecordInfo, pathname: string): string | null {
  const segment = DASHBOARD_ADDRESS.exec(pathname)?.[1];
  if (!segment || isDataPageId(decoded(segment)) || !isLatestRef(DEFAULT_RESULT_REF)) return null;
  const scenario = refScenario(DEFAULT_RESULT_REF);
  return recordResults(info).findLast((result) => result.scenario === scenario)?.id ?? null;
}
