// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { useEffect, useState, type ReactNode } from "react";
import { FiRefreshCw } from "react-icons/fi";
import { LuArrowLeft, LuChevronDown, LuChevronUp, LuCirclePlay, LuX } from "react-icons/lu";
import { Link, useLocation } from "wouter";
import { loadPeriods } from "../../level/periods";
import { splitDraftIssues } from "../../playbook-config/issues";
import { RaiMascot } from "../../project/components/rai-mascot";
import { projectRunHref } from "../../project/lib/project-route";
import { useRecordData } from "../../project/lib/record-data";
import { useProjectStore } from "../../project/store/project-store";
import {
  describeDraftIssues,
  getActiveSteps,
  getSkippedRunStepIds,
  toSkippedStepIds,
} from "../run-draft";
import { useRunScenarioText } from "../run-scenario";
import { getRunStatusHint, isRunFailed, isStepSkipped, normalizeRunStatus } from "../status";
import { draftIdPrefix, getDraftStartError, useRunsStore } from "../store/runs-store";
import type { RunDraft, RunStep } from "../types";
import { useSelectedRun } from "../use-selected-run";
import { formatRunStartedAt } from "../utils";
import { DraftCheckNotice } from "./draft-check-notice";
import { IssueList } from "./issue-list";
import { PlaybookInputsForm } from "./playbook-inputs-form";
import { RecordHandle } from "../../project/lib/record-server/handle";
import { RunFlowSnapshot } from "./run-flow-snapshot";
import { InspectRunButton, RunId } from "./run-id";
import type { RunFlowNodeStatus } from "./run-flow-node";
import { RunLogsSection, runDetailsRefreshMs } from "./run-logs";
import { RunNodeConfigForm } from "./run-node-config-form";
import { RunStatusBadge } from "./run-status-badge";
import { StopRunButton, StopRunError } from "./stop-run-button";

// What "Why did this fail?" puts in the chat, ready to send.
const whyFailedQuestion = "Why did this run fail?";

const cardLabelClassName = "text-surface-400 text-[11px] font-semibold tracking-wide uppercase";

