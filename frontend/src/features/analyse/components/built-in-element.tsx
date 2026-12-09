// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { useContext, useMemo, useState } from "react";
import { BUILT_IN_ELEMENT_SPECS } from "../lib/built-in-element-specs";
import { DIFFERENCE_ELEMENT_ID } from "../lib/difference-options";
import { querySql } from "../lib/custom-query";
import { ResultContext } from "../lib/result-comparison";
import type { CustomItem } from "../lib/element-sets";
import type { ViewState } from "../../project/store/types";
import { useProjectStore } from "../../project/store/project-store";
import { CustomElement } from "./custom-element";
import { RunDifferenceElement } from "./run-difference-element";

const noop = () => {};

/** A built-in element, or the one that draws no query of its own: the difference between two runs. */
export function BuiltInElement(props: {
  elementId: string;
  resultName: string;
  comparison?: { id: string; label: string } | null;
}) {
  const resultId = useContext(ResultContext);
  if (props.elementId === DIFFERENCE_ELEMENT_ID)
    return (
      <RunDifferenceElement
        selectedRun={{ id: resultId, label: props.resultName }}
        comparisonRun={props.comparison ?? null}
      />
    );
  return <QueryBuiltInElement {...props} />;
}

/** A built-in element made from a spec: its spec drawn as the custom element it is, for the result in ResultContext (drawing the compared one inside itself, if any). */
function QueryBuiltInElement({
  elementId,
  resultName,
  comparison = null,
}: {
  elementId: string;
  resultName: string;
  comparison?: { id: string; label: string } | null;
}) {
  const resultId = useContext(ResultContext);
  const spec = BUILT_IN_ELEMENT_SPECS[elementId];
  const [mapViewState, setMapViewState] = useState<ViewState>(
    () => useProjectStore.getState().viewState,
  );
  // The read-only editor's tab (Builder or SQL); nothing else about a built-in changes.
  const [mode, setMode] = useState<CustomItem["mode"]>("builder");
  const item = useMemo<CustomItem>(
    () => ({
      id: elementId,
      kind: "custom",
      mode,
      sql: querySql(spec.query),
      title: spec.label,
      subtitle: spec.subtitle,
      query: spec.query,
      chart: spec.chart,
      mapViewState,
      overlay: spec.overlay,
      mapScale: spec.mapScale,
    }),
    [elementId, spec, mode, mapViewState],
  );
  const result = useMemo(() => ({ id: resultId, label: resultName }), [resultId, resultName]);
  return (
    <CustomElement
      item={item}
      builtIn
      onChange={(patch) => {
        if (patch.mapViewState) setMapViewState(patch.mapViewState);
        if (patch.mode) setMode(patch.mode);
      }}
      onDuplicate={noop}
      selectedRun={result}
      comparisonRun={comparison}
      startsEditing={false}
    />
  );
}
