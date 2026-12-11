// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import type { ResultSelection } from "./inspect-result-selection";
import type { ResultCatalogue } from "./result-source";
import type { InspectResult } from "../../project/lib/record-results";

/** The result a page reads: the element's own, named by its dashboard references, else the Inspect selection's. */
export function resolveShownResult(
  catalogue: Pick<ResultCatalogue, "results">,
  elementResultId: string,
  current: ResultSelection,
): InspectResult {
  const { results } = catalogue;
  const named = (id: string) => (id ? results.find((run) => run.id === id) : undefined);
  return named(elementResultId) ?? named(current.resultId) ?? results[0];
}
