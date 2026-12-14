// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import type { PlaybookIssue, RunSettings, StepSettings } from "../../../utils/playbookTypes";
import { isObject } from "../../../utils/jsonObject";
import { humanize } from "../../../utils/jsonSchema";
import { exactlyOneOf } from "../../playbook-config/exclusiveSettings";
import { describeOverride, formatValue, withoutFixed } from "../../playbook-config/overrides";
import type { PlaybookStep } from "../../playbook-config/steps";
import type { FieldError } from "../../playbook-config/validation";
import type { RunDraft } from "../types";
import { useRunsStore } from "../store/runs-store";
import { PlaybookConfigForm, ReadOnlyField } from "./playbook-config-form";

const noteClassName = "text-surface-400 text-[12px]";

// The values the playbook passes to the inputs of a nested playbook, as written. A run sets
// none of them: one that follows an input of the run names that input.
function NestedPlaybookInputs({ step }: { step: PlaybookStep }) {
  const names = Object.keys(step.with);

  if (names.length === 0) {
    return null;
  }

  return (
    <div className="grid items-start gap-3 @2xl:grid-cols-2">
      {names.map((name) => (
        <ReadOnlyField
          id={`${step.id}.${name}`}
          key={name}
          label={humanize(name)}
          note={describeOverride(step.with[name])}
          value={formatValue(step.with[name])}
        />
      ))}
    </div>
  );
}

export function RunNodeConfigForm({
  step,
  draft,
  runSettings,
  defaults,
  resolved,
  errors,
  startIssues,
}: {
  step: PlaybookStep;
  draft: RunDraft | null;
  runSettings: RunSettings | null;
  defaults: StepSettings;
  resolved?: StepSettings;
  errors: FieldError[];
  startIssues: PlaybookIssue[];
}) {
  const setDraftStepSettings = useRunsStore((s) => s.setDraftStepSettings);
  const settings = draft?.settings ?? runSettings;
  const stepValue = settings?.[step.id];
  const fieldErrors = [
    ...errors,
    ...startIssues.flatMap((issue) =>
      issue.step_path.length === 1 && issue.step_path[0] === step.id && issue.setting_path?.length
        ? [{ path: issue.setting_path.join("/"), message: issue.message }]
        : [],
    ),
  ];
  // The backend lets a run replace a value that `with` writes out. A started run that did so
  // shows that value as its own, so `with` is passed on without it.
  const written =
    draft === null && isObject(stepValue) ? withoutFixed(stepValue, step.with) : step.with;

  return (
    <div className="text-surface-100 @container relative min-h-0 flex-1 overflow-auto px-4 py-3">
      <div className="flex w-full max-w-5xl flex-col gap-3">
        <div className="border-surface-600 bg-surface-900 rounded border p-2">
          <div className="flex flex-wrap items-center gap-x-2">
            <span className="text-surface-100 text-[13px] font-medium">{humanize(step.id)}</span>
            <span className="text-surface-400 text-[11px]">{step.block ?? "Nested playbook"}</span>
          </div>
          {step.summary ? (
            <div className="text-surface-500 mt-1 text-[11px]">{step.summary}</div>
          ) : null}
        </div>

        {draft === null ? (
          <p className={noteClassName}>
            This run has already started, so its parameters are read-only.
          </p>
        ) : null}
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
              defaults={defaults}
              errors={fieldErrors}
              exclusive={step.block === null ? undefined : exactlyOneOf[step.block]}
              idPrefix={step.id}
              // A fresh form per step, so inputs with local state don't carry over.
              key={step.id}
              onChange={(next) => draft !== null && setDraftStepSettings(draft.id, step.id, next)}
              resolved={resolved}
              schema={step.configSchema}
              value={isObject(stepValue) ? stepValue : {}}
              written={written}
            />
          </fieldset>
        )}
      </div>
    </div>
  );
}
