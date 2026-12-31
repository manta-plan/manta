// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { Fragment, useState, type ReactNode } from "react";
import {
  LuChevronDown,
  LuChevronRight,
  LuCircleCheck,
  LuGitCommitVertical,
  LuLayers,
  LuPackagePlus,
  LuPencil,
  LuPencilLine,
  LuPlay,
  LuPlus,
  LuSave,
  LuTrash2,
  LuX,
} from "react-icons/lu";
import { SidebarSkeletonBlock } from "../../../components/element-states";
import type { RecordInfo, Revision } from "../../project/lib/record-server/types";
import { isRunResult, runResultsOf, shortLabel } from "../../project/lib/record-scenarios";
import { skeletonWidth } from "../../project/lib/skeleton";
import { scenarioRuns } from "../../analyse/lib/run-source";
import { useBackendRuns, useRuns } from "../../analyse/lib/use-runs";
import { usePlaybookName } from "../../runs/playbook-name";
import { formatRunStartedAt, formatRunSubmittedAt, shortRunId } from "../../runs/utils";
import { useProjectStore } from "../../project/store/project-store";
import { SidebarEmptyState } from "../../project/components/sidebar-empty-state";
import { ConfirmDialog } from "../../../components/confirm-dialog";
import {
  draftNameProblem,
  hasUnsavableChange,
  NEW_ENTITY_UNSAVABLE,
} from "../../project/lib/draft-save";
import {
  describeNewEntity,
  describeOp,
  filterScope,
  type DraftChange,
  type DraftScenario,
} from "../../project/lib/draft-scenarios";
import { levelPageId, type Level } from "../level";
import type { DraftFigures } from "./change-sql";
import {
  filterWords,
  listWords,
  opWords,
  periodWords,
  plural,
  savedChangeWords,
} from "./change-wording";
import { usePeriods } from "../periods";
import { COMING_SOON_HINT } from "./dialog-parts";
import { loadDraftBase } from "./save-sql";
import { beforeAfter, useDraftFigures } from "./use-draft-figures";
import { useRecordDrafts, useShownDraft } from "../../project/lib/use-shown-draft";
import { useOpenRecordPage } from "../../project/lib/use-record-page";

// What's listed under each scenario: its changes against the scenario it
// starts from (Build), or its run results (Inspect).
type PanelTab = "changes" | "results";

// While the record opens: the base case, a scenario under it, and a few of
// its changes, in the rows' own heights.
function ScenariosSkeleton() {
  const scenario = (labelWidth: string, metaWidth: string) => (
    <div className="flex h-[26px] items-center gap-1.5 px-2">
      <span className="w-3 shrink-0" />
      <SidebarSkeletonBlock className="h-3 w-3 shrink-0 rounded-full" />
      <SidebarSkeletonBlock className="h-2.5" style={{ width: labelWidth }} />
      <SidebarSkeletonBlock className="ml-auto h-2.5 shrink-0" style={{ width: metaWidth }} />
    </div>
  );
  const change = (index: number) => (
    <div key={index} className="flex h-[24px] items-center gap-1.5 pr-2 pl-9">
      <SidebarSkeletonBlock className="h-2.5" style={{ width: skeletonWidth(index + 1) }} />
      <SidebarSkeletonBlock className="ml-auto h-2.5 w-14 shrink-0" />
      <SidebarSkeletonBlock className="h-2.5 w-8 shrink-0" />
    </div>
  );
  return (
    <div role="status" aria-label="Opening the record" className="py-1">
      {scenario("38%", "28px")}
      {scenario("30%", "56px")}
      {[0, 1, 2].map(change)}
    </div>
  );
}