function InputRow({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  return (
    <div className="flex justify-between gap-3">
      <dt className="text-surface-400 shrink-0">{label}</dt>
      <dd
        className={`text-surface-100 truncate text-right ${mono ? "font-mono" : ""}`}
        title={value}
      >
        {value}
      </dd>
    </div>
  );
}

/**
 * One named text of a started run's top bar, cut to its column with the whole text on hover,
 * and `note`, when given, under it to explain it.
 */
function TopBarText({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div className="min-w-0">
      <dt className={cardLabelClassName}>{label}</dt>
      <dd className="text-surface-50 mt-1 truncate text-[13px] font-semibold" title={value}>
        {value}
      </dd>
      {note === undefined ? null : (
        <p className="text-surface-400 mt-1.5 text-[11px] leading-4">{note}</p>
      )}
    </div>
  );
}

/**
 * The scenario a started run came from. The backend names it only while the run's data record
 * has a scenario it can match to the run, so null means the data record no longer has it.
 */
export function ScenarioRow({ scenario }: { scenario: string | null }) {
  return scenario === null ? (
    <TopBarText
      label="Scenario"
      note="Its data record no longer has the scenario this run started from."
      value="Not found"
    />
  ) : (
    <TopBarText label="Scenario" value={scenario} />
  );
}

function DraftPeriodWarning({ draft, periods }: { draft: RunDraft; periods: string[] }) {
  const record = useProjectStore((s) => s.record);
  const handle =
    record?.handle.project === draft.projectId && record.handle.store === draft.dataRecord.name
      ? record.handle.withRevision(draft.dataRecord.revision_uuid)
      : null;
  const { data, error } = useRecordData("draft-periods", handle, [], (model) =>
    loadPeriods(model, "build"),
  );
  const missing = data && periods.some((period) => !data.some((item) => item.period === period));
  if (!error && !missing) return null;

  return (
    <p role="status" className="mt-2 text-xs text-red-300">
      {error
        ? "Could not load the model’s investment periods"
        : "Selected period is not in this model"}
    </p>
  );
}

/** The revision of the data record a draft runs on. */
function draftRecord(draft: RunDraft): RecordHandle {
  return new RecordHandle(
    draft.projectId,
    draft.dataRecord.name,
    draft.dataRecord.revision_uuid,
    new Map(),
  );
}

// The state a block shows for the status of its step, or for that of the run until the
// steps are loaded.
function toNodeStatus(status: string): RunFlowNodeStatus {
  if (isRunFailed(status)) {
    return "failed";
  }

  if (isStepSkipped(status)) {
    return "skipped";
  }

  switch (normalizeRunStatus(status)) {
    case "COMPLETED":
      return "done";
    case "RUNNING":
      return "running";
    default:
      return "idle";
  }
}

function toStepStatuses(steps: RunStep[]): Record<string, RunFlowNodeStatus> {
  return Object.fromEntries(steps.map((step) => [step.name, toNodeStatus(step.status)]));
}

function Notice({ children }: { children: ReactNode }) {
  return (
    <div className="text-surface-400 flex h-full items-center justify-center gap-2 p-6 text-center text-[12px]">
      {children}
    </div>
  );
}

function BackLink({ projectId }: { projectId: string }) {
  return (
    <Link
      className="text-surface-300 hover:text-surface-50 focus-visible:outline-accent-400 inline-flex items-center gap-1.5 text-[12px] focus-visible:outline-2"
      href={projectRunHref(projectId)}
    >
      <LuArrowLeft size={13} aria-hidden="true" />
      Run Workspace
    </Link>
  );
}

// A run opened from the sidebar or the table: a draft to review and start, or a run of the
// backend with its flow and logs.
export function RunDetailView({ runId, projectId }: { runId: string; projectId: string }) {
  const [, navigate] = useLocation();
  const selected = useSelectedRun(runId);
  const scenarioText = useRunScenarioText();
  const lookUpRun = useRunsStore((s) => s.lookUpRun);
  const projectReady = useRunsStore((s) => s.projectId === projectId);
  const refreshRunDetails = useRunsStore((s) => s.refreshRunDetails);
  const loadPlaybookDetail = useRunsStore((s) => s.loadPlaybookDetail);
  const checkDraft = useRunsStore((s) => s.checkDraft);
  const resolveRunSettings = useRunsStore((s) => s.resolveRunSettings);
  const setDraftInputs = useRunsStore((s) => s.setDraftInputs);
  const check = useRunsStore((s) => s.draftChecks[runId]);
  const resolvedRunSettings = useRunsStore((s) => s.resolvedSettings[runId]);
  const startDraft = useRunsStore((s) => s.startDraft);
  const startingDraftId = useRunsStore((s) => s.startingDraftId);
  const startPhase = useRunsStore((s) => (s.startingDraftId === runId ? s.startPhase : null));
  const startError = useRunsStore((s) => getDraftStartError(s, runId));
  const [detailsOpen, setDetailsOpen] = useState(true);
  const [drawerPercent, setDrawerPercent] = useState(40);
  const expanded = useRunsStore((s) => s.expandedRuns[runId]);
  const closeRunNodeConfigDrawer = useProjectStore((s) => s.closeRunNodeConfigDrawer);
  const configuringRunNodeId = useProjectStore((s) => s.configuringRunNodeId);
  const openRunNodeConfigDrawer = useProjectStore((s) => s.openRunNodeConfigDrawer);
  const openAiChat = useProjectStore((s) => s.openAiChat);

  const kind = selected?.kind;
  const playbookId =
    selected?.kind === "draft"
      ? selected.draft.playbook
      : selected?.kind === "run"
        ? (selected.detail?.playbook ?? selected.run.playbook)
        : null;
  const playbook = useRunsStore((s) =>
    playbookId === null ? undefined : s.playbookDetails[playbookId],
  );
  const playbookError = useRunsStore((s) =>
    playbookId === null ? undefined : s.playbookDetailErrors[playbookId],
  );
  const isPlaybookMissing = useRunsStore((s) =>
    playbookId === null ? false : s.missingPlaybooks[playbookId] === true,
  );
  const shownPlaybook = playbook?.name ?? playbookId ?? "";
  const isStartingThisDraft = startingDraftId === runId;

  // Another run's block settings do not belong next to this one.
  useEffect(() => {
    closeRunNodeConfigDrawer();
  }, [runId, closeRunNodeConfigDrawer]);

  // Not on the loaded page: the backend is asked once.
  useEffect(() => {
    if (projectReady && kind === "loading") {
      void lookUpRun(runId);
    }
  }, [projectReady, kind, runId, lookUpRun]);

  useEffect(() => {
    if (kind === "missing" && runId.startsWith(draftIdPrefix) && !isStartingThisDraft) {
      navigate(projectRunHref(projectId), { replace: true });
    }
  }, [kind, isStartingThisDraft, navigate, projectId, runId]);

  useEffect(() => {
    if (playbookId !== null) {
      void loadPlaybookDetail(playbookId);
    }
  }, [playbookId, loadPlaybookDetail]);

  const draftId = selected?.kind === "draft" ? selected.draft.id : null;
  const hasPlaybook = playbook !== undefined;

  // A draft that opens is checked at once; the store checks it again after each edit.
  useEffect(() => {
    if (draftId !== null && hasPlaybook) {
      void checkDraft(draftId);
    }
  }, [draftId, hasPlaybook, checkDraft]);

  const hasRunDetail = selected?.kind === "run" && selected.detail !== null;

  useEffect(() => {
    if (hasRunDetail) {
      void resolveRunSettings(runId);
    }
  }, [hasRunDetail, runId, resolveRunSettings]);

  const hasExpanded = expanded !== undefined;

  useEffect(() => {
    if (kind === "run" && !hasExpanded) {
      void refreshRunDetails(runId);
    }
  }, [kind, hasExpanded, runId, refreshRunDetails]);

  if (selected?.kind === "missing" && !runId.startsWith(draftIdPrefix)) {
    return (
      <div className="text-surface-100 flex h-full flex-col items-center justify-center gap-3 p-6 text-center text-sm">
        <h1 className="text-lg font-semibold" role="alert">
          Run not found
        </h1>
        <p>Check the link or choose another run in this project.</p>
        <BackLink projectId={projectId} />
      </div>
    );
  }

  if (selected === null || selected.kind === "loading" || selected.kind === "missing") {
    return (
      <Notice>
        <FiRefreshCw className="size-4 animate-spin" aria-hidden="true" />
        {isStartingThisDraft ? "Starting the run..." : "Loading run..."}
      </Notice>
    );
  }

  if (selected.kind === "error") {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center">
        <p className="text-[12px] text-red-300" role="alert">
          {selected.message}
        </p>
        <BackLink projectId={projectId} />
      </div>
    );
  }

  const draft: RunDraft | null = selected.kind === "draft" ? selected.draft : null;
  const answer = check?.answer ?? null;
  const plan = check?.plan ?? null;
  const selections = plan?.resolved_select;
  const resolvedSettings = draft === null ? resolvedRunSettings : plan?.resolved_settings;
  const selectedPeriods = selections
    ? Object.values(selections).flatMap((step) =>
        step.period === undefined ? [] : [String(step.period)],
      )
    : [];
  const runSteps = expanded?.steps ?? null;
  const skippedStepIds =
    draft !== null ? toSkippedStepIds(plan?.skipped_steps ?? []) : getSkippedRunStepIds(runSteps);
  const steps = playbook === undefined ? [] : getActiveSteps(playbook, skippedStepIds);
  // The flow waits for the steps of a started run, or for the first check of a draft, so the
  // skipped ones never show first.
  const isLoadingSteps =
    draft === null
      ? runSteps === null && expanded?.error == null && expanded?.stepsError == null
      : answer === null && check?.state !== "failed";
  const runStatus =
    selected.kind === "run"
      ? normalizeRunStatus(
          expanded?.logs?.run_status || selected.detail?.status || selected.run.status,
        )
      : null;
  const statusHint = runStatus === null ? null : getRunStatusHint(runStatus);
  const nodeStatus: RunFlowNodeStatus = runStatus === null ? "planned" : toNodeStatus(runStatus);

  const skippedInputs = answer?.skipped_inputs ?? [];
  const issues =
    draft !== null && playbook !== undefined
      ? splitDraftIssues(
          answer?.issues ?? [],
          Object.keys(playbook.inputs).filter((name) => !skippedInputs.includes(name)),
          steps.map((step) => step.id),
        )
      : null;
  const issueCounts = new Map([...(issues?.byStep ?? [])].map(([id, found]) => [id, found.length]));
  const blockedReason = issues === null ? null : describeDraftIssues(issues, "starting");
  const selectedStep = steps.find((step) => step.id === configuringRunNodeId);
  const settingsOpen = selectedStep !== undefined && playbook !== undefined;
  const isReady = check?.state === "checked" && answer?.valid === true && playbook !== undefined;
  const isStartDisabled = startingDraftId !== null || !isReady;

  function resizeDrawer(percent: number) {
    setDrawerPercent(Math.max(25, Math.min(50, Math.round(percent))));
  }

  async function handleStart() {
    if (draft === null) {
      return;
    }

    const uuid = await startDraft(draft.id);

    if (uuid !== null) {
      navigate(projectRunHref(projectId, uuid));
    }
  }

  const startTitle =
    startPhase === "submitting"
      ? "Starting the run..."
      : playbook === undefined
        ? "The playbook is still loading."
        : check?.state === "failed"
          ? "The inputs and settings could not be checked."
          : check?.state !== "checked"
            ? "Checking the inputs and settings..."
            : (blockedReason ?? "Start run");
  const startMessage = draft === null ? null : (startError?.message ?? blockedReason);

  return (
    <div className="bg-surface-900 relative flex h-full w-full flex-col overflow-clip">
      <div className="border-surface-600 flex h-10 shrink-0 items-center gap-3 border-b px-3">
        <BackLink projectId={projectId} />
        <span className="text-surface-600" aria-hidden="true">
          /
        </span>
        <h1 className="text-surface-50 mr-auto min-w-0 truncate text-[13px] font-semibold">
          {shownPlaybook}
        </h1>
        {selected.kind === "run" && (
          <InspectRunButton key={runId} projectId={projectId} run={selected.run} />
        )}
        {selected.kind === "run" && (runStatus === "FAILED" || runStatus === "CRASHED") ? (
          <button
            className="border-surface-600 text-surface-200 hover:bg-surface-700 focus-visible:outline-accent-400 ml-auto inline-flex h-7 shrink-0 items-center gap-1.5 rounded border px-2 text-[12px] font-medium focus-visible:outline-2 focus-visible:outline-offset-2"
            onClick={() =>
              openAiChat({
                run: { id: selected.run.id, name: shownPlaybook },
                question: whyFailedQuestion,
              })
            }
            type="button"
          >
            <RaiMascot className="text-accent-500" size={18} />
            Why did this fail?
          </button>
        ) : null}
        {selected.kind === "run" && runStatus !== null ? (
          <StopRunButton
            className="ml-auto"
            runId={selected.run.id}
            runName={shownPlaybook}
            status={runStatus}
          />
        ) : null}
        {draft !== null ? (
          <button
            className="bg-accent-600 hover:bg-accent-500 focus-visible:outline-accent-400 ml-auto inline-flex h-7 shrink-0 items-center gap-1.5 rounded px-2.5 text-[12px] font-semibold text-white focus-visible:outline-2 focus-visible:outline-offset-2 disabled:pointer-events-none disabled:opacity-50"
            disabled={isStartDisabled}
            onClick={() => void handleStart()}
            title={startTitle}
            type="button"
          >
            {startPhase === null ? (
              <LuCirclePlay size={15} aria-hidden="true" />
            ) : (
              <FiRefreshCw className="size-3.5 animate-spin" aria-hidden="true" />
            )}
            Start run
          </button>
        ) : null}
        <button
          type="button"
          aria-expanded={detailsOpen}
          aria-controls="run-details"
          aria-label={detailsOpen ? "Collapse run details" : "Expand run details"}
          title={detailsOpen ? "Collapse run details" : "Expand run details"}
          onClick={() => setDetailsOpen(!detailsOpen)}
          className="text-surface-300 hover:text-surface-50 hover:bg-surface-700 focus-visible:outline-accent-400 shrink-0 rounded p-1 focus-visible:outline-2"
        >
          {detailsOpen ? <LuChevronUp size={16} /> : <LuChevronDown size={16} />}
        </button>
      </div>

      <div
        className={
          draft === null && !settingsOpen
            ? "flex max-h-[calc(100%-9rem)] shrink-0 flex-col overflow-y-auto"
            : "flex min-h-0 flex-1 flex-col"
        }
      >
        <StopRunError className="border-surface-600 shrink-0 border-b px-3 py-2" runId={runId} />

        <div
          id="run-details"
          hidden={!detailsOpen}
          className="max-h-[max(0px,calc(100%-11rem))] shrink-0 overflow-y-auto"
        >
          <div className="border-surface-600 shrink-0 border-b p-3">
            {draft !== null ? (
              <DraftCheckNotice check={check} onRetry={() => void checkDraft(draft.id)} />
            ) : selected.kind === "run" ? (
              <div
                data-tour="run-input"
                className="border-surface-700 bg-surface-800 rounded-lg border p-3"
              >
                <dl className="grid grid-cols-2 gap-3 lg:grid-cols-5">
                  <div>
                    <dt className={cardLabelClassName}>Status</dt>
                    <dd className="mt-1">
                      {runStatus === null ? null : <RunStatusBadge status={runStatus} />}
                      {statusHint === null ? null : (
                        <p className="text-surface-400 mt-1.5 text-[11px] leading-4">
                          {statusHint}
                        </p>
                      )}
                    </dd>
                  </div>
                  <div>
                    <dt className={cardLabelClassName}>Started</dt>
                    <dd className="text-surface-50 mt-1 text-[13px] font-semibold">
                      {formatRunStartedAt(selected.detail?.created_at ?? selected.run.startedAt)}
                    </dd>
                  </div>
                  <ScenarioRow scenario={scenarioText(selected.detail ?? selected.run)} />
                  <TopBarText label="Playbook" value={shownPlaybook} />
                  <div className="min-w-0">
                    <dt className={cardLabelClassName}>Run ID</dt>
                    <dd className="text-surface-300 mt-1 text-[12px]">
                      <RunId uuid={selected.run.id} />
                    </dd>
                  </div>
                </dl>
                {playbook === undefined || playbook.description === "" ? null : (
                  <p className="border-surface-700 text-surface-400 mt-3 border-t pt-2 text-[11px] leading-4">
                    {playbook.description}
                  </p>
                )}
              </div>
            ) : null}
          </div>

          {draft === null ? null : (
            <div className="border-surface-600 shrink-0 border-b p-3">
              <div className="border-surface-700 bg-surface-800 rounded-lg border p-3">
                <h2 className={`${cardLabelClassName} mb-2`}>Input</h2>
                <dl className="flex flex-col gap-1 text-[12px]">
                  <InputRow label="Scenario" value={draft.scenarioLabel ?? "None (base model)"} />
                  <InputRow label="Playbook" value={shownPlaybook} />
                  <InputRow label="Data record" value={draft.dataRecord.name} />
                </dl>
                {playbook === undefined || playbook.description === "" ? null : (
                  <p className="text-surface-400 mt-1 text-[11px]">{playbook.description}</p>
                )}
                {playbook !== undefined && issues !== null ? (
                  <>
                    {Object.keys(playbook.inputs).length === 0 ? null : (
                      <div className="border-surface-700 mt-3 border-t pt-3">
                        <PlaybookInputsForm
                          className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4"
                          idPrefix="draft-input"
                          issues={issues.byInput}
                          onChange={(next) => setDraftInputs(draft.id, next)}
                          record={draftRecord(draft)}
                          skipped={skippedInputs}
                          specs={playbook.inputs}
                          value={draft.inputs}
                        />
                      </div>
                    )}
                    {selectedPeriods.length > 0 ? (
                      <DraftPeriodWarning draft={draft} periods={selectedPeriods} />
                    ) : null}
                    {issues.other.length === 0 ? null : (
                      <div className="mt-3 grid gap-1 text-[12px] text-red-300" role="alert">
                        <IssueList issues={issues.other} />
                      </div>
                    )}
                  </>
                ) : null}
              </div>
            </div>
          )}
        </div>

        {selected.kind === "run" && isPlaybookMissing ? (
          <div className="border-surface-600 text-surface-400 flex max-h-64 shrink-0 flex-col gap-2 overflow-y-auto border-b p-3 text-[12px]">
            <p>
              The library no longer has the playbook {playbookId}, so the flow of this run cannot be
              drawn.
              {selected.detail === null ? null : " It was started with these inputs and settings:"}
            </p>
            {selected.detail === null ? null : (
              <pre className="text-surface-200 font-mono text-[11px] whitespace-pre-wrap">
                {JSON.stringify(
                  { inputs: selected.detail.inputs, settings: selected.detail.settings },
                  null,
                  2,
                )}
              </pre>
            )}
          </div>
        ) : playbookError !== undefined ? (
          <div
            className="shrink-0 border-b border-red-500/40 bg-red-500/10 p-3 text-[12px] text-red-300"
            role="alert"
          >
            {playbookError}
          </div>
        ) : playbook === undefined || isLoadingSteps ? (
          <div className="text-surface-400 border-surface-600 flex h-64 shrink-0 items-center justify-center gap-2 border-b text-[12px]">
            <FiRefreshCw className="size-4 animate-spin" aria-hidden="true" />
            {playbook === undefined ? "Loading playbook..." : "Loading steps..."}
          </div>
        ) : (
          <div
            data-tour="run-flow"
            className={draft !== null || settingsOpen ? "min-h-0 flex-1" : "h-64 shrink-0"}
          >
            <RunFlowSnapshot
              issueCounts={issueCounts}
              onSelectStep={openRunNodeConfigDrawer}
              selections={selections}
              selectedStepName={settingsOpen ? configuringRunNodeId : null}
              status={nodeStatus}
              stepStatuses={runSteps === null ? undefined : toStepStatuses(runSteps)}
              steps={steps}
            />
          </div>
        )}
      </div>

      {settingsOpen ? (
        <section
          aria-labelledby="run-block-settings"
          style={{ height: drawerPercent + "%" }}
          className="border-surface-600 bg-surface-800 flex shrink-0 flex-col border-t shadow-2xl shadow-black/50"
        >
          <div
            role="separator"
            aria-label="Resize block settings"
            aria-orientation="horizontal"
            aria-valuemin={25}
            aria-valuemax={50}
            aria-valuenow={drawerPercent}
            tabIndex={0}
            onKeyDown={(event) => {
              if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
              event.preventDefault();
              resizeDrawer(drawerPercent + (event.key === "ArrowUp" ? 5 : -5));
            }}
            onPointerDown={(event) => event.currentTarget.setPointerCapture(event.pointerId)}
            onPointerMove={(event) => {
              if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
              const bounds =
                event.currentTarget.parentElement?.parentElement?.getBoundingClientRect();
              if (bounds) resizeDrawer(((bounds.bottom - event.clientY) / bounds.height) * 100);
            }}
            className="group focus-visible:outline-accent-400 flex h-3 shrink-0 cursor-row-resize touch-none items-center justify-center focus-visible:outline-2"
          >
            <div className="bg-surface-600 group-hover:bg-accent-500 h-1 w-10 rounded-full" />
          </div>
          <header className="border-surface-600 flex h-9 shrink-0 items-center justify-between gap-3 border-b px-3">
            <h2 id="run-block-settings" className={cardLabelClassName}>
              Block settings
            </h2>
            <button
              type="button"
              aria-label="Close block settings"
              onClick={closeRunNodeConfigDrawer}
              className="text-surface-300 hover:text-surface-50 hover:bg-surface-700 focus-visible:outline-accent-400 rounded p-1 focus-visible:outline-2"
            >
              <LuX size={16} />
            </button>
          </header>
          <RunNodeConfigForm
            key={selectedStep.id}
            step={selectedStep}
            draft={draft}
            runSettings={selected.kind === "run" ? (selected.detail?.settings ?? null) : null}
            resolved={resolvedSettings?.[selectedStep.id]}
            issues={issues?.byStep.get(selectedStep.id)}
          />
        </section>
      ) : null}
      {startMessage === null ? null : (
        <div className="border-surface-600 bg-surface-900 max-h-[15%] shrink-0 overflow-y-auto border-t px-4 py-2">
          <p className="text-[12px] text-red-300" role="alert">
            {startMessage}
          </p>
        </div>
      )}
      {draft === null ? (
        <div
          className="bg-surface-950 min-h-0 flex-1 overflow-y-auto p-3 text-[11px]"
          hidden={settingsOpen}
        >
          {expanded === undefined || (expanded.isLoading && expanded.logs === null) ? (
            <div className="text-surface-400 flex items-center gap-2">
              <FiRefreshCw className="size-3.5 animate-spin" aria-hidden="true" />
              Loading run details...
            </div>
          ) : expanded.error !== null && expanded.logs === null ? (
            <div className="flex items-center justify-between gap-3">
              <span className="text-[12px] text-red-300" role="alert">
                {expanded.error}
              </span>
              <button
                className="border-surface-600 text-surface-200 hover:bg-surface-700 rounded border px-2 py-1 text-[12px] font-medium outline-none"
                onClick={() => void refreshRunDetails(runId)}
                type="button"
              >
                Retry
              </button>
            </div>
          ) : (
            <RunLogsSection
              // Another run starts on the playbook's log again.
              key={runId}
              autoRefreshMs={runDetailsRefreshMs}
              layout="drawer"
              onRefresh={(step) => void refreshRunDetails(runId, step)}
              state={expanded}
              status={runStatus ?? undefined}
            />
          )}
        </div>
      ) : null}
    </div>
  );
}
