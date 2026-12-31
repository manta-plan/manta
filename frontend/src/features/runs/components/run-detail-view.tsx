// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { FiRefreshCw } from "react-icons/fi";
import {
  LuArrowLeft,
  LuChevronDown,
  LuChevronUp,
  LuCircleDashed,
  LuCirclePlay,
  LuX,
} from "react-icons/lu";
import { Link, useLocation } from "wouter";
import type { PlaybookIssue } from "../../../utils/playbookTypes";
import { loadPeriods } from "../../level/periods";
import { splitInputIssues } from "../../playbook-config/inputs";
import { RaiMascot } from "../../project/components/rai-mascot";
import { projectRunHref } from "../../project/lib/project-route";
import { useRecordData } from "../../project/lib/record-data";
import { useProjectStore } from "../../project/store/project-store";
import {
  describeStepErrors,
  getActiveSteps,
  getSkippedRunStepIds,
  getStepErrors,
  getUnusedInputReasons,
  toSentence,
} from "../run-draft";
import { useRunScenarioText } from "../run-scenario";
import { getRunStatusHint, isRunFailed, isStepSkipped, normalizeRunStatus } from "../status";
import {
  draftIdPrefix,
  getDraftStartError,
  getRunStartingReason,
  useRunsStore,
} from "../store/runs-store";
import type { RunDraft, RunStep } from "../types";
import { useSelectedRun } from "../use-selected-run";
import { formatRunStartedAt, runDisplayName } from "../utils";
import { DraftPlaybookSelect, DraftScenarioSelect } from "./draft-selectors";
import { PlaybookInputsForm } from "./playbook-inputs-form";
import { CopyRunError, RerunButton } from "./rerun-button";
import { RecordHandle } from "../../project/lib/record-server/handle";
import { RunFlowSnapshot } from "./run-flow-snapshot";
import { InspectRunButton, RunId } from "./run-id";
import type { RunFlowNodeStatus } from "./run-flow-node";
import { RunLogsSection, runDetailsRefreshMs } from "./run-logs";
import { RunNameEditor } from "./run-name-editor";
import { RunNodeConfigForm } from "./run-node-config-form";
import { RunStatusBadge } from "./run-status-badge";
import { StopRunButton, StopRunError } from "./stop-run-button";

// How long an error message stays on screen.
const messageVisibilityMs = 10_000;
const whyFailedQuestion = "Why did this run fail?";
// A text field changes with every key: an edited draft is planned once the typing pauses.
const planDelayMs = 300;

const titleClassName = "text-surface-50 min-w-0 truncate text-[13px] font-semibold";
const cardLabelClassName = "text-surface-400 text-[11px] font-semibold tracking-wide uppercase";

function RunValues({ title, values }: { title: string; values: Record<string, unknown> }) {
  const entries = Object.entries(values);
  return (
    <section className="min-w-0">
      <h3 className={cardLabelClassName}>{title}</h3>
      {entries.length === 0 ? (
        <p className="text-surface-400 mt-1 text-[12px]">None supplied</p>
      ) : (
        <dl className="mt-1 grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)] gap-x-3 gap-y-1 text-[12px] [overflow-wrap:anywhere]">
          {entries.map(([key, value]) => (
            <div className="contents" key={key}>
              <dt className="text-surface-400">{key}</dt>
              <dd className="text-surface-100 font-mono whitespace-pre-wrap">
                {JSON.stringify(value, null, 2)}
              </dd>
            </div>
          ))}
        </dl>
      )}
    </section>
  );
}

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