// The record's scenarios, read-only. Clicking one shows it: the tree, drawers
// and map follow. Under each, by tab: what it changes against the scenario it
// starts from, or its run results (each one shown on click, like a scenario).
export function RecordScenariosPanel({
  tab: activeTab,
  withDrafts = false,
}: {
  tab: PanelTab;
  withDrafts?: boolean;
}) {
  const record = useProjectStore((s) => s.record);
  const drafts = useRecordDrafts();
  const shownDraft = useShownDraft();
  const shownChange = useProjectStore((s) => s.scenarioChange);
  const openScenarioChange = useProjectStore((s) => s.openScenarioChange);
  const showScenario = useProjectStore((s) => s.showScenario);
  const amendScenario = useProjectStore((s) => s.amendScenario);
  const switchingScenario = useProjectStore((s) => s.switchingScenario);
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const recordStatus = useProjectStore((s) => s.recordStatus);
  const recordError = useProjectStore((s) => s.recordError);
  const reconnect = useProjectStore((s) => s.reconnect);
  const scenarioChangesError = useProjectStore((s) => s.scenarioChangesError);
  const retryScenarioChanges = useProjectStore((s) => s.retryScenarioChanges);

  if (!record) {
    if (recordStatus !== "error") return <ScenariosSkeleton />;
    return (
      <div
        className="text-surface-400 flex h-full items-center justify-center px-4 text-center text-[12px]"
        title={recordError ?? undefined}
      >
        <span>
          Can't reach the datarecord session.{" "}
          <button
            type="button"
            onClick={reconnect}
            className="text-accent-400 cursor-pointer font-medium hover:underline"
          >
            Retry
          </button>
        </span>
      </div>
    );
  }
  const info = record.info;
  const revisions = info.revisions;
  const byName = new Map(revisions.map((revision) => [revision.name, revision]));
  const shown = byName.get(record.scenario ?? "");
  // Parents first, so a scenario follows the one it starts from.
  const depth = (revision: Revision): number =>
    revision.parent ? 1 + depth(byName.get(revision.parent) ?? { ...revision, parent: null }) : 0;
  const scenarios = revisions
    .filter((revision) => revision.kind === "scenario")
    .sort((a, b) => depth(a) - depth(b));
  if (scenarios.length === 0)
    return <SidebarEmptyState icon={LuLayers} text="This record has no scenarios" />;

  const toggle = (key: string) =>
    setCollapsed((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });

  return (
    <div className="flex h-full flex-col overflow-hidden">
      {activeTab === "changes" && scenarioChangesError && record.scenarioChanges === null && (
        <div
          className="border-surface-700/60 text-surface-400 border-b px-3 py-2 text-[12px]"
          title={scenarioChangesError}
        >
          Can't read the scenarios' changes.{" "}
          <button
            type="button"
            onClick={retryScenarioChanges}
            className="text-accent-400 cursor-pointer font-medium hover:underline"
          >
            Retry
          </button>
        </div>
      )}
      <div className="min-h-0 flex-1 overflow-y-auto py-1">
        {scenarios.map((scenario) => {
          const changes = (record.scenarioChanges ?? []).filter(
            (change) => change.scenario === scenario.name,
          );
          const runResults = runResultsOf(info, scenario.name);
          const childCount = activeTab === "changes" ? changes.length : runResults.length;
          const key = `${activeTab}:${scenario.name}`;
          const isOpen = childCount > 0 && !collapsed.has(key);
          const parent = scenario.parent ? byName.get(scenario.parent) : undefined;
          const isBuild = activeTab === "changes";
          const isShown = isBuild && scenario.name === record.scenario && !shownDraft;
          const ownDrafts = withDrafts
            ? drafts.filter((draft) => draft.parent === scenario.name)
            : [];
          // One of its run results is shown, but not listed here: say which.
          const hiddenRunResult =
            isRunResult(shown) &&
            shown?.parent === scenario.name &&
            !(activeTab === "results" && isOpen)
              ? shown
              : undefined;
          const meta =
            scenario.name === switchingScenario ? (
              "Loading…"
            ) : hiddenRunResult ? (
              <HiddenResultName info={info} result={hiddenRunResult} />
            ) : activeTab === "results" ? (
              ""
            ) : parent ? (
              record.scenarioChanges && plural(changes.length, "change", "changes")
            ) : (
              "Base"
            );
          return (
            <div key={scenario.name}>
              <div
                onClick={isBuild ? () => showScenario(scenario.name) : undefined}
                title={
                  [
                    scenario.label,
                    hiddenRunResult?.label,
                    scenario.description,
                    parent && `Starts from ${parent.label}`,
                    isBuild && !isShown && "Click to show it",
                  ]
                    .filter(Boolean)
                    .join("\n") || undefined
                }
                className={`group flex h-[26px] items-center gap-1.5 px-2 text-[12px] ${isBuild ? "cursor-pointer" : ""} ${
                  isShown
                    ? "bg-accent-600/25 text-surface-50"
                    : hiddenRunResult
                      ? "bg-accent-600/10 text-surface-100"
                      : isBuild
                        ? "text-surface-200 hover:bg-surface-700/60"
                        : "text-surface-200"
                }`}
              >
                <button
                  type="button"
                  aria-label={isOpen ? "Collapse" : "Expand"}
                  disabled={childCount === 0}
                  onClick={(event) => {
                    event.stopPropagation();
                    toggle(key);
                  }}
                  aria-expanded={childCount > 0 ? isOpen : undefined}
                  className="text-surface-400 hover:text-surface-100 flex w-3 shrink-0 justify-center outline-none enabled:cursor-pointer"
                >
                  {childCount > 0 &&
                    (isOpen ? <LuChevronDown size={12} /> : <LuChevronRight size={12} />)}
                </button>
                <LuGitCommitVertical size={13} className="text-accent-400 shrink-0" />
                <span className="truncate">{scenario.label}</span>
                <span
                  className={`ml-auto shrink-0 truncate text-[11px] ${hiddenRunResult ? "text-accent-300 max-w-1/2" : "text-surface-500"}`}
                >
                  {meta}
                </span>
                {isBuild && parent && (
                  <button
                    type="button"
                    aria-label="Add changes to this scenario"
                    title="Add changes to this scenario"
                    onClick={(event) => {
                      event.stopPropagation();
                      amendScenario(scenario.name);
                    }}
                    className="text-surface-400 hover:bg-surface-600 hover:text-surface-50 focus-visible:text-surface-50 shrink-0 rounded p-0.5 opacity-0 outline-none group-focus-within:opacity-100 group-hover:opacity-100 focus-visible:opacity-100"
                  >
                    <LuPlus size={12} />
                  </button>
                )}
              </div>
              {isOpen &&
                activeTab === "changes" &&
                changes.map((change) => {
                  const spec = info.manifest.attributes[change.attribute];
                  const isSelected =
                    shownChange?.scenario === scenario.name &&
                    shownChange.attribute === change.attribute;
                  const words = savedChangeWords(change, spec?.unit);
                  const noun =
                    change.dim === "bus"
                      ? change.subjects === 1
                        ? "bus"
                        : "buses"
                      : change.subjects === 1
                        ? "entity"
                        : "entities";
                  return (
                    <div
                      key={change.attribute}
                      onClick={() => openScenarioChange(scenario.name, change.attribute)}
                      title={[spec?.description, words.title].filter(Boolean).join("\n")}
                      className={`flex h-[24px] cursor-pointer items-center gap-1.5 pr-2 pl-9 text-[11px] ${
                        isSelected
                          ? "bg-accent-600/25 text-surface-50"
                          : "text-surface-300 hover:bg-surface-700/60"
                      }`}
                    >
                      <span className="truncate font-mono">{change.attribute}</span>
                      <span className="text-surface-500 ml-auto shrink-0">
                        {change.subjects} {noun}
                        {change.seriesRows > 0 && " · series"}
                      </span>
                      <span className="text-accent-300 min-w-10 shrink-0 text-right tabular-nums">
                        {words.text}
                      </span>
                    </div>
                  );
                })}
              {isOpen && activeTab === "results" && (
                <ScenarioResults info={info} scenario={scenario.name} shown={record.scenario} />
              )}
              {ownDrafts.map((draft) => (
                <DraftRows
                  key={draft.id}
                  draft={draft}
                  isShown={draft.id === shownDraft?.id}
                  carrierLabel={(carrier) => record.carriers[carrier]?.niceName || carrier}
                />
              ))}
            </div>
          );
        })}
      </div>
      <SaveNote />
    </div>
  );
}

