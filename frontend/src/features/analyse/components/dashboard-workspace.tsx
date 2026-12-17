// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { ConfirmDialog } from "../../../components/confirm-dialog";
import { PageSkeleton } from "../../../components/element-states";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  LuChevronRight,
  LuCopy,
  LuPencilRuler,
  LuPlus,
  LuRedo2,
  LuRotateCcw,
  LuShare2,
  LuSnowflake,
  LuSettings2,
  LuUndo2,
  LuFileDown,
  LuX,
} from "react-icons/lu";
import { Link, useLocation, useParams } from "wouter";
import type { InspectResult } from "../../project/lib/record-results";
import {
  activeTabOf,
  builtInDashboardById,
  type Dashboard,
  type DashboardTab,
} from "../data/dashboards";
import { projectAnalyseHref } from "../../project/lib/project-route";
import { useProjectStore } from "../../project/store/project-store";
import { BuiltInElement } from "./built-in-element";
import { FROZEN_STORED_NOTE } from "../lib/freeze";
import {
  isLibraryDrag,
  itemOfLibraryRef,
  libraryRefOf,
  setLibraryDragging,
  useLibraryDragging,
  type LibraryRef,
} from "../lib/library-drag";
import { printDashboard } from "../lib/print-dashboard";
import { CarrierRolesDialog } from "./carrier-roles-dialog";
import { FreezeDialog } from "./freeze-dialog";
import {
  FrozenBanner,
  FrozenPill,
  FrozenRunBar,
  FrozenTabRuns,
  UnavailableRun,
} from "./frozen-view";
import { DashboardGrid, type ResizePatch, type ElementDrag } from "./dashboard-grid";
import { FilterElement } from "./filter-element";
import { InsertMenu } from "./insert-menu";
import { DATA_DRAWER_DEFAULT_HEIGHT, ElementDataDrawer } from "./element-data-drawer";
import { PRESET_ELEMENTS } from "./inspect-element-registry";
import { CustomElement } from "./custom-element";
import { NoteElement } from "./note-element";
import { BUILT_IN_ELEMENT_SPECS } from "../lib/built-in-element-specs";
import { itemScrollDelta, moveItem, placeItem, snapHeight } from "../lib/dashboard-layout";
import { InspectFilterContext } from "../lib/inspect-filters";
import { selectionOf, tabFilters, type FilterPicks } from "../lib/tab-filters";
import { copyElementItem, newCustomItem, type ElementSetItem } from "../lib/element-sets";
import { useAddElement } from "../lib/use-add-element";
import {
  ElementDataDrawerContext,
  ElementItemContext,
  type ElementDataDrawerValue,
} from "../lib/element-set-context";
import { ResultContext } from "../lib/result-comparison";
import {
  resolveRef,
  resolveSelection,
  unresolvedRefs,
  setsOwn,
  type RefField,
  type RefScope,
} from "../lib/run-refs";
import { DashboardRunBar, NewerRunBanner, TabRunGroup } from "./dashboard-runs";
import { useFollowNewRuns, useFrozenLabel, useRuns } from "../lib/use-runs";
import {
  ResultCatalogueContext,
  useLoadResultCatalogue,
  useResultCatalogue,
} from "../lib/use-result-data";
import { itemLabel } from "../lib/element-library";
import { showToast } from "../../../utils/toasts";
import { resultLabel } from "../../project/lib/record-scenarios";

const buttonClassName =
  "border-surface-600 bg-surface-800 text-surface-200 hover:bg-surface-700 focus-visible:border-accent-500 flex h-7 items-center gap-1.5 rounded border px-2 text-[12px] font-medium outline-none disabled:cursor-default disabled:opacity-40 disabled:hover:bg-surface-800";

// The record shows the picked result itself: the tree, the item panel (with
// its Results section) and the dashboard read it. A result's first open takes
// a while on the server; the tree's "Showing" line says it's loading meanwhile.
function useShowResult(result: InspectResult | null) {
  const showScenario = useProjectStore((s) => s.showScenario);
  const id = result?.id ?? null;
  useEffect(() => {
    if (id) showScenario(id);
  }, [id, showScenario]);
}

function useDashboard(id: string): { dashboard: Dashboard; isBuiltIn: boolean } | null {
  const own = useProjectStore((s) => s.dashboards.find((dashboard) => dashboard.id === id));
  if (own) return { dashboard: own, isBuiltIn: false };
  const builtIn = builtInDashboardById(id);
  return builtIn ? { dashboard: builtIn, isBuiltIn: true } : null;
}