function IssueList({ issues }: { issues: PlaybookIssue[] }) {
  return (
    <ul className="list-disc pl-5">
      {issues.map((issue, index) => (
        <li key={`${issue.kind}:${index}`}>
          <span className="font-semibold">
            {[...issue.step_path, ...(issue.input_path ?? issue.setting_path ?? [])].join(" › ") ||
              "playbook"}
          </span>
          : {toSentence(issue.message)}
        </li>
      ))}
    </ul>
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
  const planDraft = useRunsStore((s) => s.planDraft);
  const resolveRunSettings = useRunsStore((s) => s.resolveRunSettings);
  const setDraftInputs = useRunsStore((s) => s.setDraftInputs);
  const selections = useRunsStore((s) => s.draftSelections[runId]);
  const draftSkippedStepIds = useRunsStore((s) => s.draftSkippedSteps[runId]);
  const draftPlanIssues = useRunsStore((s) => s.draftPlanIssues[runId]);
  const resolvedSettings = useRunsStore((s) => s.resolvedSettings[runId]);
  const startDraft = useRunsStore((s) => s.startDraft);
  const clearStartError = useRunsStore((s) => s.clearStartError);
  const startingDraftId = useRunsStore((s) => s.startingDraftId);
  const startReasonId = useId();
  const isRerunOfThisDraft = useRunsStore((s) => s.rerun?.draftId === runId);
  const isChangingPlaybook = useRunsStore(
    (s) => s.draftPlaybookPick?.draftId === runId && s.draftPlaybookPick.status !== "failed",
  );
  const startingReason = useRunsStore(getRunStartingReason);
  const startOffReason = isChangingPlaybook
    ? "The playbook of this draft is being changed."
    : startingReason;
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
  const runName =
    selected?.kind === "run"
      ? runDisplayName(selected.detail ?? selected.run, shownPlaybook)
      : shownPlaybook;
  const isStartingThisDraft = startingDraftId === runId;

  const draftPlaybook = selected?.kind === "draft" ? selected.draft.playbook : null;

  // The block settings of another run, or of a draft's last playbook, do not belong here.
  useEffect(() => {
    closeRunNodeConfigDrawer();
  }, [runId, draftPlaybook, closeRunNodeConfigDrawer]);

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

  // Which steps a draft runs follows from its inputs, and only the backend works that out.
  const draftInputs = selected?.kind === "draft" ? selected.draft.inputs : null;

  const plannedRunId = useRef<string | null>(null);

  useEffect(() => {
    if (draftInputs === null) {
      return;
    }

    // A draft that opens is planned at once; only its edits wait.
    const delay = plannedRunId.current === runId ? planDelayMs : 0;
    plannedRunId.current = runId;
    const timer = setTimeout(() => void planDraft(runId), delay);

    return () => clearTimeout(timer);
  }, [draftInputs, runId, planDraft]);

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

  // Messages stay visible for a limited time, then hide.
  useEffect(() => {
    if (startError === null) {
      return;
    }

    const timer = setTimeout(clearStartError, messageVisibilityMs);

    return () => clearTimeout(timer);
  }, [startError, clearStartError]);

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
  const selectedPeriods = selections
    ? Object.values(selections).flatMap((step) =>
        step.period === undefined ? [] : [String(step.period)],
      )
    : [];
  const runSteps = expanded?.steps ?? null;
  const skippedStepIds =
    draft !== null ? (draftSkippedStepIds ?? []) : getSkippedRunStepIds(runSteps);
  const steps = playbook === undefined ? [] : getActiveSteps(playbook, skippedStepIds);
  // A started run's flow waits for its steps, so the skipped ones never show first.
  const isLoadingRunSteps =
    draft === null && runSteps === null && expanded?.error == null && expanded?.stepsError == null;
  const runStatus =
    selected.kind === "run"
      ? normalizeRunStatus(
          expanded?.logs?.run_status || selected.detail?.status || selected.run.status,
        )
      : null;
  const statusHint = runStatus === null ? null : getRunStatusHint(runStatus);
  const nodeStatus: RunFlowNodeStatus = runStatus === null ? "planned" : toNodeStatus(runStatus);

  const stepErrors =
    draft !== null && playbook !== undefined
      ? getStepErrors(playbook, draft.settings, skippedStepIds, resolvedSettings)
      : null;
  const inputIssues =
    draft !== null && playbook !== undefined
      ? splitInputIssues(draftPlanIssues ?? [], playbook.inputs)
      : null;
  const blockedReason =
    draft === null
      ? null
      : playbook === undefined
        ? "The playbook is still loading."
        : describeStepErrors(stepErrors ?? new Map());
  const selectedStep = steps.find((step) => step.id === configuringRunNodeId);
  const settingsOpen = selectedStep !== undefined && playbook !== undefined;
  const DrawerIcon = draft ? LuX : LuArrowLeft;
  const startIssues = startError?.issues ?? [];
  const isStartDisabled = startOffReason !== null || blockedReason !== null;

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
    blockedReason ??
    (startPhase === "validating"
      ? "Checking the settings..."
      : startPhase === "submitting"
        ? "Starting the run..."
        : (startOffReason ?? "Start run"));
  const startMessages =
    draft === null ? null : startError !== null ? (
      <div className="grid gap-2 text-[12px] text-red-300" role="alert">
        <p>{startError.message}</p>
        {startIssues.length > 0 ? <IssueList issues={startIssues} /> : null}
      </div>
    ) : blockedReason !== null ? (
      <p className="text-[12px] text-red-300" role="alert">
        {blockedReason}
      </p>
    ) : null;

  return (
    <div className="bg-surface-900 relative flex h-full w-full flex-col overflow-clip">
      <div className="border-surface-600 flex min-h-10 shrink-0 items-center gap-3 border-b px-3">
        <BackLink projectId={projectId} />
        <span className="text-surface-600" aria-hidden="true">
          /
        </span>
        {selected.kind === "run" ? (
          <RunNameEditor
            className="mr-auto"
            fallback={shownPlaybook}
            // Another run starts with its own title, not the name typed for the last one.
            key={selected.run.id}
            name={(selected.detail ?? selected.run).name}
            runId={selected.run.id}
          >
            <h1 className={titleClassName} title={runName}>
              {runName}
            </h1>
          </RunNameEditor>
        ) : (
          <h1 className={`${titleClassName} mr-auto`}>{runName}</h1>
        )}
        {selected.kind === "run" && (
          <InspectRunButton key={runId} projectId={projectId} run={selected.run} />
        )}
        {selected.kind === "run" && (runStatus === "FAILED" || runStatus === "CRASHED") ? (
          <button
            className="border-surface-600 text-surface-200 hover:bg-surface-700 focus-visible:outline-accent-400 ml-auto inline-flex h-7 shrink-0 items-center gap-1.5 rounded border px-2 text-[12px] font-medium focus-visible:outline-2 focus-visible:outline-offset-2"
            onClick={() =>
              openAiChat({
                run: { id: selected.run.id, name: runName },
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
            runName={runName}
            status={runStatus}
          />
        ) : null}
        {selected.kind === "run" && runStatus !== null && playbookId !== null ? (
          <RerunButton
            className="ml-auto"
            playbook={playbookId}
            runId={selected.run.id}
            runName={runName}
            scenario={(selected.detail ?? selected.run).scenario}
            status={runStatus}
          />
        ) : null}
        {draft !== null ? (
          <button
            aria-describedby={startOffReason === null ? undefined : startReasonId}
            className="bg-accent-600 enabled:hover:bg-accent-500 focus-visible:outline-accent-400 ml-auto inline-flex h-7 shrink-0 items-center gap-1.5 rounded px-2.5 text-[12px] font-semibold text-white focus-visible:outline-2 focus-visible:outline-offset-2 disabled:cursor-not-allowed disabled:opacity-50"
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
        {draft !== null && startOffReason !== null ? (
          <span className="sr-only" id={startReasonId}>
            {startOffReason}
          </span>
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
        <CopyRunError className="border-surface-600 shrink-0 border-b px-3 py-2" runId={runId} />

        <div
          id="run-details"
          hidden={!detailsOpen}
          className="max-h-[max(0px,calc(100%-11rem))] shrink-0 overflow-y-auto"
        >
          <div className="border-surface-600 shrink-0 border-b p-3">
            {draft !== null ? (
              <div className="border-surface-600 bg-surface-800/50 text-surface-400 flex items-center gap-2 rounded-lg border border-dashed p-3 text-[12px]">
                <LuCircleDashed
                  className="text-surface-500 shrink-0"
                  size={16}
                  aria-hidden="true"
                />
                {draftPlanIssues?.length
                  ? draftSkippedStepIds === undefined
                    ? "The flow shows all blocks until the inputs are valid."
                    : "The flow shows the last valid plan. Fix the input errors to update it."
                  : "Not started yet — review the Planned Flow, then Start."}
              </div>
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
                <div className="border-surface-700 mt-3 grid gap-3 border-t pt-2 lg:grid-cols-2">
                  {selected.detail ? (
                    <>
                      <RunValues title="Inputs" values={selected.detail.inputs} />
                      <RunValues title="Playbook settings" values={selected.detail.settings} />
                    </>
                  ) : expanded?.error ? (
                    <p role="alert" className="text-[12px] text-red-300">
                      {expanded.error}
                    </p>
                  ) : (
                    <p className="text-surface-400 text-[12px]">Loading inputs and settings…</p>
                  )}
                </div>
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
                <div className="mb-3 grid gap-3 sm:grid-cols-2">
                  <DraftScenarioSelect
                    disabled={isStartingThisDraft || isRerunOfThisDraft}
                    draft={draft}
                  />
                  <DraftPlaybookSelect
                    disabled={isStartingThisDraft || isRerunOfThisDraft}
                    draft={draft}
                  />
                </div>
                <dl className="flex flex-col gap-1 text-[12px]">
                  <InputRow label="Data record" value={draft.dataRecord.name} />
                </dl>
                {playbook === undefined || playbook.description === "" ? null : (
                  <p className="text-surface-400 mt-1 text-[11px]">{playbook.description}</p>
                )}
                {playbook !== undefined && inputIssues !== null ? (
                  <>
                    {Object.keys(playbook.inputs).length === 0 ? null : (
                      <div className="border-surface-700 mt-3 border-t pt-3">
                        <PlaybookInputsForm
                          className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4"
                          disabledReasons={getUnusedInputReasons(playbook, skippedStepIds)}
                          idPrefix="draft-input"
                          issues={inputIssues.byInput}
                          key={draft.playbook}
                          onChange={(next) => setDraftInputs(draft.id, next)}
                          record={draftRecord(draft)}
                          specs={playbook.inputs}
                          value={draft.inputs}
                        />
                      </div>
                    )}
                    {selectedPeriods.length > 0 ? (
                      <DraftPeriodWarning draft={draft} periods={selectedPeriods} />
                    ) : null}
                    {inputIssues.other.length === 0 ? null : (
                      <div className="mt-3 grid gap-1 text-[12px] text-red-300" role="alert">
                        <IssueList issues={inputIssues.other} />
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
            </p>
          </div>
        ) : playbookError !== undefined ? (
          <div
            className="shrink-0 border-b border-red-500/40 bg-red-500/10 p-3 text-[12px] text-red-300"
            role="alert"
          >
            {playbookError}
          </div>
        ) : playbook === undefined || isLoadingRunSteps ? (
          <div className="text-surface-400 border-surface-600 flex h-64 shrink-0 items-center justify-center gap-2 border-b text-[12px]">
            <FiRefreshCw className="size-4 animate-spin" aria-hidden="true" />
            {playbook === undefined ? "Loading playbook..." : "Loading blocks..."}
          </div>
        ) : (
          <div
            data-tour="run-flow"
            className={draft !== null || settingsOpen ? "min-h-0 flex-1" : "h-64 shrink-0"}
          >
            <RunFlowSnapshot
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
              aria-label={draft ? "Close block settings" : undefined}
              onClick={closeRunNodeConfigDrawer}
              className="text-surface-300 hover:text-surface-50 hover:bg-surface-700 focus-visible:outline-accent-400 inline-flex items-center gap-1.5 rounded p-1 text-xs font-medium focus-visible:outline-2"
            >
              <DrawerIcon size={draft ? 16 : 14} aria-hidden="true" />
              {!draft && "Back to run overview"}
            </button>
          </header>
          <RunNodeConfigForm
            key={`${playbook.id}/${selectedStep.id}`}
            step={selectedStep}
            draft={draft}
            runSettings={selected.kind === "run" ? (selected.detail?.settings ?? null) : null}
            resolved={resolvedSettings?.[selectedStep.id]}
            errors={stepErrors?.get(selectedStep.id) ?? []}
            startIssues={startIssues}
          />
        </section>
      ) : null}
      {startMessages === null ? null : (
        <div className="border-surface-600 bg-surface-900 max-h-[15%] shrink-0 overflow-y-auto border-t px-4 py-2">
          {startMessages}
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