/**
 * The run result a closed scenario row says is shown: when its run was submitted and the block
 * that wrote it, or its own label when the backend knows no run for it.
 */
function HiddenResultName({ info, result }: { info: RecordInfo; result: Revision }) {
  const run = useRuns().find((item) => item.id === result.name);
  const name = run?.submittedAt
    ? [formatRunStartedAt(run.submittedAt), run.block].filter(Boolean).join(" › ")
    : shortLabel(info, result);
  return `› ${name}`;
}

/**
 * A scenario's results on the Results tab: its runs, newest first and closed until clicked, each
 * over the result of every block it ran. A run is named by when it was submitted, in the
 * viewer's time zone, with its playbook and the start of its uuid; one the backend does not
 * know keeps the name its results give it.
 */
function ScenarioResults({
  info,
  scenario,
  shown,
}: {
  info: RecordInfo;
  scenario: string;
  shown: string | null;
}) {
  const showScenario = useProjectStore((s) => s.showScenario);
  const switchingScenario = useProjectStore((s) => s.switchingScenario);
  const runs = useBackendRuns() ?? [];
  const playbookNameOf = usePlaybookName();
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const toggle = (key: string) =>
    setExpanded((current) => {
      const next = new Set(current);
      if (!next.delete(key)) next.add(key);
      return next;
    });

  return scenarioRuns(info, scenario, runs).map(({ group, run }) => {
    const isRunOpen = !group.run || expanded.has(group.key);
    const hiddenBlock = isRunOpen
      ? undefined
      : group.results.find(({ revision }) => revision.name === shown);
    const detail = run
      ? `${playbookNameOf(run.playbook)} · ${shortRunId(run.uuid)}`
      : group.description;
    return (
      <Fragment key={group.key}>
        {group.run && (
          <button
            type="button"
            onClick={() => toggle(group.key)}
            aria-expanded={isRunOpen}
            title={
              [run && `Submitted ${formatRunSubmittedAt(run.created_at)}`, group.description]
                .filter(Boolean)
                .join("\n") || undefined
            }
            className={`focus-visible:ring-accent-500 flex h-[24px] w-full cursor-pointer items-center gap-1.5 pr-2 pl-5 text-left text-[12px] outline-none focus-visible:ring-1 focus-visible:ring-inset ${
              hiddenBlock
                ? "bg-accent-600/10 text-surface-100"
                : "text-surface-300 hover:bg-surface-700/60"
            }`}
          >
            <span className="text-surface-400 flex w-3 shrink-0 justify-center">
              {isRunOpen ? <LuChevronDown size={12} /> : <LuChevronRight size={12} />}
            </span>
            <LuPlay size={11} className="text-surface-400 shrink-0" />
            <span className="shrink-0 tabular-nums">
              {run ? formatRunStartedAt(run.created_at) : group.run}
            </span>
            <span
              className={`ml-auto min-w-0 truncate text-[11px] ${hiddenBlock ? "text-accent-300" : "text-surface-500"}`}
            >
              {hiddenBlock ? `› ${hiddenBlock.label}` : detail}
            </span>
          </button>
        )}
        {isRunOpen &&
          group.results.map(({ revision: runResult, label }) => {
            const isShownResult = runResult.name === shown;
            return (
              <div
                key={runResult.name}
                onClick={() => showScenario(runResult.name)}
                title={[
                  !run && runResult.label,
                  runResult.description,
                  !isShownResult && "Click to show it",
                ]
                  .filter(Boolean)
                  .join("\n")}
                className={`flex h-[24px] cursor-pointer items-center gap-1.5 pr-2 text-[12px] ${group.run ? "pl-14" : "pl-9"} ${
                  isShownResult
                    ? "bg-accent-600/25 text-surface-50"
                    : "text-surface-200 hover:bg-surface-700/60"
                }`}
              >
                <LuCircleCheck size={12} className="text-ok-500 shrink-0" />
                <span className="truncate">{label}</span>
                {runResult.name === switchingScenario && (
                  <span className="text-surface-500 ml-auto shrink-0 text-[11px]">
                    {runResult.open ? "Loading…" : "Opening…"}
                  </span>
                )}
              </div>
            );
          })}
      </Fragment>
    );
  });
}

