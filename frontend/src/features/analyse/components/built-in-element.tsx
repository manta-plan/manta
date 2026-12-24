// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { useContext, useMemo, useState } from "react";
import { BUILT_IN_ELEMENT_SPECS } from "../lib/built-in-element-specs";
import { DIFFERENCE_ELEMENT_ID } from "../lib/difference-options";
import { querySql, type Resolution } from "../lib/custom-query";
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
  if (!(props.elementId in BUILT_IN_ELEMENT_SPECS)) return <MissingBuiltInElement />;
  return <QueryBuiltInElement {...props} />;
}

/** The tile of a built-in element that a saved dashboard names but Manta no longer has. */
function MissingBuiltInElement() {
  return (
    <div
      role="status"
      data-settled=""
      className="border-warn-500/40 bg-warn-500/10 text-surface-200 flex h-full min-h-[120px] flex-col items-center justify-center gap-1 rounded border px-4 py-6 text-center text-[12px]"
    >
      <span className="font-medium">Element no longer available</span>
      <span className="text-surface-300 text-[11px]">
        This built-in element was renamed or removed. Remove it and add it again from the library.
      </span>
    </div>
  );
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
  // The one setting a reader of a built-in changes: how finely its snapshot axis is grouped.
  const [resolution, setResolution] = useState<Resolution | undefined>(undefined);
  const item = useMemo<CustomItem>(
    () => ({
      id: elementId,
      kind: "custom",
      mode,
      sql: querySql(spec.query),
      title: spec.label,
      subtitle: spec.subtitle,
      query: resolution ? { ...spec.query, resolution } : spec.query,
      chart: spec.chart,
      options: spec.options,
      mapViewState,
      overlay: spec.overlay,
      mapScale: spec.mapScale,
    }),
    [elementId, spec, mode, mapViewState, resolution],
  );
  const result = useMemo(() => ({ id: resultId, label: resultName }), [resultId, resultName]);
  return (
    <CustomElement
      item={item}
      builtIn
      onChange={(patch) => {
        if (patch.mapViewState) setMapViewState(patch.mapViewState);
        if (patch.mode) setMode(patch.mode);
        if (patch.query) setResolution(patch.query.resolution);
      }}
      onDuplicate={noop}
      selectedRun={result}
      comparisonRun={comparison}
      startsEditing={false}
    />
  );
}
