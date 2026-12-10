// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { useParams } from "wouter";
import { isObject } from "../../../utils/jsonObject";
import { humanize } from "../../../utils/jsonSchema";
import { exactlyOneOf } from "../../playbook-config/exclusiveSettings";
import { describeOverride, formatValue, withoutFixed } from "../../playbook-config/overrides";
import { getPlaybookSteps, type PlaybookStep } from "../../playbook-config/steps";
import { useProjectStore } from "../../project/store/project-store";
import { getStepErrors } from "../run-draft";
import { useRunsStore } from "../store/runs-store";
import { useSelectedRun } from "../use-selected-run";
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
    <div className="grid gap-3">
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

export function RunNodeConfigForm() {
  const { detailId } = useParams<{ detailId?: string }>();
  const stepName = useProjectStore((s) => s.configuringRunNodeId);
  const selected = useSelectedRun(detailId);
  const setDraftStepSettings = useRunsStore((s) => s.setDraftStepSettings);
  const startIssues = useRunsStore((s) => s.startIssues);
  const skippedStepIds = useRunsStore((s) =>
    detailId === undefined ? undefined : s.draftSkippedSteps[detailId],
  );
  const resolvedSettings = useRunsStore((s) =>
    detailId === undefined ? undefined : s.draftResolvedSettings[detailId],
  );

  const playbookName =
    selected?.kind === "draft"
      ? selected.draft.playbook
      : selected?.kind === "run"
        ? (selected.detail?.playbook ?? selected.run.playbook)
        : null;
  const playbook = useRunsStore((s) =>
    playbookName === null ? undefined : s.playbookDetails[playbookName],
  );
  const playbookError = useRunsStore((s) =>
    playbookName === null ? undefined : s.playbookDetailErrors[playbookName],
  );
  const step =
    playbook === undefined
      ? undefined
      : getPlaybookSteps(playbook).find((item) => item.id === stepName);

  if (selected === null || (selected.kind !== "draft" && selected.kind !== "run")) {
    return (
      <div className="text-surface-400 flex flex-1 items-center justify-center p-4 text-center text-[12px]">
        Select a block in the flow to see its settings.
      </div>
    );
  }

  if (playbookError !== undefined) {
    return (
      <div className="p-3 text-[12px] text-red-300" role="alert">
        {playbookError}
      </div>
    );
  }

  if (playbook === undefined) {
    return <div className={`${noteClassName} p-3`}>Loading playbook...</div>;
  }

  if (step === undefined) {
    return (
      <div className="text-surface-400 flex flex-1 items-center justify-center p-4 text-center text-[12px]">
        Select a block in the flow to see its settings.
      </div>
    );
  }

  const draft = selected.kind === "draft" ? selected.draft : null;
  // A run's own record, as it was sent; null until it has loaded.
  const runSettings = selected.kind === "run" ? (selected.detail?.settings ?? null) : null;
  const settings = draft?.settings ?? runSettings;
  const stepValue = settings?.[step.id];
  const errors =
    draft === null
      ? undefined
      : [
          ...(getStepErrors(playbook, draft.settings, skippedStepIds ?? [], resolvedSettings).get(
            step.id,
          ) ?? []),
          ...startIssues.flatMap((issue) =>
            issue.step_path.length === 1 &&
            issue.step_path[0] === step.id &&
            issue.setting_path?.length
              ? [{ path: issue.setting_path.join("/"), message: issue.message }]
              : [],
          ),
        ];
  // The backend lets a run replace a value that `with` writes out. A started run that did so
  // shows that value as its own, so `with` is passed on without it.
  const written =
    draft === null && isObject(stepValue) ? withoutFixed(stepValue, step.with) : step.with;

  return (
    <div className="text-surface-100 flex min-w-0 flex-1 flex-col overflow-x-hidden overflow-y-auto px-4 py-3">
      <div className="flex w-full max-w-3xl flex-1 flex-col gap-3">
        <div className="border-surface-600 bg-surface-900 rounded border p-2">
          <div className="text-surface-400 text-[11px] font-medium">
            {step.block ?? "Nested playbook"}
          </div>
          <div className="text-surface-100 mt-1 text-[13px] font-medium">{humanize(step.id)}</div>
          {step.summary ? (
            <div className="text-surface-500 mt-1 text-[11px]">{step.summary}</div>
          ) : null}
        </div>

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
              defaults={playbook.default_settings[step.id]}
              errors={errors}
              exclusive={step.block === null ? undefined : exactlyOneOf[step.block]}
              idPrefix={step.id}
              // A fresh form per step, so inputs with local state don't carry over.
              key={step.id}
              onChange={(next) => draft !== null && setDraftStepSettings(draft.id, step.id, next)}
              resolved={resolvedSettings?.[step.id]}
              schema={step.configSchema}
              value={isObject(stepValue) ? stepValue : {}}
              written={written}
            />
          </fieldset>
        )}

        {draft === null ? (
          <div className="border-surface-600/60 mt-auto flex flex-col gap-2 border-t pt-3">
            <p className="text-surface-400 text-[11px]">
              This run has already started, so its parameters are read-only.
            </p>
          </div>
        ) : null}
      </div>
    </div>
  );
}