function TabBar({
  dashboard,
  activeTabId,
  isEditing,
  isDragging,
  onDropOnTab,
  setRef,
}: {
  dashboard: Dashboard;
  activeTabId: string;
  isEditing: boolean;
  /** An element is being dragged, so the other tabs take it. */
  isDragging: boolean;
  onDropOnTab: (tabId: string, data: DataTransfer) => void;
  setRef: (scope: RefScope, field: RefField, value: string | null | undefined) => void;
}) {
  const setActiveTab = useProjectStore((s) => s.setActiveTab);
  const renameTab = useProjectStore((s) => s.renameTab);
  const removeTab = useProjectStore((s) => s.removeTab);
  const addTab = useProjectStore((s) => s.addTab);
  const activeTab = dashboard.tabs.find((tab) => tab.id === activeTabId);
  const isLibraryDragging = useLibraryDragging();
  const isDropTarget = isEditing && (isDragging || isLibraryDragging);
  const [overTabId, setOverTabId] = useState<string | null>(null);
  const [toRemove, setToRemove] = useState<{ id: string; label: string; elements: number } | null>(
    null,
  );
  const askToRemove = (tab: DashboardTab) =>
    tab.items.length === 0
      ? removeTab(dashboard.id, tab.id)
      : setToRemove({ id: tab.id, label: tab.label, elements: tab.items.length });
  return (
    <div className="border-surface-700 flex shrink-0 items-end border-b px-4">
      <div
        role="tablist"
        aria-label="Dashboard tabs"
        data-tour="dashboard-tabs"
        className="flex min-w-0 items-end gap-1 overflow-x-auto"
      >
        {dashboard.tabs.map((tab) => {
          const isActive = tab.id === activeTabId;
          if (isActive && isEditing) {
            return (
              <div
                key={tab.id}
                role="tab"
                aria-selected
                className="border-accent-500 flex shrink-0 items-center gap-1 border-b-2 py-1"
              >
                <input
                  value={tab.label}
                  onChange={(event) => renameTab(dashboard.id, tab.id, event.target.value)}
                  aria-label="Tab name"
                  className="border-surface-600 bg-surface-950 text-surface-50 focus-visible:border-accent-500 h-7 w-36 rounded border px-2 text-[12px] font-medium outline-none"
                />
                {dashboard.tabs.length > 1 && (
                  <button
                    type="button"
                    aria-label={`Remove tab ${tab.label}`}
                    title="Remove tab"
                    onClick={() => askToRemove(tab)}
                    className="text-surface-400 hover:bg-surface-700 hover:text-danger-400 flex h-6 w-6 items-center justify-center rounded outline-none"
                  >
                    <LuX size={13} />
                  </button>
                )}
              </div>
            );
          }
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={isActive}
              onClick={() => setActiveTab(dashboard.id, tab.id)}
              onDragOver={
                isDropTarget && !isActive
                  ? (event) => {
                      event.preventDefault();
                      event.dataTransfer.dropEffect = isLibraryDrag(event.dataTransfer)
                        ? "copy"
                        : "move";
                      setOverTabId(tab.id);
                    }
                  : undefined
              }
              onDragLeave={() => setOverTabId(null)}
              onDrop={
                isDropTarget && !isActive
                  ? (event) => {
                      event.preventDefault();
                      setOverTabId(null);
                      onDropOnTab(tab.id, event.dataTransfer);
                    }
                  : undefined
              }
              className={`focus-visible:bg-surface-800 flex shrink-0 items-center gap-2 border-b-2 px-3 py-2 text-[12px] font-medium outline-none ${
                isActive
                  ? "border-accent-500 text-surface-50"
                  : "text-surface-400 hover:text-surface-100 border-transparent"
              } ${isDropTarget && !isActive ? "outline-surface-500 outline-1 outline-dashed" : ""} ${overTabId === tab.id ? "bg-accent-600/25 text-surface-50" : ""}`}
            >
              {tab.label || "Untitled tab"}
              {setsOwn(tab) && (
                <span
                  role="img"
                  aria-label="Sets its own runs"
                  title="Sets its own runs"
                  className="bg-accent-500 h-1.5 w-1.5 rounded-full"
                />
              )}
              <span className="bg-surface-700 text-surface-300 rounded-full px-1.5 text-[10px] leading-4">
                {tab.items.length}
              </span>
            </button>
          );
        })}
        {isEditing && (
          <button
            type="button"
            onClick={() => addTab(dashboard.id)}
            className="text-surface-400 hover:text-surface-100 flex shrink-0 items-center gap-1 px-3 py-2 text-[12px] font-medium outline-none"
          >
            <LuPlus size={12} />
            Add tab
          </button>
        )}
      </div>
      {activeTab &&
        (dashboard.frozen ? (
          <FrozenTabRuns tab={activeTab} frozen={dashboard.frozen} />
        ) : (
          <TabRunGroup dashboard={dashboard} tab={activeTab} setRef={setRef} />
        ))}
      <ConfirmDialog
        open={Boolean(toRemove)}
        onOpenChange={(open) => !open && setToRemove(null)}
        title="Remove tab"
        description={
          toRemove
            ? `Remove ${toRemove.label || "this tab"}? Its ${toRemove.elements === 1 ? "element is" : `${toRemove.elements} elements are`} removed too. You can undo this.`
            : ""
        }
        onConfirm={() => {
          if (toRemove) removeTab(dashboard.id, toRemove.id);
          setToRemove(null);
        }}
      />
    </div>
  );
}

