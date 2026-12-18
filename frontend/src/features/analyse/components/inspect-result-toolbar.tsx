// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { Toolbar } from "@base-ui/react/toolbar";
import { LuChartColumn } from "react-icons/lu";
import {
  resolveResultSelection,
  selectResult,
  useResultSelection,
} from "../lib/inspect-result-selection";
import { useLoadResultCatalogue } from "../lib/use-result-data";
import { useResultName } from "../lib/use-runs";
import { ToolbarModeMenu } from "../../project/components/toolbar-mode-menu";
import { AggregationMark } from "./aggregation-mark";

// The data pages' toolbar: which of the record's results they show. Hidden until the catalogue has results.
export function InspectResultToolbar() {
  const catalogueState = useLoadResultCatalogue();
  const selection = useResultSelection();
  const resultName = useResultName();
  if (catalogueState.status !== "ready" || catalogueState.catalogue.results.length === 0)
    return null;
  const { results } = catalogueState.catalogue;
  const { selectedRun } = resolveResultSelection(catalogueState.catalogue, selection);

  const resultOptions = results.map((run) => ({
    value: run.id,
    label: resultName(run),
    icon: LuChartColumn,
  }));

  return (
    <>
      <Toolbar.Group className="flex items-center gap-0.5">
        <ToolbarModeMenu
          label="Result"
          options={resultOptions}
          value={selectedRun.id}
          onChange={selectResult}
          showLabel
          disabled={results.length < 2}
          disabledHint="the only one there is"
        />
        <AggregationMark result={selectedRun.id} labelled />
      </Toolbar.Group>
      <Toolbar.Separator className="bg-surface-600 mx-1 h-5 w-px" />
    </>
  );
}
