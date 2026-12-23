// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { LuLock, LuWorkflow } from "react-icons/lu";
import type {
  AvailableProperties,
  PlaybookIssue,
  RunSettings,
  StepSettings,
  StepSelection,
} from "../../../utils/playbookTypes";
import { isObject } from "../../../utils/jsonObject";
import { humanize } from "../../../utils/jsonSchema";
import { splitStepIssues } from "../../playbook-config/issues";
import { withoutFixed } from "../../playbook-config/overrides";
import type { PlaybookStep } from "../../playbook-config/steps";
import { draftRecord } from "../run-draft";
import type { RunDraft } from "../types";
import { useRunsStore } from "../store/runs-store";
import { IssueList } from "./issue-list";
import { fieldGridClassName, PlaybookConfigForm, ReadOnlyField } from "./playbook-config-form";

const noteClassName = "text-surface-400 text-[12px] leading-5";

// The values the playbook passes to the inputs of a nested playbook, as written. A run sets
// none of them.
function NestedPlaybookInputs({ step }: { step: PlaybookStep }) {
  const names = Object.keys(step.with);

  if (names.length === 0) {
    return null;
  }

  return (
    <div className={fieldGridClassName}>
      {names.map((name) => (
        <ReadOnlyField
          id={`${step.id}.${name}`}
          key={name}
          label={humanize(name)}
          list="pills"
          lockedBy="The playbook sets this value."
          value={step.with[name]}
        />
      ))}
    </div>
  );
}

export function RunNodeConfigForm({
  step,
  draft,
  runSettings,
  resolved,
  available,
  selection,
  issues = [],
}: {
  step: PlaybookStep;
  draft: RunDraft | null;
  runSettings: RunSettings | null;
  resolved?: StepSettings;
  /** The property names that the settings of this step can take. */
  available?: AvailableProperties;
  /** The labels that this step runs on alone. */
  selection?: StepSelection;
  /** The issues of this step in the last check of the draft. */
  issues?: PlaybookIssue[];
}) {
  const setDraftStepSettings = useRunsStore((s) => s.setDraftStepSettings);
  const settings = draft?.settings ?? runSettings;
  const stepValue = settings?.[step.id];
  const { fields, other } = splitStepIssues(issues, step.configSchema);
  // A run cannot replace a value that `with` writes out, but older runs could. Such a run shows
  // that value as its own, so `with` is passed on without it.
  const written =
    draft === null && isObject(stepValue) ? withoutFixed(stepValue, step.with) : step.with;

  return (
    <div className="text-surface-100 @container relative min-h-0 flex-1 overflow-auto">
      <div className="border-surface-700 flex flex-wrap items-start justify-between gap-x-4 gap-y-2 border-b px-4 py-3">
        <div className="min-w-0">
          <div className="text-accent-300 flex min-w-0 items-center gap-1.5">
            <LuWorkflow className="shrink-0" size={13} aria-hidden="true" />
            <span className="truncate text-[10px] font-semibold tracking-wide uppercase">
              {step.block ?? "Nested playbook"}
            </span>
          </div>
          <div className="text-surface-50 mt-1 text-[14px] font-semibold">{humanize(step.id)}</div>
          {step.summary ? (
            <p className="text-surface-400 mt-0.5 text-[12px] leading-5">{step.summary}</p>
          ) : null}
        </div>
        {draft === null ? (
          <p className="border-surface-600 bg-surface-900 text-surface-300 flex max-w-full items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px]">
            <LuLock className="shrink-0" size={12} aria-hidden="true" />
            This run has already started, so its parameters are read-only.
          </p>
        ) : null}
      </div>
      <div className="flex w-full flex-col gap-4 p-4">
        <IssueList isInStep issues={other} />
        {step.configSchema === null ? (
          <>
            <p className={noteClassName}>
              This step runs a nested playbook and has no settings of its own.
            </p>
            <NestedPlaybookInputs step={step} />
          </>
        ) : settings === null ? (
          <p className={noteClassName}>Loading the settings of this run...</p>
        ) : (
          // A fieldset disables every input in it: a started run's settings only show.
          <fieldset className="min-w-0 border-0 p-0" disabled={draft === null}>
            <PlaybookConfigForm
              available={available}
              errors={fields}
              expressions={step.expressionInputs}
              idPrefix={step.id}
              // A fresh form per step, so inputs with local state don't carry over.
              key={step.id}
              onChange={(next) => draft !== null && setDraftStepSettings(draft.id, step.id, next)}
              record={draft === null ? null : draftRecord(draft)}
              resolved={resolved}
              schema={step.configSchema}
              selection={selection}
              value={isObject(stepValue) ? stepValue : {}}
              written={written}
            />
          </fieldset>
        )}
      </div>
    </div>
  );
}
