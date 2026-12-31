// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import {
  newDashboard,
  newDashboardId,
  newTabId,
  type Dashboard,
  type DashboardTab,
} from "../../../analyse/data/dashboards";
import { MAX_NAME_LENGTH, builtInDashboardById } from "../../../analyse/data/dashboards";
import {
  forgetHistory,
  recordEdit,
  stepBack,
  stepForward,
  type DashboardHistories,
  type EditOptions,
} from "../../../analyse/lib/dashboard-history";
import { duplicateAsLive, freezeDashboard } from "../../../analyse/lib/freeze";
import {
  listDashboards,
  listSavedElements,
  type LoadedDashboard,
} from "../../../analyse/lib/dashboards-api";
import {
  adoptLoadedDashboard,
  adoptLoadedDashboards,
  flushPendingSaves,
} from "../../../analyse/lib/dashboard-sync";
import { elementSync } from "../../../analyse/lib/dashboard-sync";
import { withRef, type RefField, type RefScope } from "../../../analyse/lib/run-refs";
import type { Run } from "../../../analyse/lib/run-source";
import { savedElementOf, type SavedElement } from "../../../analyse/lib/element-library";
import { parseImport } from "../../../analyse/lib/element-share";
import { copyElementItem, type ElementSetItem } from "../../../analyse/lib/element-sets";
import type { FreshItem, InsertTarget, ProjectStoreGet, ProjectStoreSet } from "../types";

// The load that is current; a slower, older one finds it changed and drops its result.
let currentLoad = 0;

/** The dashboard as a copy of its own: new id, new item ids, the same tab ids. */
function copyOf(dashboard: Dashboard, name: string): Dashboard {
  return {
    ...dashboard,
    id: newDashboardId(),
    name,
    tabs: dashboard.tabs.map((tab) => ({ ...tab, items: tab.items.map(copyElementItem) })),
  };
}

function copyName(name: string, taken: Set<string>): string {
  const named = (suffix: string) => `${name.slice(0, MAX_NAME_LENGTH - suffix.length)}${suffix}`;
  let candidate = named(" (copy)");
  for (let n = 2; taken.has(candidate); n++) candidate = named(` (copy ${n})`);
  return candidate;
}

/** An item list with `item` added: before `beforeItemId`, or at the end when that is null or not there. */
function insertItem(
  items: ElementSetItem[],
  item: ElementSetItem,
  beforeItemId: string | null,
): ElementSetItem[] {
  const index = beforeItemId ? items.findIndex((candidate) => candidate.id === beforeItemId) : -1;
  if (index < 0 && item.kind === "filter") return [item, ...items];
  return index < 0 ? [...items, item] : [...items.slice(0, index), item, ...items.slice(index)];
}

