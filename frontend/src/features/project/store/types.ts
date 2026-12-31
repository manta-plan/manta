// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import type { Dashboard } from "../../analyse/data/dashboards";
import type { RefField, RefScope } from "../../analyse/lib/run-refs";
import type { DashboardHistories, EditOptions } from "../../analyse/lib/dashboard-history";
import type { Run as ListedRun } from "../../analyse/lib/run-source";
import type { SavedElement } from "../../analyse/lib/element-library";
import type { ElementSetItem } from "../../analyse/lib/element-sets";
import type { ConnectionStatus } from "../lib/record-server/client";
import type { RecordHandle } from "../lib/record-server/handle";
import type {
  Carrier,
  EntityCount,
  Location,
  LocationZone,
  RecordInfo,
  ScenarioChangeSummary,
  ScenarioChangeValue,
} from "../lib/record-server/types";
import type { Run } from "../data/runs";
import type {
  Scenario,
  ScenarioDirectChange,
  ScenarioMutation,
  ScenarioRule,
} from "../data/scenarios";
import type { DraftBase } from "../lib/draft-expansion";
import type { DraftSaveNote, DraftSaveState } from "./slices/draft-slice";
import type {
  ChangeDialogSeed,
  DraftChangeInput,
  DraftScenario,
  EntityDialogSeed,
} from "../lib/draft-scenarios";

export type { Run } from "../data/runs";
export type { Scenario } from "../data/scenarios";

export type { Dashboard } from "../../analyse/data/dashboards";

export type ToolId = "select" | "identify" | "measure-distance" | "measure-area";

// The two vector basemaps follow the UI theme; satellite imagery has no
// light/dark variant, so it stays put when the theme toggles.
export type BasemapId = "vector-dark" | "vector-light" | "satellite";

// What a session loads once from the datarecord session; the tree's entities and
// an item's attributes are fetched on demand instead.
export interface LoadedRecord {
  info: RecordInfo;
  // What every read of the shown scenario goes through: its project, store and registration.
  handle: RecordHandle;
  carriers: Record<string, Carrier>;
  entityCounts: EntityCount[];
  locations: Location[];
  zones: LocationZone[];
  // Per scenario, the attributes it changes; null until read, after the record is shown.
  scenarioChanges: ScenarioChangeSummary[] | null;
  // The scenario shown (a revision name; null for a plain record), and the
  // values it changes against its parent, by changeKey. Everything above but
  // info and scenarioChanges is this scenario's, handle included.
  scenario: string | null;
  changes: Map<string, ScenarioChangeValue>;
}

export type UtilityDrawerFlow = "ai-chat" | "share";

/** A run the chat is asked about, and the question to start with. */
export interface AiChatRequest {
  /** Counts the requests, so that each one starts a new conversation. */
  id: number;
  run: { id: string; name: string };
  question: string;
}

export interface ScenarioSelection {
  scenarioId: string;
  mutationId: string | null;
}

export interface CreateRunInput {
  name: string;
  scenarioName: string;
  playbookId: string;
  playbookName: string;
  solverPreset: string;
  horizon: string;
}

/** Where the Elements panel adds the next element: a tab, and before which element (the end when null). */
export interface InsertTarget {
  dashboardId: string;
  tabId: string;
  beforeItemId: string | null;
}

export interface FreshItem {
  id: string;
  scrollIntoView: boolean;
}

export interface CreateScenarioInput {
  name: string;
  baseScenarioId?: string;
  baseModelSourceIds?: string[];
}

export interface CreateScenarioMutationInput {
  scenarioId: string;
  name: string;
  targetId: string;
  rule: ScenarioRule;
}

export interface CreateScenarioDirectMutationInput {
  scenarioId: string;
  name: string;
  targetId: string;
  direct: ScenarioDirectChange;
}

export interface ViewState {
  longitude: number;
  latitude: number;
  zoom: number;
  bearing: number;
  pitch: number;
}

export interface CursorPosition {
  lng: number;
  lat: number;
}

export interface ProjectState {
  currentProjectId: string | null;
  setCurrentProjectId: (id: string) => void;
  isWelcomeDialogOpen: boolean;
  openWelcomeDialog: () => void;
  closeWelcomeDialog: () => void;

  activeTool: ToolId;
  setActiveTool: (tool: ToolId) => void;

  basemap: BasemapId;
  setBasemap: (basemap: BasemapId) => void;

  utilityDrawerFlow: UtilityDrawerFlow | null;
  toggleUtilityDrawer: (flow: UtilityDrawerFlow) => void;
  closeUtilityDrawer: () => void;
  /** What the chat was opened with; null when it was opened from the header, or is closed. */
  aiChatRequest: AiChatRequest | null;
  /** Opens the chat on a new conversation about `run`, with `question` ready to send. */
  openAiChat: (request: Omit<AiChatRequest, "id">) => void;

  /** Closes the tab-specific drawers (the scenario change table, the inner right stack) on project tab changes. */
  closePageDrawers: () => void;