// One dashboard's page. Keyed by dashboard, so each one opens fresh.
function DashboardPage({ dashboardId }: { dashboardId: string }) {
  const { projectId } = useParams<{ projectId: string }>();
  const [, navigate] = useLocation();
  const found = useDashboard(dashboardId);
  const activeTabIds = useProjectStore((s) => s.activeTabIds);
  const isEditingLayout = useProjectStore((s) => s.isEditingLayout);
  const insertTarget = useProjectStore((s) => s.insertTarget);
  const freshItem = useProjectStore((s) => s.freshItem);
  const viewportRef = useRef<HTMLElement>(null);
  const history = useProjectStore((s) => s.dashboardHistory[dashboardId]);
  const store = useProjectStore.getState;
  const addElement = useAddElement();
  const [filterPicks, setFilterPicks] = useState<FilterPicks>({});
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [isPrinting, setPrinting] = useState(false);
  const [pendingElements, setPendingElements] = useState(0);
  useEffect(() => {
    if (!isPrinting) return;
    const controller = new AbortController();
    void printDashboard(controller.signal, setPendingElements).finally(() => {
      if (!controller.signal.aborted) setPrinting(false);
    });
    return () => controller.abort();
  }, [isPrinting]);
  const [isFreezeOpen, setFreezeOpen] = useState(false);
  const [isCarriersOpen, setCarriersOpen] = useState(false);
  const recordProject = useProjectStore((s) => s.record?.handle.project ?? null);
  const [dataItemId, setDataItemId] = useState<string | null>(null);
  const [dataDrawerHeight, setDataDrawerHeight] = useState(DATA_DRAWER_DEFAULT_HEIGHT);
  const [dataDrawerBody, setDataDrawerBody] = useState<HTMLDivElement | null>(null);
  const record = useProjectStore((s) => s.record);
  const catalogue = useResultCatalogue();
  const runs = useRuns();
  const allBuses = useMemo(
    () =>
      (record?.locations ?? [])
        .map((location) => location.location)
        .sort((a, b) => a.localeCompare(b)),
    [record],
  );
  useFollowNewRuns();

  const dashboard = found?.dashboard;
  const activeTab = dashboard ? activeTabOf(dashboard, activeTabIds) : undefined;
  useLayoutEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport || !freshItem?.scrollIntoView) return;
    const cell = viewport.querySelector(`[data-item-id="${freshItem.id}"]`);
    if (!cell) return;
    viewport.scrollTop += itemScrollDelta(
      viewport.getBoundingClientRect(),
      cell.getBoundingClientRect(),
    );
    store().setFreshItem(null);
  }, [activeTab, freshItem, store]);
  const pageRefs = dashboard && {
    result: resolveRef("result", dashboard, activeTab).ref,
    comparison: resolveRef("comparison", dashboard, activeTab).ref,
  };
  const pageSelection = resolveSelection(
    runs,
    catalogue.results,
    pageRefs?.result ?? null,
    pageRefs?.comparison ?? null,
  );
  useShowResult(pageSelection.selected);
  const isBuiltIn = found?.isBuiltIn ?? true;
  const frozen = dashboard?.frozen;
  const isEditing = isEditingLayout && !isBuiltIn && !frozen;
  useEffect(() => {
    const hint = isEditing ? LAYOUT_HINT : frozen ? FROZEN_STORED_NOTE : null;
    if (!hint) return;
    const { setFooterHint } = useProjectStore.getState();
    setFooterHint(hint);
    return () => setFooterHint(null);
  }, [isEditing, frozen]);
  const parentName = useProjectStore((s) =>
    frozen
      ? (s.dashboards.find((item) => item.id === frozen.parentId)?.name ??
        builtInDashboardById(frozen.parentId)?.name ??
        null)
      : null,
  );
  const frozenLabelOf = useFrozenLabel(
    frozen ?? { parentId: "", frozenAt: "", note: "", runLabels: {} },
  );
  const filters = useMemo(
    () => tabFilters(activeTab?.items ?? [], filterPicks),
    [activeTab, filterPicks],
  );
  const filterContext = useMemo(() => ({ filters, allBuses }), [filters, allBuses]);

  useEffect(() => {
    if (isEditing) setDataItemId(null);
  }, [isEditing]);

  useEffect(() => {
    if (!isEditing) return;
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target?.closest("input, textarea, [contenteditable]")) return;
      if (!(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== "z") return;
      event.preventDefault();
      if (event.shiftKey) store().redoDashboard(dashboardId);
      else store().undoDashboard(dashboardId);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isEditing, dashboardId, store]);

  if (!dashboard) return null;
  const tab = activeTabOf(dashboard, activeTabIds);
  const items = tab.items.filter(
    (item) => item.kind !== "preset" || PRESET_ELEMENTS[item.elementId],
  );

  const freeze = (input: { name: string; note: string }) => {
    const copy = store().freezeDashboard(dashboardId, runs, input);
    setFreezeOpen(false);
    if (copy) navigate(projectAnalyseHref(projectId, copy.id));
  };
  const duplicateAsLive = () => {
    const copy = store().duplicateFrozenAsLive(dashboardId);
    if (!copy) return;
    navigate(projectAnalyseHref(projectId, copy.id));
    showToast({
      title: "Duplicated as a live dashboard.",
      description:
        "Its runs stay locked; unlock any of them to follow the latest run of a scenario.",
    });
  };

  const setRef = (scope: RefScope, field: RefField, value: string | null | undefined) => {
    const ownId = store().ownDashboard(dashboardId);
    store().setRunRef(ownId, scope, field, value);
    if (ownId !== dashboardId) navigate(projectAnalyseHref(projectId, ownId));
  };

  const editLayout = () => {
    const ownId = store().ownDashboard(dashboardId);
    store().setEditingLayout(true);
    if (ownId !== dashboardId) navigate(projectAnalyseHref(projectId, ownId));
  };
  const updateItems = (
    update: (list: ElementSetItem[]) => ElementSetItem[],
    label: string,
    mergeKey?: string,
  ) => store().updateTabItems(dashboardId, tab.id, update, { label, mergeKey });
  const patchItem = (
    id: string,
    patch: Partial<ElementSetItem>,
    label: string,
    mergeKey?: string,
  ) =>
    updateItems(
      (list) =>
        list.map((item) => (item.id === id ? ({ ...item, ...patch } as ElementSetItem) : item)),
      label,
      mergeKey,
    );
  const resizeItem = (id: string, patch: ResizePatch) => {
    const next: Partial<ElementSetItem> = {};
    if (patch.cols !== undefined) next.cols = patch.cols;
    if (patch.height !== undefined)
      next.height = patch.height === null ? null : snapHeight(patch.height);
    patchItem(id, next, "Resize element", `resize:${id}`);
  };
  const duplicateItem = (id: string) =>
    updateItems(
      (list) => list.flatMap((item) => (item.id === id ? [item, copyElementItem(item)] : [item])),
      "Duplicate element",
    );
  const editCopy = (id: string, elementId: string) => {
    const spec = BUILT_IN_ELEMENT_SPECS[elementId];
    if (!spec) return;
    const copy = newCustomItem({
      title: spec.label,
      subtitle: spec.subtitle,
      query: spec.query,
      chart: spec.chart,
      options: spec.options,
      mapViewState: store().viewState,
      overlay: spec.overlay,
      mapScale: spec.mapScale,
    });
    store().setFreshItem({ id: copy.id, scrollIntoView: false });
    updateItems((list) => list.map((item) => (item.id === id ? copy : item)), "Edit a copy");
  };
  const elementDrag: ElementDrag = {
    draggingId,
    onStart: setDraggingId,
    onEnd: () => setDraggingId(null),
    onDrop: (beforeId) => {
      if (draggingId) updateItems((list) => placeItem(list, draggingId, beforeId), "Move element");
      setDraggingId(null);
    },
    onDropLibrary: (ref, beforeId) => addFromLibrary(ref, tab, beforeId),
  };
  const addFromLibrary = (ref: LibraryRef, into: DashboardTab, beforeId: string | null) => {
    setLibraryDragging(false);
    const item = itemOfLibraryRef(ref, store().myElements);
    if (!item) return;
    if (item.kind === "custom" || item.kind === "note")
      store().setFreshItem({ id: item.id, scrollIntoView: false });
    store().addItem(dashboardId, into.id, item, beforeId);
    showToast({ title: `Added “${itemLabel(item)}” to ${into.label}` });
  };
  const dropOnTab = (toTabId: string, data: DataTransfer) => {
    const ref = isLibraryDrag(data) ? libraryRefOf(data) : null;
    const target = dashboard.tabs.find((candidate) => candidate.id === toTabId);
    if (ref && target) addFromLibrary(ref, target, null);
    else if (draggingId) store().moveItemToTab(dashboardId, tab.id, toTabId, draggingId);
    setDraggingId(null);
  };
  const insertBefore = (beforeId: string, item: ElementSetItem) => {
    store().setInsertTarget({ dashboardId, tabId: tab.id, beforeItemId: beforeId });
    addElement(item);
  };
  const chooseFromLibrary = (beforeId: string | null) => {
    store().setInsertTarget({ dashboardId, tabId: tab.id, beforeItemId: beforeId });
    store().setElementsPanelOpen(true);
  };

  const renderItemIn = (tab: DashboardTab, items: ElementSetItem[]) => (item: ElementSetItem) => {
    const inherited = {
      result: resolveRef("result", dashboard, tab).ref,
      comparison: resolveRef("comparison", dashboard, tab).ref,
    };
    const { selected, compared } = resolveSelection(
      runs,
      catalogue.results,
      resolveRef("result", dashboard, tab, item).ref,
      resolveRef("comparison", dashboard, tab, item).ref,
    );
    const selectedRun = { id: selected.id, label: resultLabel(selected) };
    const comparisonRun = compared && { id: compared.id, label: resultLabel(compared) };
    const elementRuns = {
      inherited,
      canCompare: true,
      onChange: (field: RefField, value: string | null | undefined) =>
        setRef({ tabId: tab.id, itemId: item.id }, field, value),
      labelOf: frozen ? frozenLabelOf : undefined,
    };
    const isFrozen = Boolean(frozen);
    const unavailable = frozen
      ? unresolvedRefs(runs, [
          resolveRef("result", dashboard, tab, item).ref,
          resolveRef("comparison", dashboard, tab, item).ref,
        ])
      : [];
    if (unavailable.length > 0 && item.kind !== "note") {
      return (
        <ElementItemContext.Provider value={{ item, isFrozen }}>
          <UnavailableRun names={unavailable.map(frozenLabelOf)} />
        </ElementItemContext.Provider>
      );
    }
    if (item.kind === "preset") {
      const onEditCopy =
        !isBuiltIn && !isFrozen && BUILT_IN_ELEMENT_SPECS[item.elementId]
          ? () => editCopy(item.id, item.elementId)
          : undefined;
      return (
        <ElementItemContext.Provider
          value={{ item, isFrozen, title: itemLabel(item), onEditCopy, runs: elementRuns }}
        >
          <ResultContext.Provider value={selectedRun.id}>
            <BuiltInElement
              elementId={item.elementId}
              resultName={selectedRun.label}
              comparison={comparisonRun}
            />
          </ResultContext.Provider>
        </ElementItemContext.Provider>
      );
    }
    if (item.kind === "note") {
      return (
        <ElementItemContext.Provider value={{ item, isFrozen }}>
          <NoteElement
            readOnly={isFrozen}
            item={item}
            onChange={(text) => patchItem(item.id, { text }, "Edit note", `content:${item.id}`)}
            onDuplicate={() => duplicateItem(item.id)}
            startsEditing={item.id === freshItem?.id}
          />
        </ElementItemContext.Provider>
      );
    }
    if (item.kind === "custom") {
      return (
        <ElementItemContext.Provider
          value={{ item, isFrozen, title: itemLabel(item), runs: elementRuns }}
        >
          <ResultContext.Provider value={selectedRun.id}>
            <CustomElement
              builtIn={isFrozen}
              item={item}
              onChange={(patch) => patchItem(item.id, patch, "Edit element", `content:${item.id}`)}
              onDuplicate={() => duplicateItem(item.id)}
              selectedRun={selectedRun}
              comparisonRun={comparisonRun}
              startsEditing={item.id === freshItem?.id}
            />
          </ResultContext.Provider>
        </ElementItemContext.Provider>
      );
    }
    return (
      <ElementItemContext.Provider value={{ item, isFrozen }}>
        <FilterElement
          item={item}
          items={items}
          tabLabel={tab.label}
          isEditing={isEditing}
          selection={selectionOf(item, filterPicks)}
          isPicked={item.id in filterPicks}
          resultId={selectedRun.id}
          onSelect={(selection) => setFilterPicks((picks) => ({ ...picks, [item.id]: selection }))}
          onReset={() =>
            setFilterPicks((picks) => {
              const { [item.id]: _picked, ...rest } = picks;
              return rest;
            })
          }
          onChange={(patch) => patchItem(item.id, patch, "Edit filter", `content:${item.id}`)}
        />
      </ElementItemContext.Provider>
    );
  };

  const renderItem = renderItemIn(tab, items);

  const isDataOpen = dataItemId !== null && items.some((item) => item.id === dataItemId);
  const dataDrawer: ElementDataDrawerValue = {
    openItemId: isDataOpen ? dataItemId : null,
    target: dataDrawerBody,
    toggle: (itemId) => setDataItemId((current) => (current === itemId ? null : itemId)),
    close: () => setDataItemId(null),
  };

  return (
    <div
      data-tour="dashboard-main"
      className="bg-surface-900 relative flex h-full min-w-0 flex-col overflow-hidden"
    >
      <header className="shrink-0 px-5 pt-3 pb-2">
        <nav
          aria-label="Breadcrumb"
          data-print="hide"
          className="text-surface-400 flex items-center gap-1 text-[11px]"
        >
          <Link
            href={projectAnalyseHref(projectId)}
            className="hover:text-surface-100 outline-none focus-visible:underline"
          >
            Dashboards
          </Link>
          {frozen && (
            <>
              <LuChevronRight size={11} aria-hidden />
              {parentName ? (
                <Link
                  href={projectAnalyseHref(projectId, frozen.parentId)}
                  className="hover:text-surface-100 truncate outline-none focus-visible:underline"
                >
                  {parentName}
                </Link>
              ) : (
                <span className="truncate">Deleted dashboard</span>
              )}
            </>
          )}
          <LuChevronRight size={11} aria-hidden />
          <span className="text-surface-200 truncate">{dashboard.name}</span>
        </nav>
        <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-2">
          {isEditing ? (
            <input
              value={dashboard.name}
              onChange={(event) => store().renameDashboard(dashboard.id, event.target.value)}
              aria-label="Dashboard name"
              className="border-surface-600 bg-surface-950 text-surface-50 focus-visible:border-accent-500 h-8 min-w-0 flex-1 rounded border px-2 text-[15px] font-semibold outline-none"
            />
          ) : (
            <h1 className="text-surface-50 min-w-0 truncate text-[15px] font-semibold">
              {dashboard.name}
            </h1>
          )}
          {frozen ? (
            <FrozenPill frozen={frozen} />
          ) : (
            <span className="border-ok-500/50 bg-ok-500/10 text-ok-500 flex shrink-0 items-center gap-1 rounded-full border px-2 text-[10px] font-medium">
              <span aria-hidden className="bg-ok-500 h-1.5 w-1.5 rounded-full" />
              Live
            </span>
          )}
          <div
            data-print="hide"
            className={`flex items-center gap-2 ${isEditing ? "" : "ml-auto"}`}
          >
            {isEditing && (
              <>
                <button
                  type="button"
                  disabled={!history?.past.length}
                  onClick={() => store().undoDashboard(dashboard.id)}
                  aria-label="Undo"
                  title={history?.past.length ? `Undo: ${history.past.at(-1)?.label}` : "Undo"}
                  className={`${buttonClassName} w-7 justify-center px-0`}
                >
                  <LuUndo2 size={13} />
                </button>
                <button
                  type="button"
                  disabled={!history?.future.length}
                  onClick={() => store().redoDashboard(dashboard.id)}
                  aria-label="Redo"
                  title={history?.future.length ? `Redo: ${history.future.at(-1)?.label}` : "Redo"}
                  className={`${buttonClassName} w-7 justify-center px-0`}
                >
                  <LuRedo2 size={13} />
                </button>
              </>
            )}
            {frozen && (
              <>
                {isPrinting ? (
                  <>
                    <span role="status" className="text-surface-300 text-[11px]">
                      Preparing PDF{pendingElements > 0 && ` · ${pendingElements} left`}
                    </span>
                    <button
                      type="button"
                      className={buttonClassName}
                      onClick={() => setPrinting(false)}
                    >
                      <LuX size={13} />
                      Cancel export
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    onClick={() => setPrinting(true)}
                    title="Print every tab, or save them as a PDF from the print dialog"
                    className={buttonClassName}
                  >
                    <LuFileDown size={13} />
                    Export PDF
                  </button>
                )}
                <button
                  type="button"
                  disabled
                  title="Sharing a frozen dashboard is not available yet"
                  className={buttonClassName}
                >
                  <LuShare2 size={13} />
                  Share
                </button>
                <button type="button" onClick={duplicateAsLive} className={buttonClassName}>
                  <LuCopy size={13} />
                  Duplicate as live dashboard
                </button>
              </>
            )}
            {!frozen && recordProject !== null && (
              <button
                type="button"
                onClick={() => setCarriersOpen(true)}
                title="Which carriers are variable, and which stands for load shedding"
                className={buttonClassName}
              >
                <LuSettings2 size={13} />
                Carriers
              </button>
            )}
            {!frozen && (
              <button
                type="button"
                data-tour="freeze"
                onClick={() => setFreezeOpen(true)}
                className={buttonClassName}
              >
                <LuSnowflake size={13} />
                Freeze
              </button>
            )}
            {!frozen && (
              <button
                type="button"
                data-tour="edit-layout"
                aria-pressed={isBuiltIn ? undefined : isEditing}
                onClick={() => (isEditing ? store().setEditingLayout(false) : editLayout())}
                className={`flex h-7 min-w-[6.75rem] items-center justify-center gap-1.5 rounded border px-2 text-[12px] font-medium outline-none ${
                  isEditing
                    ? "border-accent-500 bg-accent-600 text-white"
                    : "border-surface-600 bg-surface-800 text-surface-200 hover:bg-surface-700 focus-visible:border-accent-500"
                }`}
              >
                {isBuiltIn ? <LuCopy size={13} /> : <LuPencilRuler size={13} />}
                {isBuiltIn ? "Duplicate to edit" : isEditing ? "Done" : "Edit layout"}
              </button>
            )}
          </div>
        </div>
      </header>
      {frozen ? (
        <>
          <FrozenRunBar dashboard={dashboard} frozen={frozen} />
          <FrozenBanner frozen={frozen} />
        </>
      ) : (
        <>
          <DashboardRunBar dashboard={dashboard} setRef={setRef} />
          <NewerRunBanner dashboard={dashboard} setRef={setRef} />
        </>
      )}
      <div data-print="hide" className="contents">
        <TabBar
          dashboard={dashboard}
          activeTabId={tab.id}
          isEditing={isEditing}
          isDragging={draggingId !== null}
          onDropOnTab={dropOnTab}
          setRef={setRef}
        />
      </div>

      <InspectFilterContext.Provider value={filterContext}>
        <ElementDataDrawerContext.Provider value={dataDrawer}>
          <main ref={viewportRef} className="flex min-h-0 flex-1 flex-col overflow-y-auto">
            <DashboardGrid
              items={items}
              deferOffscreen
              isEditing={isEditing}
              insertBeforeId={insertTarget?.tabId === tab.id ? insertTarget.beforeItemId : null}
              renderItem={renderItem}
              onResize={resizeItem}
              onRemove={(id) =>
                updateItems((list) => list.filter((item) => item.id !== id), "Remove element")
              }
              onMove={(id, step) => updateItems((list) => moveItem(list, id, step), "Move element")}
              onInsert={insertBefore}
              drag={elementDrag}
              onChooseFromLibrary={chooseFromLibrary}
            >
              {items.length === 0 && (
                <div className="border-surface-700 col-span-full flex h-40 flex-col items-center justify-center gap-1 rounded border text-center">
                  <div className="text-surface-200 text-[12px] font-medium">
                    No elements on this tab yet
                  </div>
                  <div className="text-surface-400 text-[11px]">
                    {isEditing
                      ? "Add one below, or pick from the Elements panel on the left."
                      : frozen
                        ? "A frozen dashboard keeps the layout it was frozen with."
                        : "Add elements from the Elements panel on the left."}
                  </div>
                </div>
              )}
            </DashboardGrid>
            {isEditing && (
              <div className="px-4 pb-4">
                <InsertMenu
                  title="Add at the end"
                  onAdd={(item) => addElement(item)}
                  onChooseFromLibrary={() => chooseFromLibrary(null)}
                  trigger={
                    <button
                      type="button"
                      className="border-surface-600 text-surface-400 hover:border-accent-500 hover:text-surface-100 focus-visible:border-accent-500 data-[popup-open]:border-accent-500 flex h-10 w-full items-center justify-center gap-1.5 rounded border border-dashed text-[12px] font-medium outline-none"
                    >
                      <LuPlus size={13} />
                      Add at the end
                    </button>
                  }
                />
              </div>
            )}
          </main>
          {isPrinting && (
            <ElementDataDrawerContext.Provider value={null}>
              <div className="dashboard-print-root">
                {dashboard.tabs.map((printTab) => {
                  const printItems = printTab.items.filter(
                    (item) => item.kind !== "preset" || PRESET_ELEMENTS[item.elementId],
                  );
                  return (
                    <section key={printTab.id} className="dashboard-print-tab">
                      <h2 className="text-surface-50 px-4 pt-3 text-[14px] font-semibold">
                        {printTab.label}
                      </h2>
                      {frozen && <FrozenTabRuns tab={printTab} frozen={frozen} />}
                      <InspectFilterContext.Provider
                        value={{ filters: tabFilters(printItems, filterPicks), allBuses }}
                      >
                        <DashboardGrid
                          items={printItems}
                          isEditing={false}
                          insertBeforeId={null}
                          renderItem={renderItemIn(printTab, printItems)}
                          onResize={() => {}}
                          onRemove={() => {}}
                          onMove={() => {}}
                          onInsert={() => {}}
                          onChooseFromLibrary={() => {}}
                        />
                      </InspectFilterContext.Provider>
                    </section>
                  );
                })}
              </div>
            </ElementDataDrawerContext.Provider>
          )}
        </ElementDataDrawerContext.Provider>
      </InspectFilterContext.Provider>
      {!frozen && recordProject !== null && (
        <CarrierRolesDialog
          project={recordProject}
          open={isCarriersOpen}
          onOpenChange={setCarriersOpen}
        />
      )}
      {!frozen && (
        <FreezeDialog
          dashboard={dashboard}
          open={isFreezeOpen}
          onOpenChange={setFreezeOpen}
          onFreeze={freeze}
        />
      )}
      <div data-print="hide" className="contents">
        <ElementDataDrawer
          isOpen={isDataOpen}
          height={dataDrawerHeight}
          onHeightChange={setDataDrawerHeight}
          onBodyRef={setDataDrawerBody}
        />
      </div>
    </div>
  );
}