// What the Analyse tab keeps: the project's dashboards, which of them is open
// and on which tab, whether its layout is being edited, and the elements the
// user saved. Built-in dashboards are not in the list: the first change to one
// makes the user's own copy of it.
export function createAnalyseSlice(set: ProjectStoreSet, get: ProjectStoreGet) {
  // Changes one of the user's dashboards and records the change for undo.
  // `apply` returns the dashboard as it should become, or the same one when
  // there's nothing to change.
  const editDashboard = (
    dashboardId: string,
    label: string,
    mergeKey: string | null,
    apply: (dashboard: Dashboard) => Dashboard,
  ) =>
    set((state) => {
      const dashboard = state.dashboards.find((item) => item.id === dashboardId);
      const next = dashboard && apply(dashboard);
      if (!dashboard || dashboard.frozen || !next || next === dashboard) return {};
      return {
        dashboards: state.dashboards.map((item) => (item.id === dashboardId ? next : item)),
        dashboardHistory: recordEdit(
          state.dashboardHistory,
          dashboard,
          label,
          mergeKey,
          Date.now(),
        ),
      };
    });
  const editTab = (
    dashboardId: string,
    tabId: string,
    label: string,
    mergeKey: string | null,
    apply: (tab: DashboardTab) => DashboardTab,
  ) =>
    editDashboard(dashboardId, label, mergeKey, (dashboard) => {
      const tab = dashboard.tabs.find((item) => item.id === tabId);
      const next = tab && apply(tab);
      return tab && next && next !== tab
        ? { ...dashboard, tabs: dashboard.tabs.map((item) => (item === tab ? next : item)) }
        : dashboard;
    });
  const stepDashboard = (dashboardId: string, step: typeof stepBack) =>
    set((state) => {
      const dashboard = state.dashboards.find((item) => item.id === dashboardId);
      const stepped = dashboard && step(state.dashboardHistory, dashboard);
      if (!dashboard || !stepped) return {};
      return {
        dashboards: state.dashboards.map((item) =>
          item.id === dashboardId ? { ...item, ...stepped.snapshot } : item,
        ),
        dashboardHistory: stepped.histories,
      };
    });
  const addCopy = (copy: Dashboard) =>
    set((state) => ({
      dashboards: [copy, ...state.dashboards],
    }));

  return {
    dashboards: [] as Dashboard[],
    dashboardsProjectId: null as string | null,
    myElements: [] as SavedElement[],
    dashboardsStatus: "loading" as "loading" | "ready" | "error",
    dashboardsError: null as string | null,
    // Dashboards and My elements come from the backend; saving what changed is dashboard-sync's job.
    loadProjectDashboards: async (projectId: string) => {
      const load = ++currentLoad;
      set({
        dashboards: [],
        dashboardsProjectId: null,
        myElements: [],
        dashboardsStatus: "loading",
        dashboardsError: null,
        selectedDashboardId: null,
        activeTabIds: {},
        isEditingLayout: false,
        freshItem: null,
        insertTarget: null,
        dashboardHistory: {},
      });
      try {
        await flushPendingSaves();
        if (load !== currentLoad) return;
        const [loaded, myElements] = await Promise.all([
          listDashboards(projectId),
          listSavedElements(projectId),
        ]);
        if (load !== currentLoad) return;
        adoptLoadedDashboards(projectId, loaded);
        elementSync.adopt(projectId, myElements);
        set({
          dashboards: loaded.map(({ dashboard }) => dashboard),
          dashboardsProjectId: projectId,
          myElements,
          dashboardsStatus: "ready",
        });
      } catch (error) {
        if (load !== currentLoad) return;
        set({
          dashboardsStatus: "error",
          dashboardsError: error instanceof Error ? error.message : "Something went wrong",
        });
      }
    },
    /** Puts the backend's copy of a dashboard in place of the app's, after a save conflicted. */
    replaceDashboard: (dashboard: Dashboard) =>
      set((state) => ({
        dashboards: state.dashboards.map((item) => (item.id === dashboard.id ? dashboard : item)),
        dashboardHistory: forgetHistory(state.dashboardHistory, dashboard.id),
      })),
    /** Adds a dashboard made on the backend; the others, and their unsaved edits, stay as they are. */
    addLoadedDashboard: (projectId: string, loaded: LoadedDashboard) => {
      const { dashboards, dashboardsProjectId, dashboardsStatus } = get();
      if (dashboardsStatus !== "ready" || dashboardsProjectId !== projectId) return;
      if (dashboards.some((item) => item.id === loaded.dashboard.id)) return;
      adoptLoadedDashboard(loaded);
      addCopy(loaded.dashboard);
    },
    selectedDashboardId: null as string | null,
    selectDashboard: (id: string | null) =>
      set((state) =>
        state.selectedDashboardId === id
          ? {}
          : {
              selectedDashboardId: id,
              isEditingLayout: false,
              freshItem: null,
              insertTarget: null,
            },
      ),
    activeTabIds: {} as Record<string, string>,
    setActiveTab: (dashboardId: string, tabId: string) =>
      set((state) => ({
        activeTabIds: { ...state.activeTabIds, [dashboardId]: tabId },
        freshItem: state.freshItem?.scrollIntoView ? null : state.freshItem,
        insertTarget: null,
      })),
    isEditingLayout: false,
    setEditingLayout: (isEditing: boolean) =>
      set(isEditing ? { isEditingLayout: true } : { isEditingLayout: false, insertTarget: null }),
    footerHint: null as string | null,
    setFooterHint: (hint: string | null) => set({ footerHint: hint }),
    isElementsPanelOpen: true,
    setElementsPanelOpen: (isOpen: boolean) => set({ isElementsPanelOpen: isOpen }),
    freshItem: null as FreshItem | null,
    setFreshItem: (item: FreshItem | null) => set({ freshItem: item }),
    insertTarget: null as InsertTarget | null,
    setInsertTarget: (target: InsertTarget | null) => set({ insertTarget: target }),

    createDashboard: () => {
      const dashboard = newDashboard();
      set((state) => ({
        dashboards: [dashboard, ...state.dashboards],
        selectedDashboardId: dashboard.id,
        isEditingLayout: true,
        insertTarget: null,
      }));
      return dashboard;
    },
    // The copy opens in place of the original, on the same tab.
    duplicateDashboard: (id: string) => {
      const source = get().dashboards.find((item) => item.id === id) ?? builtInDashboardById(id);
      if (!source) return null;
      const taken = new Set(get().dashboards.map((item) => item.name));
      const copy = copyOf(source, copyName(source.name, taken));
      addCopy(copy);
      set((state) => ({
        selectedDashboardId: state.selectedDashboardId === id ? copy.id : state.selectedDashboardId,
        activeTabIds: state.activeTabIds[id]
          ? { ...state.activeTabIds, [copy.id]: state.activeTabIds[id] }
          : state.activeTabIds,
        insertTarget: null,
      }));
      return copy;
    },
    // The frozen copy is saved and opens in place of its parent; it keeps `runs` as they are now.
    freezeDashboard: (id: string, runs: Run[], input: { name: string; note: string }) => {
      const source = get().dashboards.find((item) => item.id === id) ?? builtInDashboardById(id);
      if (!source || source.frozen) return null;
      const frozen = freezeDashboard(source, runs, { ...input, now: new Date() });
      addCopy(frozen);
      set({ selectedDashboardId: frozen.id, isEditingLayout: false, insertTarget: null });
      return frozen;
    },
    // The live copy opens in place of the frozen dashboard; its runs stay locked.
    duplicateFrozenAsLive: (id: string) => {
      const source = get().dashboards.find((item) => item.id === id);
      if (!source?.frozen) return null;
      const parent =
        get().dashboards.find((item) => item.id === source.frozen?.parentId) ??
        builtInDashboardById(source.frozen.parentId);
      const taken = new Set(get().dashboards.map((item) => item.name));
      const copy = duplicateAsLive(source, copyName(parent?.name ?? source.name, taken));
      addCopy(copy);
      set({ selectedDashboardId: copy.id, isEditingLayout: false, insertTarget: null });
      return copy;
    },
    // The id of the user's dashboard to change: `id` itself, or a copy of the built-in one it names.
    ownDashboard: (id: string): string => {
      if (get().dashboards.some((item) => item.id === id)) return id;
      return get().duplicateDashboard(id)?.id ?? id;
    },
    deleteDashboard: (id: string) =>
      set((state) => {
        return {
          dashboards: state.dashboards.filter((dashboard) => dashboard.id !== id),
          dashboardHistory: forgetHistory(state.dashboardHistory, id),
          ...(state.selectedDashboardId === id
            ? { selectedDashboardId: null, isEditingLayout: false, insertTarget: null }
            : {}),
        };
      }),
    renameDashboard: (id: string, name: string) =>
      editDashboard(id, "Rename dashboard", "name", (dashboard) =>
        dashboard.name === name ? dashboard : { ...dashboard, name },
      ),

    setRunRef: (id: string, scope: RefScope, field: RefField, value: string | null | undefined) =>
      editDashboard(id, "Change run", null, (dashboard) => withRef(dashboard, scope, field, value)),

    updateTabItems: (
      dashboardId: string,
      tabId: string,
      update: (items: ElementSetItem[]) => ElementSetItem[],
      options?: EditOptions,
    ) =>
      editTab(
        dashboardId,
        tabId,
        options?.label ?? "Edit layout",
        options?.mergeKey ?? null,
        (tab) => {
          const items = update(tab.items);
          return items === tab.items ? tab : { ...tab, items };
        },
      ),
    addItem: (
      dashboardId: string,
      tabId: string,
      item: ElementSetItem,
      beforeItemId: string | null = null,
    ) =>
      editTab(dashboardId, tabId, "Add element", null, (tab) => ({
        ...tab,
        items: insertItem(tab.items, item, beforeItemId),
      })),
    moveItemToTab: (dashboardId: string, fromTabId: string, toTabId: string, itemId: string) =>
      editDashboard(dashboardId, "Move element to tab", null, (dashboard) => {
        const from = dashboard.tabs.find((tab) => tab.id === fromTabId);
        const to = dashboard.tabs.find((tab) => tab.id === toTabId);
        const item = from?.items.find((candidate) => candidate.id === itemId);
        if (!from || !to || !item || from === to) return dashboard;
        return {
          ...dashboard,
          tabs: dashboard.tabs.map((tab) => {
            if (tab === from) return { ...tab, items: tab.items.filter((i) => i.id !== itemId) };
            if (tab === to) return { ...tab, items: [...tab.items, item] };
            return tab;
          }),
        };
      }),
    addTab: (dashboardId: string) => {
      const tabId = newTabId();
      editDashboard(dashboardId, "Add tab", null, (dashboard) => ({
        ...dashboard,
        tabs: [...dashboard.tabs, { id: tabId, label: "New tab", items: [] }],
      }));
      get().setActiveTab(dashboardId, tabId);
      return tabId;
    },
    renameTab: (dashboardId: string, tabId: string, label: string) =>
      editTab(dashboardId, tabId, "Rename tab", `tab-label:${tabId}`, (tab) =>
        tab.label === label ? tab : { ...tab, label },
      ),
    // A dashboard always keeps at least one tab.
    removeTab: (dashboardId: string, tabId: string) => {
      const dashboard = get().dashboards.find((item) => item.id === dashboardId);
      if (!dashboard || dashboard.tabs.length < 2) return;
      const index = dashboard.tabs.findIndex((tab) => tab.id === tabId);
      editDashboard(dashboardId, "Remove tab", null, (current) => ({
        ...current,
        tabs: current.tabs.filter((tab) => tab.id !== tabId),
      }));
      if (get().activeTabIds[dashboardId] === tabId) {
        const remaining = get().dashboards.find((item) => item.id === dashboardId)?.tabs ?? [];
        const neighbour = remaining[Math.min(index, remaining.length - 1)];
        if (neighbour) get().setActiveTab(dashboardId, neighbour.id);
      }
    },
    undoDashboard: (dashboardId: string) => stepDashboard(dashboardId, stepBack),
    redoDashboard: (dashboardId: string) => stepDashboard(dashboardId, stepForward),
    dashboardHistory: {} as DashboardHistories,

    saveToMyElements: (item: ElementSetItem, title: string) => {
      const saved = savedElementOf(item, title);
      if (!saved) return null;
      set((state) => ({ myElements: [saved, ...state.myElements] }));
      return saved;
    },
    /** Adds what the Import dialog was given to My elements; returns why it was refused, or null. */
    importMyElement: (text: string) => {
      const parsed = parseImport(text);
      if (!parsed.ok) return parsed.error;
      get().saveToMyElements(parsed.item, parsed.item.title);
      return null;
    },
    removeMyElement: (id: string) =>
      set((state) => ({ myElements: state.myElements.filter((element) => element.id !== id) })),
  };
}