// What the last save left out: shown under the list until dismissed.
function SaveNote() {
  const note = useProjectStore((s) => s.draftSaveNote);
  const dismiss = useProjectStore((s) => s.dismissDraftSaveNote);
  if (!note || (note.leftOut === 0 && !note.warning)) return null;
  return (
    <div
      role="status"
      className="border-surface-700 text-surface-300 flex shrink-0 items-start gap-2 border-t px-3 py-2 text-[11px] leading-4"
    >
      <span className="min-w-0 flex-1">
        Saved “{note.label}”.
        {note.leftOut > 0 &&
          ` ${plural(note.leftOut, "entity had", "entities had")} no value to change and ${note.leftOut === 1 ? "was" : "were"} left out.`}
        {note.warning && ` ${note.warning}`}
      </span>
      <button
        type="button"
        aria-label="Dismiss"
        title="Dismiss"
        onClick={dismiss}
        className="text-surface-500 hover:text-surface-50 shrink-0 rounded p-0.5 outline-none"
      >
        <LuX size={11} />
      </button>
    </div>
  );
}

// A draft scenario under the one it starts from: its row (click to show it,
// with its actions on hover) and its changes, in the order they apply.
function DraftRows({
  draft,
  isShown,
  carrierLabel,
}: {
  draft: DraftScenario;
  isShown: boolean;
  carrierLabel: (carrier: string) => string;
}) {
  const showDraft = useProjectStore((s) => s.showDraft);
  const deleteDraft = useProjectStore((s) => s.deleteDraft);
  const openScenarioDialog = useProjectStore((s) => s.openScenarioDialog);
  const openChangeDialog = useProjectStore((s) => s.openChangeDialog);
  const [isOpen, setIsOpen] = useState(true);
  const [isDeleting, setIsDeleting] = useState(false);
  const figures = useDraftFigures(draft);
  const saveDraftToProject = useProjectStore((s) => s.saveDraftToProject);
  const dismissDraftSave = useProjectStore((s) => s.dismissDraftSave);
  const save = useProjectStore((s) => s.draftSaves[draft.id]);
  const { names: periodNames, period } = usePeriods();
  const saving = save?.saving === true;
  const unsavable = hasUnsavableChange(draft);
  const revisions = useProjectStore((s) => s.record?.info.revisions);
  const nameTaken = draft.amend
    ? null
    : draftNameProblem(draft.name, {
        revisions: revisions ?? [],
        drafts: [],
        recordId: draft.recordId,
      });
  const count = draft.changes.length;
  const action = (
    label: string,
    Icon: typeof LuPlus,
    onClick?: () => void,
    unavailable = COMING_SOON_HINT.toLowerCase(),
  ) => (
    <button
      type="button"
      aria-label={onClick ? label : `${label} (${unavailable})`}
      aria-disabled={!onClick || undefined}
      title={onClick ? label : `${label} (${unavailable})`}
      onClick={(event) => {
        event.stopPropagation();
        onClick?.();
      }}
      className="text-surface-400 hover:bg-surface-600 hover:text-surface-50 focus-visible:text-surface-50 aria-disabled:hover:text-surface-400 rounded p-0.5 outline-none aria-disabled:cursor-not-allowed aria-disabled:opacity-40 aria-disabled:hover:bg-transparent"
    >
      <Icon size={12} />
    </button>
  );
  return (
    <>
      <div
        data-tour={isShown ? "shown-draft" : undefined}
        onClick={() => showDraft(draft.id)}
        title={[
          draft.description,
          draft.amend
            ? `More changes for ${draft.parent}, kept in this browser until saved`
            : "A draft, kept in this browser",
          !isShown && "Click to show it",
        ]
          .filter(Boolean)
          .join("\n")}
        className={`group flex h-[26px] cursor-pointer items-center gap-1.5 pr-2 pl-5 text-[12px] ${isShown ? "bg-accent-600/25 text-surface-50" : "text-surface-200 hover:bg-surface-700/60"}`}
      >
        <button
          type="button"
          aria-label={isOpen ? "Collapse" : "Expand"}
          disabled={count === 0}
          onClick={(event) => {
            event.stopPropagation();
            setIsOpen((open) => !open);
          }}
          className="text-surface-400 hover:text-surface-100 flex w-3 shrink-0 justify-center outline-none"
        >
          {count > 0 && (isOpen ? <LuChevronDown size={12} /> : <LuChevronRight size={12} />)}
        </button>
        <LuPencilLine size={12} className="text-warn-500 shrink-0" />
        <span className="truncate">{draft.name}</span>
        <span className="border-warn-500/40 text-warn-500 shrink-0 rounded border px-1 text-[9px] font-semibold tracking-wide uppercase">
          Draft
        </span>
        <span className="text-surface-500 ml-auto shrink-0 text-[11px] group-focus-within:hidden group-hover:hidden">
          {saving ? "Saving…" : plural(count, "change", "changes")}
        </span>
        <span className="ml-auto hidden shrink-0 items-center gap-0.5 group-focus-within:flex group-hover:flex">
          {action(
            "Add a change",
            LuPlus,
            saving ? undefined : () => openChangeDialog({ draftId: draft.id }),
            "saving",
          )}
          {action("Add an entity", LuPackagePlus)}
          {!draft.amend &&
            action("Rename or describe", LuPencil, () =>
              openScenarioDialog({ mode: "edit", draftId: draft.id }),
            )}
          {action(
            saving
              ? "Saving to the project…"
              : draft.amend
                ? "Save to the scenario"
                : "Save to the project",
            LuSave,
            unsavable || saving || nameTaken || period === null || count === 0
              ? undefined
              : () =>
                  void saveDraftToProject(draft.id, (handle) =>
                    loadDraftBase(handle, draft.changes, periodNames, period),
                  ),
            saving
              ? "in progress"
              : unsavable
                ? NEW_ENTITY_UNSAVABLE
                : (nameTaken ?? (count === 0 ? "the draft has no changes" : "reading the period")),
          )}
          {action("Delete the draft", LuTrash2, () => setIsDeleting(true))}
        </span>
      </div>
      {save?.confirm && (
        <div role="alert" className="text-surface-300 py-1 pr-2 pl-11 text-[11px] leading-4">
          {save.confirm}{" "}
          <button
            type="button"
            className="text-accent-400 hover:text-accent-300 underline outline-none"
            onClick={() =>
              void saveDraftToProject(
                draft.id,
                (handle) => loadDraftBase(handle, draft.changes, periodNames, period!),
                true,
              )
            }
          >
            Save anyway
          </button>
          {" · "}
          <button
            type="button"
            className="text-surface-400 hover:text-surface-200 underline outline-none"
            onClick={() => dismissDraftSave(draft.id)}
          >
            Cancel
          </button>
        </div>
      )}
      {save?.error && (
        <div
          role="alert"
          className="text-danger-400 py-1 pr-2 pl-11 text-[11px] leading-4 break-words"
        >
          Not saved: {save.error}
        </div>
      )}
      {isOpen &&
        draft.changes.map((change, index) => (
          <DraftChangeRow
            key={change.id}
            draft={draft}
            change={change}
            index={index}
            figures={figures}
            carrierLabel={carrierLabel}
            tourId={isShown && index === count - 1 ? "new-draft-change" : undefined}
          />
        ))}
      <ConfirmDialog
        open={isDeleting}
        onOpenChange={setIsDeleting}
        title={`Delete “${draft.name}”?`}
        description={`Its ${plural(count, "change", "changes")} go with it. The draft is only in this browser, so this can't be undone.`}
        confirmLabel="Delete"
        onConfirm={() => {
          deleteDraft(draft.id);
          setIsDeleting(false);
        }}
      />
    </>
  );
}

