// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { useContext } from "react";
import { useResultSelection } from "./inspect-result-selection";
import { resolveShownResult } from "./shown-result";
import { ResultContext } from "./result-comparison";
import type { InspectResult } from "../../project/lib/record-results";
import { useResultCatalogue } from "./use-result-data";

/**
 * The result the page reads: inside a dashboard element, the one its references resolve to;
 * on a data page, the one the toolbar selected.
 */
export function useShownResult(): InspectResult {
  const catalogue = useResultCatalogue();
  return resolveShownResult(catalogue, useContext(ResultContext), useResultSelection());
}
