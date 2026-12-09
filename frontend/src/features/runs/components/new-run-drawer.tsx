// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { useEffect, useState, type FormEvent } from "react";
import { FiLoader } from "react-icons/fi";
import { LuHistory, LuPlus, LuX } from "react-icons/lu";
import { useLocation, useParams } from "wouter";
import type { NewRunDrawerProps, RunInputs } from "../../../utils/playbookTypes";
import { FormSelect } from "../../../components/form-select";
import { lineageOf, rootOf } from "../../project/lib/record-server/record-info";
import { listRevisions } from "../../project/lib/record-server/api";
import { getInitialInputs } from "../../playbook-config/inputs";
import { getInitialSettings } from "../../playbook-config/steps";
import { projectRunHref } from "../../project/lib/project-route";
import { useProjectStore } from "../../project/store/project-store";
import { listRecordScenarios } from "../list-record-scenarios";
import { useRunsStore } from "../store/runs-store";
import { PlaybookInputsForm } from "./playbook-inputs-form";

const noScenario = "__none__";
const labelClassName = "text-surface-400 text-[11px] font-medium";

// The short form of a new run: what to run, on which data. The blocks and their settings are
// reviewed in the run workspace after "Create Run", which makes a draft there.
export function NewRunDrawer({ open, onOpenChange }: NewRunDrawerProps) {
  // Moves each time the panel is opened, so its form starts again.
  const session = useRunsStore((s) => s.newRunSession);

  return (
    <aside
      aria-hidden={!open}
      aria-label="New run"
      className={`border-surface-600/60 bg-surface-800/70 absolute top-0 left-0 z-20 flex h-full w-72 flex-col border-r backdrop-blur-xl transition-transform duration-200 ease-out ${
        open ? "pointer-events-auto translate-x-0" : "pointer-events-none -translate-x-full"
      }`}
      inert={!open}
    >
      <div className="border-surface-600/60 flex h-8 shrink-0 items-center justify-between border-b px-3">
        <div className="text-surface-200 flex items-center gap-1.5 text-[11px] font-semibold tracking-wide uppercase">
          <LuHistory size={12} aria-hidden="true" />
          New Run
        </div>
        <button
          aria-label="Close new run drawer"
          className="text-surface-400 hover:text-surface-100 outline-none"
          onClick={() => onOpenChange(false)}
          type="button"
        >
          <LuX size={14} aria-hidden="true" />
        </button>
      </div>
      <NewRunForm key={session} onClose={() => onOpenChange(false)} />
    </aside>
  );
}