// One change of a draft: "~ <id> <attr> <old> → <new>" for one entity, a
// group row "Generator Solar · capital_cost multiply by 1.3 · 296 entities"
// for a filter or "12 Generators chosen in the table for 2040 · capital_cost
// multiply by 1.3 · 12 entities" for a list, "+ <id> added" for a new entity.
// A click shows the draft and opens what the change is about (a new entity,
// not in the scenario yet, opens its dialog); the pencil edits it, the ×
// removes it.
function DraftChangeRow({
  draft,
  change,
  index,
  figures,
  carrierLabel,
  tourId,
}: {
  draft: DraftScenario;
  change: DraftChange;
  index: number;
  figures: DraftFigures | null;
  carrierLabel: (carrier: string) => string;
  tourId?: string;
}) {
  const showDraft = useProjectStore((s) => s.showDraft);
  const record = useProjectStore((s) => s.record);
  const shownDraft = useShownDraft();
  const openChangeDialog = useProjectStore((s) => s.openChangeDialog);
  const openEntityDialog = useProjectStore((s) => s.openEntityDialog);
  const removeDraftChange = useProjectStore((s) => s.removeDraftChange);
  const openRecordPage = useOpenRecordPage();
  const periodNames = usePeriods().names;
  const unit =
    change.kind === "attribute"
      ? (record?.info.manifest.attributes[change.attribute]?.unit ?? undefined)
      : undefined;
  const edit = () =>
    change.kind === "new-entity"
      ? openEntityDialog({ draftId: draft.id, change })
      : openChangeDialog({ draftId: draft.id, change });
  const open = () => {
    if (change.kind === "new-entity") return edit();
    if (shownDraft?.id !== draft.id) showDraft(draft.id);
    const { target } = change;
    const level: Level =
      target.kind === "entity"
        ? { kind: "entity", entity: target.entity }
        : target.kind === "filter" && target.carrier
          ? { kind: "carrier", ctype: target.ctype, carrier: target.carrier }
          : { kind: "component", ctype: target.ctype };
    openRecordPage(levelPageId(level));
  };

  let body: ReactNode;
  let what: string;
  if (change.kind === "new-entity") {
    what = `New ${change.ctype} “${change.entity}”\n${describeNewEntity(change, carrierLabel)}`;
    body = (
      <>
        <span className="text-ok-500 shrink-0 font-mono">+</span>
        <span className="min-w-0 truncate font-mono">{change.entity}</span>
        <span className="text-surface-500 ml-auto shrink-0">added</span>
      </>
    );
  } else if (change.target.kind === "entity") {
    const values = beforeAfter(draft, change, figures, describeOp(change.op, change.value));
    what = `${change.target.entity}\n${change.attribute}: ${opWords(change.op, change.value, unit)}${values ? `\n${values.before} → ${values.after}` : ""}`;
    body = (
      <>
        <span className="text-warn-500 shrink-0 font-mono">~</span>
        <span className="min-w-0 truncate font-mono">{change.target.entity}</span>
        <span className="text-surface-400 shrink-0 font-mono">{change.attribute}</span>
        <span className="text-warn-500 ml-auto shrink-0 tabular-nums">
          {values ? `${values.before} → ${values.after}` : describeOp(change.op, change.value)}
        </span>
      </>
    );
  } else {
    const matched = figures?.matches[change.id];
    const { target } = change;
    const entities =
      target.kind === "filter"
        ? `${filterWords(target, carrierLabel)}${periodWords(filterScope(target), target.periods, periodNames)}`
        : listWords(target);
    const group = `${entities} · ${change.attribute} ${opWords(change.op, change.value, unit)}`;
    what = `${group}${matched === undefined ? "" : `\n${plural(matched, "entity", "entities")}`}`;
    body = (
      <>
        <span className="text-warn-500 shrink-0 font-mono">~</span>
        <span className="min-w-0 truncate">{group}</span>
        {matched !== undefined && (
          <span className="text-surface-500 ml-auto shrink-0 tabular-nums">
            {plural(matched, "entity", "entities")}
          </span>
        )}
      </>
    );
  }

  const saving = useProjectStore((s) => s.draftSaves[draft.id]?.saving === true);
  const action = (label: string, Icon: typeof LuX, onClick: () => void) => (
    <button
      type="button"
      aria-label={label}
      title={saving ? `${label} (saving)` : label}
      disabled={saving}
      onClick={(event) => {
        event.stopPropagation();
        onClick();
      }}
      className="text-surface-500 hover:bg-surface-600 hover:text-surface-50 focus-visible:text-surface-50 shrink-0 rounded p-0.5 outline-none disabled:cursor-not-allowed disabled:opacity-40"
    >
      <Icon size={11} />
    </button>
  );
  return (
    <div
      role="button"
      tabIndex={0}
      data-tour={tourId}
      onClick={open}
      onKeyDown={(event) => {
        if (event.key === "Enter" && event.target === event.currentTarget) open();
      }}
      title={`${index + 1}. ${what}`}
      className="text-surface-300 hover:bg-surface-700/60 focus-visible:bg-surface-700/60 flex h-[24px] cursor-pointer items-center gap-1.5 pr-1 pl-11 text-[11px] outline-none"
    >
      {body}
      <span
        className={`flex shrink-0 items-center ${change.kind === "attribute" && change.target.kind !== "entity" && figures?.matches[change.id] === undefined ? "ml-auto" : ""}`}
      >
        {action("Edit the change", LuPencil, edit)}
        {action("Remove the change", LuX, () => removeDraftChange(draft.id, change.id))}
      </span>
    </div>
  );
}