  configuringRunNodeId: string | null;
  openRunNodeConfigDrawer: (nodeId: string) => void;
  closeRunNodeConfigDrawer: () => void;
  updateRunNodeParams: (runId: string, nodeId: string, params: Record<string, string>) => void;

  isRunFilterDrawerOpen: boolean;
  openRunFilterDrawer: () => void;
  closeRunFilterDrawer: () => void;

  // The attribute whose changes the bottom drawer shows (a Scenarios panel change row).
  scenarioChange: { scenario: string; attribute: string } | null;
  openScenarioChange: (scenario: string, attribute: string) => void;
  closeScenarioChange: () => void;

  isNewScenarioDrawerOpen: boolean;
  editingScenarioId: string | null;
  openNewScenarioDrawer: () => void;
  openEditScenarioDrawer: (scenarioId: string) => void;
  closeNewScenarioDrawer: () => void;
  renameScenario: (id: string, name: string) => void;
  deleteScenario: (id: string) => void;
  newMutationScenarioId: string | null;
  openNewMutationDrawer: (scenarioId: string) => void;
  closeNewMutationDrawer: () => void;

  // The link to the datarecord session, kept up to date by the client.
  connectionStatus: ConnectionStatus;
  reconnect: () => void;

  record: LoadedRecord | null;
  recordStatus: "idle" | "loading" | "ready" | "error";
  recordError: string | null;
  /** Why the record's scenario changes couldn't be read, until a retry starts; null otherwise. */
  scenarioChangesError: string | null;
  /** Reads the record's scenario changes again after scenarioChangesError. */
  retryScenarioChanges: () => void;
  // The record asked for: a project's recordId, or null for the server's
  // default; undefined before any.
  recordRequest: string | null | undefined;
  clearRecord: () => void;
  loadRecord: (project: string, store: string | null) => void;
  /** Adds the scenarios and run results the store gained since the record loaded. */
  refreshRevisions: () => Promise<void>;
  // Shows another scenario: the record's per-scenario parts reload, and the
  // tree, drawers and map follow. The one being loaded, until it's shown.
  switchingScenario: string | null;
  showScenario: (name: string, options?: { reload?: boolean }) => void;

  scenarios: Scenario[];
  scenarioSelection: ScenarioSelection;
  loadProjectScenarios: (projectId: string) => void;
  createScenario: (input: CreateScenarioInput) => Scenario;
  createScenarioMutation: (input: CreateScenarioMutationInput) => ScenarioMutation | null;
  createScenarioDirectMutation: (
    input: CreateScenarioDirectMutationInput,
  ) => ScenarioMutation | null;
  selectScenario: (scenarioId: string) => void;
  selectMutation: (scenarioId: string, mutationId: string) => void;

  selectedRunId: string | null;
  selectRun: (id: string | null) => void;
  selectedInspectionId: string | null;
  selectInspection: (id: string | null) => void;
  isResultInspectorOpen: boolean;
  openResultInspector: () => void;
  closeResultInspector: () => void;
  promoteRunToScenario: (runId: string) => void;
  runs: Run[];
  /** Project whose runs are in `runs`; null until the first load. */
  runsProjectId: string | null;
  loadProjectRuns: (projectId: string) => void;
  isNewRunDrawerOpen: boolean;
  editingRunId: string | null;
  openNewRunDrawer: () => void;
  openEditRunDrawer: (runId: string) => void;
  closeNewRunDrawer: () => void;
  createRun: (input: CreateRunInput) => Run;
  startRun: (id: string) => void;
  stopRun: (id: string) => void;
  renameRun: (id: string, name: string) => void;
  deleteRun: (id: string) => void;
  selectedPlaybookId: string | null;
  selectedPlaybookScenarioId: string | null;
  selectPlaybook: (playbookId: string, scenarioId: string) => void;