function PageMessage({
  title,
  detail,
  action,
}: {
  title: string;
  detail: string;
  action?: ReactNode;
}) {
  return (
    <div className="bg-surface-900 flex h-full flex-col items-center justify-center gap-1 px-6 text-center">
      <div className="text-surface-100 text-[13px] font-medium">{title}</div>
      <div className="text-surface-400 max-w-md text-[12px]">{detail}</div>
      {action}
    </div>
  );
}

// The page needs the result catalogue (which results and tables there are)
// before anything on it can draw.
// `pageId` is a dashboard.
const LAYOUT_HINT =
  "Use + to insert before an element · drag its edges to resize · drag the grip to move it, onto a tab to send it there · × removes it · rename or add tabs above";

export function DashboardWorkspace({ pageId }: { pageId: string | null }) {
  const catalogueState = useLoadResultCatalogue();
  const dashboardsStatus = useProjectStore((s) => s.dashboardsStatus);
  const dashboardsError = useProjectStore((s) => s.dashboardsError);
  const { projectId } = useParams<{ projectId: string }>();
  if (!pageId) return null;
  if (dashboardsStatus === "loading") return <PageSkeleton label="Loading the dashboards" />;
  if (dashboardsStatus === "error") {
    return (
      <PageMessage
        title="Couldn't load the dashboards"
        detail={dashboardsError ?? "Something went wrong."}
        action={
          <button
            type="button"
            onClick={() => void useProjectStore.getState().loadProjectDashboards(projectId)}
            className={`${buttonClassName} mt-2`}
          >
            <LuRotateCcw size={12} />
            Try again
          </button>
        }
      />
    );
  }
  if (catalogueState.status === "loading") return <PageSkeleton label="Loading the dashboard" />;
  if (catalogueState.status === "error") {
    return (
      <PageMessage
        title="Couldn't load the results"
        detail={catalogueState.error}
        action={
          <button
            type="button"
            onClick={catalogueState.retry}
            className={`${buttonClassName} mt-2`}
          >
            <LuRotateCcw size={12} />
            Try again
          </button>
        }
      />
    );
  }
  if (catalogueState.catalogue.results.length === 0)
    return (
      <PageMessage
        title="No results in this record"
        detail="This project's record holds no solved results yet, so there's nothing to show."
      />
    );
  return (
    <ResultCatalogueContext.Provider value={catalogueState.catalogue}>
      <DashboardPage key={pageId} dashboardId={pageId} />
    </ResultCatalogueContext.Provider>
  );
}
