// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { useEffect } from "react";
import { ConfirmDialog } from "../../../components/confirm-dialog";
import { useProjectStore } from "../../project/store/project-store";
import { listRecordScenarios } from "../list-record-scenarios";
import { useRunsStore } from "../store/runs-store";
import type { RunDraft } from "../types";
import { PlaybookSelect, ScenarioSelect } from "./run-selectors";

const noteClassName = "text-surface-400 text-[11px]";
const errorClassName = "text-danger-400 text-[12px]";

type DraftSelectProps = {
  draft: RunDraft;
  disabled: boolean;
};

/**
 * Changes the scenario of a draft to another one of the project's data record. A scenario that
 * is not in that record is named in the closed field, but is not one to pick.
 */
export function DraftScenarioSelect({ draft, disabled }: DraftSelectProps) {
  const loaded = useProjectStore((s) => s.record);
  const recordError = useProjectStore((s) => s.recordError);
  const setDraftScenario = useRunsStore((s) => s.setDraftScenario);
  const record = loaded?.handle.project === draft.projectId ? loaded : null;
  const scenarios = record === null ? [] : listRecordScenarios(record.info.revisions);
  const isOtherRecord = record !== null && record.info.id !== draft.dataRecord.name;
  const isListed =
    !isOtherRecord && scenarios.some((scenario) => scenario.name === draft.scenarioId);

  function handleChange(name: string) {
    const scenario = scenarios.find((item) => item.name === name);

    if (record !== null && scenario !== undefined) {
      setDraftScenario(draft.id, {
        scenarioId: scenario.name,
        scenarioLabel: scenario.label,
        dataRecord: { name: record.info.id, revision_uuid: scenario.id },
      });
    }
  }

  return (
    <ScenarioSelect
      disabled={disabled || scenarios.length === 0}
      onValueChange={handleChange}
      placeholder={draft.scenarioLabel ?? "None (base model)"}
      scenarios={scenarios}
      value={isListed ? draft.scenarioId : null}
    >
      {record === null ? (
        recordError === null ? (
          <p className={noteClassName}>Loading the project's data record...</p>
        ) : (
          <p className={errorClassName} role="alert">
            {recordError}
          </p>
        )
      ) : scenarios.length === 0 ? (
        <p className={noteClassName}>The data record has no scenarios to pick.</p>
      ) : isOtherRecord ? (
        <p className={noteClassName}>
          This draft uses the data record {draft.dataRecord.name}. Picking a scenario moves it to{" "}
          {record.info.id}.
        </p>
      ) : draft.scenarioId !== null && !isListed ? (
        <p className={errorClassName} role="alert">
          The data record no longer has this scenario. Pick another one.
        </p>
      ) : null}
    </ScenarioSelect>
  );
}

/**
 * Changes the playbook of a draft. The inputs and settings of a draft belong to its playbook, so
 * the new one starts from its defaults, after a question when that would replace any edits.
 */
export function DraftPlaybookSelect({ draft, disabled }: DraftSelectProps) {
  const playbooks = useRunsStore((s) => s.playbooks);
  const playbooksStatus = useRunsStore((s) => s.playbooksStatus);
  const pick = useRunsStore((s) =>
    s.draftPlaybookPick?.draftId === draft.id ? s.draftPlaybookPick : null,
  );
  const pickError = useRunsStore((s) =>
    pick?.status === "failed" ? s.playbookDetailErrors[pick.playbook] : undefined,
  );
  const pickDraftPlaybook = useRunsStore((s) => s.pickDraftPlaybook);
  const confirmDraftPlaybook = useRunsStore((s) => s.confirmDraftPlaybook);
  const cancelDraftPlaybook = useRunsStore((s) => s.cancelDraftPlaybook);
  const nameOf = (id: string) => playbooks.find((item) => item.id === id)?.name ?? id;
  const isListed = playbooks.some((item) => item.id === draft.playbook);

  useEffect(() => cancelDraftPlaybook, [draft.id, cancelDraftPlaybook]);

  return (
    <>
      <PlaybookSelect
        disabled={disabled || playbooks.length === 0 || pick?.status === "loading"}
        onValueChange={(playbook) => void pickDraftPlaybook(draft.id, playbook)}
        placeholder={draft.playbook}
        value={isListed ? draft.playbook : null}
      >
        {playbooksStatus !== "ready" ? null : playbooks.length === 0 ? (
          <p className={noteClassName}>The library has no playbooks to pick.</p>
        ) : isListed ? null : (
          <p className={errorClassName} role="alert">
            The library no longer has this playbook. Pick another one.
          </p>
        )}
        {pick?.status === "loading" ? (
          <p className={noteClassName} role="status">
            Loading {nameOf(pick.playbook)}...
          </p>
        ) : pick?.status === "failed" ? (
          <p className={errorClassName} role="alert">
            The playbook was not changed to {nameOf(pick.playbook)}.{" "}
            {pickError ?? "It could not be loaded."}
          </p>
        ) : null}
      </PlaybookSelect>
      <ConfirmDialog
        confirmLabel="Change playbook"
        description={
          pick === null
            ? ""
            : `The inputs and settings of this draft belong to ${nameOf(draft.playbook)}. They will be replaced by the defaults of ${nameOf(pick.playbook)}.`
        }
        onConfirm={confirmDraftPlaybook}
        onOpenChange={(open) => !open && cancelDraftPlaybook()}
        open={pick?.status === "confirming"}
        title="Change playbook"
      />
    </>
  );
}