  // The Analyse tab: dashboards and the elements the user saved, kept per project.
  dashboards: Dashboard[];
  /** Project whose dashboards are in `dashboards`; null until the first load. */
  dashboardsProjectId: string | null;
  myElements: SavedElement[];
  /** Whether the dashboards and elements of `dashboardsProjectId` are loading, loaded, or failed to load. */
  dashboardsStatus: "loading" | "ready" | "error";
  dashboardsError: string | null;
  loadProjectDashboards: (projectId: string) => Promise<void>;
  replaceDashboard: (dashboard: Dashboard) => void;
  /** The dashboard open on the Analyse tab: a built-in one or one of `dashboards`. (selectedInspectionId is only a type or entity page on Inspect.) */
  selectedDashboardId: string | null;
  selectDashboard: (id: string | null) => void;
  /** The open tab of each dashboard; the first tab when a dashboard has none here. */
  activeTabIds: Record<string, string>;
  setActiveTab: (dashboardId: string, tabId: string) => void;
  isEditingLayout: boolean;
  setEditingLayout: (isEditing: boolean) => void;
  footerHint: string | null;
  setFooterHint: (hint: string | null) => void;
  isElementsPanelOpen: boolean;
  setElementsPanelOpen: (isOpen: boolean) => void;
  freshItem: FreshItem | null;
  setFreshItem: (item: FreshItem | null) => void;
  insertTarget: InsertTarget | null;
  setInsertTarget: (target: InsertTarget | null) => void;
  /** Makes and selects "Untitled dashboard", with one tab, in edit mode. */
  createDashboard: () => Dashboard;
  /** A copy of a built-in or own dashboard, which replaces it on screen when it is the open one. */
  duplicateDashboard: (id: string) => Dashboard | null;
  /** The id of the user's dashboard to change: `id`, or a copy of the built-in dashboard it names. */
  ownDashboard: (id: string) => string;
  /** A frozen copy of a live dashboard, with its `latest:` references locked to the runs in `runs`; it opens in place of the original. Null for a frozen or unknown one. */
  freezeDashboard: (
    id: string,
    runs: ListedRun[],
    input: { name: string; note: string },
  ) => Dashboard | null;
  /** A live copy of a frozen dashboard, with its runs still locked; null when `id` is not a frozen dashboard. */
  duplicateFrozenAsLive: (id: string) => Dashboard | null;
  deleteDashboard: (id: string) => void;
  renameDashboard: (id: string, name: string) => void;
  /** Sets the run a dashboard, one of its tabs or one element shows or compares with; `undefined` returns a tab or element to the level above. */
  setRunRef: (
    id: string,
    scope: RefScope,
    field: RefField,
    value: string | null | undefined,
  ) => void;
  updateTabItems: (
    dashboardId: string,
    tabId: string,
    update: (items: ElementSetItem[]) => ElementSetItem[],
    options?: EditOptions,
  ) => void;
  /** Adds an element to a tab, before another one or at the end. */
  addItem: (
    dashboardId: string,
    tabId: string,
    item: ElementSetItem,
    beforeItemId?: string | null,
  ) => void;
  /** Moves an element to the end of another tab, as one undo step. */
  moveItemToTab: (dashboardId: string, fromTabId: string, toTabId: string, itemId: string) => void;
  addTab: (dashboardId: string) => string;
  renameTab: (dashboardId: string, tabId: string, label: string) => void;
  removeTab: (dashboardId: string, tabId: string) => void;
  /** Undo and redo steps per dashboard, in memory. */
  dashboardHistory: DashboardHistories;
  undoDashboard: (dashboardId: string) => void;
  redoDashboard: (dashboardId: string) => void;
  saveToMyElements: (item: ElementSetItem, title: string) => SavedElement | null;
  importMyElement: (text: string) => string | null;
  removeMyElement: (id: string) => void;

  viewState: ViewState;
  setViewState: (v: ViewState) => void;
  // A request for the map to show these [longitude, latitude] points; `at`
  // makes asking twice for the same points move the map again.
  mapFocus: { points: [number, number][]; at: number } | null;
  focusMap: (points: [number, number][]) => void;

  cursorPosition: CursorPosition | null;
  setCursorPosition: (c: CursorPosition | null) => void;

  // Draft scenarios, made on the Build tab and kept in the browser (see
  // lib/draft-scenarios and slices/draft-slice).
  draftScenarios: DraftScenario[];
  loadProjectDrafts: (projectId: string) => void;
  createDraft: (input: {
    recordId: string;
    parent: string;
    name: string;
    description: string;
    amend?: boolean;
  }) => DraftScenario;
  amendScenario: (scenario: string) => void;
  updateDraft: (id: string, patch: { name?: string; description?: string }) => void;
  deleteDraft: (id: string) => void;
  saveDraftChange: (draftId: string, change: DraftChangeInput) => void;
  removeDraftChange: (draftId: string, changeId: string) => void;
  // Saving a draft as a scenario of the project: `read` gets the draft's parent's values.
  draftSaves: Record<string, DraftSaveState>;
  draftSaveNote: DraftSaveNote | null;
  dismissDraftSaveNote: () => void;
  dismissDraftSave: (id: string) => void;
  saveDraftToProject: (
    id: string,
    read: (handle: RecordHandle) => Promise<DraftBase>,
    confirmed?: boolean,
  ) => Promise<void>;
  // The draft the Build tab shows (over its parent, which the record shows).
  shownDraftId: string | null;
  showDraft: (id: string) => void;
  scenarioDialog: { mode: "new" } | { mode: "edit"; draftId: string } | null;
  openScenarioDialog: (dialog: { mode: "new" } | { mode: "edit"; draftId: string }) => void;
  closeScenarioDialog: () => void;
  changeDialog: ChangeDialogSeed | null;
  openChangeDialog: (seed: ChangeDialogSeed) => void;
  closeChangeDialog: () => void;
  entityDialog: EntityDialogSeed | null;
  openEntityDialog: (seed: EntityDialogSeed) => void;
  closeEntityDialog: () => void;
}

export type ProjectStoreSet = (
  partial: Partial<ProjectState> | ((state: ProjectState) => Partial<ProjectState>),
) => void;
export type ProjectStoreGet = () => ProjectState;