function NewRunForm({ onClose }: { onClose: () => void }) {
  const { projectId } = useParams<{ projectId: string }>();
  const [, navigate] = useLocation();
  const record = useProjectStore((s) => s.record);
  const recordError = useProjectStore((s) => s.recordError);
  const playbooks = useRunsStore((s) => s.playbooks);
  const playbooksStatus = useRunsStore((s) => s.playbooksStatus);
  const playbooksError = useRunsStore((s) => s.playbooksError);
  const playbookDetails = useRunsStore((s) => s.playbookDetails);
  const playbookDetailErrors = useRunsStore((s) => s.playbookDetailErrors);
  const loadPlaybooks = useRunsStore((s) => s.loadPlaybooks);
  const loadPlaybookDetail = useRunsStore((s) => s.loadPlaybookDetail);
  const createDraft = useRunsStore((s) => s.createDraft);

  // The panel opens with what the Playbooks by Scenario panel picked, if anything.
  const [scenarioName, setScenarioName] = useState(
    () => useRunsStore.getState().selectedScenario ?? noScenario,
  );
  const [playbook, setPlaybook] = useState<string | null>(
    () => useRunsStore.getState().selectedPlaybook,
  );
  const dataRecordName = record?.info.id ?? null;
  // null until the user edits an input: the playbook's defaults apply meanwhile. The edits are
  // of one playbook, so picking another starts from that one's defaults.
  const [editedInputs, setEditedInputs] = useState<{ playbook: string; inputs: RunInputs } | null>(
    null,
  );
  const [debug, setDebug] = useState(false);
  const [isResolvingRecord, setIsResolvingRecord] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  useEffect(() => {
    void loadPlaybooks();
  }, [loadPlaybooks]);

  useEffect(() => {
    if (playbook !== null) {
      void loadPlaybookDetail(playbook);
    }
  }, [playbook, loadPlaybookDetail]);

  const detail = playbook === null ? undefined : playbookDetails[playbook];
  const detailError = playbook === null ? undefined : playbookDetailErrors[playbook];
  const inputs =
    editedInputs !== null && editedInputs.playbook === playbook
      ? editedInputs.inputs
      : detail === undefined
        ? {}
        : getInitialInputs(detail);
  const scenarios = record === null ? [] : listRecordScenarios(record.info.revisions);
  const isLoadingDetail = playbook !== null && detail === undefined && detailError === undefined;
  const blockedReason =
    playbook === null
      ? "Select a playbook to create the run."
      : isLoadingDetail
        ? "Loading the playbook..."
        : detail === undefined
          ? "The playbook could not be loaded."
          : dataRecordName === null
            ? (recordError ?? "Loading the project's data record...")
            : null;

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (playbook === null || detail === undefined || dataRecordName === null) {
      return;
    }

    setSubmitError(null);
    setIsResolvingRecord(true);
    let revisionUuid: string;

    try {
      // The run starts from the store's root scenario: the one scenario without a base.
      const found = await listRevisions(projectId, dataRecordName);
      revisionUuid = rootOf(found.references, lineageOf(found)).revision;
    } catch (error) {
      setSubmitError(error instanceof Error ? error.message : "Failed to read the data record.");
      return;
    } finally {
      setIsResolvingRecord(false);
    }

    const dataRecord = { name: dataRecordName, revision_uuid: revisionUuid };

    const scenario = scenarios.find((item) => item.name === scenarioName);
    const draft = createDraft({
      projectId,
      playbook,
      dataRecord,
      scenarioId: scenario?.name ?? null,
      scenarioLabel: scenario?.label ?? null,
      inputs,
      settings: getInitialSettings(detail),
      debug,
    });

    onClose();
    navigate(projectRunHref(projectId, draft.id));
  }

  return (
    <form className="flex min-h-0 flex-1 flex-col" onSubmit={handleSubmit}>
      <div className="flex flex-1 flex-col gap-3 overflow-y-auto p-3">
        <div className="flex flex-col gap-1">
          <span className={labelClassName}>Scenario</span>
          <FormSelect
            ariaLabel="Scenario"
            onValueChange={setScenarioName}
            options={[
              { label: "None (base model)", value: noScenario },
              ...scenarios.map((scenario) => ({ label: scenario.label, value: scenario.name })),
            ]}
            value={scenarioName}
          />
        </div>

        <div className="flex flex-col gap-1">
          <span className={labelClassName}>Playbook</span>
          {playbooksStatus === "loading" || playbooksStatus === "idle" ? (
            <div className="border-surface-600 bg-surface-900 text-surface-400 flex h-8 items-center rounded border px-2 text-[13px]">
              Loading playbooks...
            </div>
          ) : playbooksStatus === "error" ? (
            <div
              className="rounded border border-red-500/40 bg-red-500/10 px-2 py-1.5 text-[12px] text-red-300"
              role="alert"
            >
              {playbooksError}{" "}
              <button
                className="underline outline-none"
                onClick={() => void loadPlaybooks()}
                type="button"
              >
                Retry
              </button>
            </div>
          ) : (
            <FormSelect
              ariaLabel="Playbook"
              onValueChange={setPlaybook}
              options={playbooks.map((item) => ({ label: item.name, value: item.name }))}
              placeholder="Select a playbook"
              value={playbook}
            />
          )}
          {detailError === undefined ? null : (
            <p className="text-[12px] text-red-300" role="alert">
              {detailError}
            </p>
          )}
        </div>

        {playbook === null || detail === undefined ? null : (
          <PlaybookInputsForm
            idPrefix="new-run-input"
            onChange={(next) => setEditedInputs({ playbook, inputs: next })}
            specs={detail.inputs}
            value={inputs}
          />
        )}

        <div className="border-surface-600 bg-surface-900 rounded border p-2">
          <div className={labelClassName}>Execution</div>
          <div className="text-surface-100 mt-1 text-[12px]">Queued on shared compute pool</div>
          <div className="text-surface-500 mt-1 text-[11px]">
            The run is created as a draft. Review its blocks, then Start it.
          </div>
        </div>

        <div className="flex flex-col gap-1">
          <div className="flex items-center gap-2">
            <input
              aria-describedby="new-run-debug-hint"
              checked={debug}
              className="accent-primary size-3.5 shrink-0 cursor-pointer"
              id="new-run-debug"
              onChange={(event) => setDebug(event.target.checked)}
              type="checkbox"
            />
            <label className={`${labelClassName} cursor-pointer`} htmlFor="new-run-debug">
              Debug
            </label>
          </div>
          <p className="text-surface-500 text-[11px]" id="new-run-debug-hint">
            Keeps the LP file and solver log of every optimisation step, gzip-compressed. The run
            takes longer and stores large files.
          </p>
        </div>
      </div>

      <div className="border-surface-600/60 flex shrink-0 flex-col gap-2 border-t p-3">
        {submitError === null ? null : (
          <p className="text-[12px] text-red-300" role="alert">
            {submitError}
          </p>
        )}
        {blockedReason === null ? null : (
          <p className="text-surface-400 text-[11px]" id="new-run-blocked">
            {blockedReason}
          </p>
        )}
        <div className="flex justify-end gap-2">
          <button
            className="border-surface-600 text-surface-300 hover:bg-surface-700 rounded border px-3 py-1.5 text-[12px] font-medium outline-none"
            onClick={onClose}
            type="button"
          >
            Cancel
          </button>
          <button
            aria-describedby={blockedReason === null ? undefined : "new-run-blocked"}
            className="bg-accent-600 hover:bg-accent-500 flex items-center gap-1.5 rounded px-3 py-1.5 text-[12px] font-medium text-white outline-none disabled:pointer-events-none disabled:opacity-50"
            disabled={blockedReason !== null || isResolvingRecord}
            type="submit"
          >
            {isLoadingDetail || isResolvingRecord ? (
              <FiLoader className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <LuPlus size={13} aria-hidden="true" />
            )}
            Create Run
          </button>
        </div>
      </div>
    </form>
  );
}
