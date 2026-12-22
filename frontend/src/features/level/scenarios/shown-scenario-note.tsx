// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { useProjectStore } from "../../project/store/project-store";
import { useShownDraft } from "../../project/lib/use-shown-draft";
import { draftNotAppliedWords, refusedChangesWords } from "./change-wording";
import { isRunResult } from "../../project/lib/record-scenarios";
import type { RecordInfo, Revision } from "../../project/lib/record-server/types";
import { useResultName } from "../../analyse/lib/use-runs";

/** A name in the note, given in full on hover because the note is cut off where the panel is narrow. */
function Name({ name }: { name: string }) {
  return (
    <span className="text-surface-300" title={name}>
      {name}
    </span>
  );
}

/** A run result by its run's name, as Analyse names it; it reads the project's runs to do so. */
function ResultName({ info, result }: { info: RecordInfo; result: Revision }) {
  const resultName = useResultName();
  const scenarioLabel = info.revisions.find((item) => item.name === result.parent)?.label ?? "";
  return <Name name={resultName({ id: result.name, label: result.label, scenarioLabel })} />;
}

/** A revision's name: a scenario's label, or a run result's name by its run. */
function RevisionName({ info, revision }: { info: RecordInfo; revision: Revision }) {
  if (isRunResult(revision)) return <ResultName info={info} result={revision} />;
  return <Name name={revision.label} />;
}

// Which scenario the map, tree and drawers currently show; sits under the
// Record header since it describes the tree below it.
export function ShownScenarioNote() {
  const record = useProjectStore((s) => s.record);
  const switchingScenario = useProjectStore((s) => s.switchingScenario);
  const shownDraft = useShownDraft();
  if (!record) return null;
  const shown = record.info.revisions.find((revision) => revision.name === record.scenario);
  const switching = record.info.revisions.find((revision) => revision.name === switchingScenario);
  if (!shown) return null;
  const refusal = record.refusedScenarios.get(shown.name);
  return (
    <div
      className="border-surface-700 text-surface-500 shrink-0 border-b px-3 py-1 text-[11px] break-words"
      title="What the map, tree and drawers show"
    >
      {switching ? (
        <>
          Loading <RevisionName info={record.info} revision={switching} />…
        </>
      ) : shownDraft ? (
        <>
          Showing: <RevisionName info={record.info} revision={shown} /> ·{" "}
          <span className="text-warn-500" title={draftNotAppliedWords(shownDraft).title}>
            {draftNotAppliedWords(shownDraft).text}
          </span>
        </>
      ) : (
        <>
          Showing: <RevisionName info={record.info} revision={shown} />
          {refusal && (
            <>
              {" · "}
              <span className="text-warn-500" title={refusedChangesWords(refusal).title}>
                {refusedChangesWords(refusal).text}
              </span>
            </>
          )}
        </>
      )}
    </div>
  );
}
