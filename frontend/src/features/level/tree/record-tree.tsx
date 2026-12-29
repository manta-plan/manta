// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { Tree, type NodeRendererProps, type RowRendererProps, type TreeApi } from "react-arborist";
import {
  LuBoxes,
  LuCircleDot,
  LuFlag,
  LuFolder,
  LuFolderOpen,
  LuMapPin,
  LuTag,
} from "react-icons/lu";
import {
  buildTree,
  findTreeNode,
  loadChildren,
  type TreeNode,
  type TreeNodeKind,
} from "./tree-nodes";
import { useElementSize } from "../../project/lib/use-element-size";
import { useProjectStore } from "../../project/store/project-store";
import { isDropped, readShown, useShownData, useShownHandle } from "../../project/lib/record-data";
import { useOpenRecordPage, useOpenRecordPageId } from "../../project/lib/use-record-page";
import { levelOfPageId, levelPageId, type Level } from "../level";
import { NO_SELECTION, useLevelStore, type Selection } from "../level-store";
import { usePeriods } from "../periods";
import { treeCounts, treeLocations } from "./tree-queries";
import { useLastReady } from "./use-last-ready";
import { RecordSearchBox, RecordSearchResults } from "./record-search";
import { ShownScenarioNote } from "../scenarios/shown-scenario-note";
import {
  RecordTreeSkeletonHeader,
  RecordTreeSkeletonRows,
  TreePlaceholderRow,
} from "./record-tree-skeleton";
import { TreeToggle } from "./tree-toggle";
import { activateTreeRow } from "./tree-actions";
import {
  isMarkedRow,
  revealStep,
  shownRowOf,
  type EntityPlace,
  type RevealStep,
} from "./tree-reveal";
import { loadEntityPlace } from "../scenarios/change-sql";
import { NO_COUNTRIES, useLocationCountries } from "../map-graph/map-graph-data";

// The record's tree beside its pages (Build and Inspect): Entities › type ›
// carrier › entity, and Locations › (country ›) location › bus › entity, built by
// tree-nodes.ts, with the "Showing" line and search. Every row is a level:
// a click (or Enter) opens it, clears the map's location selection and
// unfolds the row; the chevron folds. The open level's row stays marked, and
// so does each location selected on the map. Counts and lists are of the entities
// active in the shown investment period.

const ICON: Record<Exclude<TreeNodeKind, "category" | "placeholder" | "more">, typeof LuBoxes> = {
  ctype: LuBoxes,
  carrier: LuTag,
  country: LuFlag,
  location: LuMapPin,
  bus: LuCircleDot,
  entity: LuCircleDot,
};

// react-arborist indents from 0; rows start 12px in, like the other sidebar lists.
const BASE_LEFT_PADDING = 12;
const INITIAL_OPEN_STATE = { entities: true, locations: false };

/** Opens a level on the current tab, in place of the map's selection. */
function useOpenLevel() {
  const openRecordPage = useOpenRecordPage();
  const setSelection = useLevelStore((s) => s.setSelection);
  return useCallback(
    (level: Level, selection: Selection = NO_SELECTION) => {
      setSelection(selection);
      openRecordPage(levelPageId(level));
    },
    [openRecordPage, setSelection],
  );
}

function TreeRow({ node, style }: NodeRendererProps<TreeNode>) {
  const { kind, color, level, pill } = node.data;
  const openLevel = useOpenLevel();
  const openPageId = useOpenRecordPageId();
  const selectedLocations = useLevelStore((s) => s.selectedLocations);
  const selectedLines = useLevelStore((s) => s.selectedLines);
  const paddingLeft = (style.paddingLeft as number) + BASE_LEFT_PADDING;

  if (kind === "placeholder")
    return <TreePlaceholderRow node={node.data} style={style} paddingLeft={paddingLeft} />;

  const open = level ? () => openLevel(level, node.data.selection) : null;
  // "n more in the table": opens the level whose table lists them all.
  if (kind === "more") {
    return (
      <div
        title={node.data.title}
        style={{ ...style, paddingLeft: paddingLeft + 20 }}
        onClick={() => open?.()}
        className="text-surface-500 hover:bg-surface-700/60 hover:text-surface-300 flex h-full cursor-pointer items-center pr-2 text-[11px]"
      >
        {node.data.name}
      </div>
    );
  }

  const isCategory = kind === "category";
  const Icon = isCategory ? (node.isOpen ? LuFolderOpen : LuFolder) : ICON[kind];
  const isMarked = isMarkedRow(node.data, openPageId, {
    locations: selectedLocations,
    lines: selectedLines,
  });
  return (
    <div
      title={node.data.title}
      style={{ ...style, paddingLeft }}
      data-tour={kind === "ctype" && node.data.name === "Generator" ? "tree-generator" : undefined}
      onClick={() => activateTreeRow(node, open)}
      className={`group flex h-full cursor-pointer items-center gap-1 pr-2 text-[12px] ${isMarked ? "bg-accent-600/25 text-surface-50" : node.isFocused ? "bg-surface-700/40 text-surface-100" : "text-surface-200 hover:bg-surface-700/60"}`}
    >
      <TreeToggle node={node} />
      {color ? (
        <span
          className="h-2.5 w-2.5 shrink-0 rounded-full border border-black/20"
          style={{ backgroundColor: color }}
        />
      ) : (
        <Icon
          size={13}
          className={`shrink-0 ${isCategory ? "text-surface-300" : isMarked ? "text-surface-50" : "text-accent-400"}`}
        />
      )}
      <span
        className={
          isCategory
            ? "text-surface-300 ml-0.5 min-w-0 flex-1 truncate text-[11px] font-semibold tracking-wide uppercase"
            : "ml-0.5 min-w-0 flex-1 truncate"
        }
      >
        {node.data.name}
      </span>
      {pill && (
        <span
          title={`Region ${pill}`}
          className={`max-w-20 shrink-0 truncate rounded-full border px-1.5 text-[10px] leading-4 ${isMarked ? "border-surface-300 text-surface-50" : "border-surface-600 text-surface-400"}`}
        >
          {pill}
        </span>
      )}
      {node.data.detail && (
        <span
          className={`ml-auto shrink-0 text-[10px] tabular-nums ${isMarked ? "text-surface-50" : "text-surface-500"}`}
        >
          {node.data.detail}
        </span>
      )}
    </div>
  );
}

// Rows shrink to the panel and truncate, instead of react-arborist's
// max-content width that scrolls the panel sideways.
function TruncatingRow({ node, attrs, innerRef, children }: RowRendererProps<TreeNode>) {
  return (
    <div
      {...attrs}
      ref={innerRef}
      style={{ ...attrs.style, minWidth: 0 }}
      onFocus={(event) => event.stopPropagation()}
      onClick={node.handleClick}
    >
      {children}
    </div>
  );
}

interface RevealTree {
  treeRef: RefObject<TreeApi<TreeNode> | null>;
  treeData: TreeNode[] | null;
  loaded: Record<string, TreeNode[]>;
  height: number;
  ensureLoaded: (id: string) => void;
}

/**
 * Unfolds the tree to the level of `pageId` and scrolls its row into view;
 * undefined is nothing to show. Once per level, so later loads don't reopen
 * folders closed since; only folders on the way are opened, none closed. An
 * entity waits for its type and carrier (the same read as the change
 * dialogs'), then for its folder's list; a bus for its location's buses.
 * A new `request` shows the row again.
 */
function useRevealRow(
  pageId: string | null | undefined,
  { treeRef, treeData, loaded, height, ensureLoaded }: RevealTree,
  request: object | null = null,
) {
  const level = pageId === undefined ? null : levelOfPageId(pageId);
  const placeEntity = level?.kind === "entity" ? level.entity : null;
  const placeData = useShownData(
    "change-entity-place",
    placeEntity === null ? null : [placeEntity],
    (handle) => loadEntityPlace(handle, placeEntity!),
  );
  const place: EntityPlace | null | undefined =
    placeData.status === "ready" ? placeData.data : placeData.status === "error" ? null : undefined;
  const revealed = useRef<string | null | undefined>(undefined);
  const answered = useRef<object | null>(null);
  useEffect(() => {
    const api = treeRef.current;
    if (pageId === undefined || answered.current !== request) revealed.current = undefined;
    answered.current = request;
    if (pageId === undefined || !api || !treeData || revealed.current === pageId) return;
    const shown = shownRowOf(api.visibleNodes, pageId);
    const step: RevealStep = shown
      ? { kind: "reveal", id: shown }
      : revealStep(levelOfPageId(pageId), treeData, loaded, place);
    if (step.kind === "wait") return;
    if (step.kind === "load") {
      // Its children arrive with a new treeData, which runs this again.
      ensureLoaded(step.id);
      return;
    }
    revealed.current = pageId;
    if (step.kind !== "reveal") return;
    api.openParents(step.id);
    void api.scrollTo(step.id);
  }, [ensureLoaded, height, loaded, pageId, place, request, treeData, treeRef]);
}

/** The page id of what the tree reveals for the map's selection: its first location, else its first line; undefined for none. */
function useSelectionPageId(): string | undefined {
  const location = useLevelStore((s) => s.selectedLocations[0]);
  const line = useLevelStore((s) => s.selectedLines[0]);
  if (location !== undefined) return levelPageId({ kind: "location", location }) ?? undefined;
  if (line !== undefined) return levelPageId({ kind: "entity", entity: line }) ?? undefined;
  return undefined;
}

function orNone(id: string, children: TreeNode[]): TreeNode[] {
  return children.length > 0
    ? children
    : [{ id: `${id}/empty`, name: "None", kind: "placeholder" }];
}

export function RecordTree() {
  const { periods, period, awaitingRun } = usePeriods();
  if (awaitingRun)
    return <div className="text-surface-400 px-3 py-2 text-[12px]">No run selected</div>;
  if (periods.length > 0 && period === null) return <ShownScenarioNote />;
  return <PeriodTree period={period} />;
}

function PeriodTree({ period }: { period: string | null }) {
  const record = useProjectStore((s) => s.record);
  const recordStatus = useProjectStore((s) => s.recordStatus);
  const reconnect = useProjectStore((s) => s.reconnect);
  const args = period === null ? null : [period];
  const countState = useShownData("tree-counts", args, (handle) => treeCounts(handle, period!), {
    keepPreviousData: false,
  });
  const locationState = useShownData(
    "tree-locations",
    args,
    (handle) => treeLocations(handle, period!),
    {
      keepPreviousData: false,
    },
  );
  const counts = useLastReady(countState);
  const locations = useLastReady(locationState);
  const failure = [countState, locationState].find((state) => state.status === "error");
  const countries = useLastReady(useLocationCountries()) ?? NO_COUNTRIES;
  const [containerRef, size] = useElementSize<HTMLDivElement>();
  const [loaded, setLoaded] = useState<Record<string, TreeNode[]>>({});
  const [search, setSearch] = useState("");
  const treeRef = useRef<TreeApi<TreeNode> | null>(null);
  const openLevel = useOpenLevel();
  const { handle } = useShownHandle();
  // Folders asked for: loaded, loading, or waiting out a scenario switch.
  const wanted = useRef(new Set<string>());
  const loading = useRef(new Set<string>());

  const treeData = useMemo(
    () =>
      record && counts && locations
        ? buildTree(record, counts, locations, loaded, countries)
        : null,
    [counts, countries, loaded, locations, record],
  );
  // A location's buses are found in the tree as built, loaded lists included.
  const treeDataRef = useRef(treeData);
  treeDataRef.current = treeData;

  // One folder's children in the shown handle and period: from the cache
  // at once if read before, else read. Until then the folder shows what it
  // had, or skeleton rows. During a switch (no handle) it waits; the
  // switch's end loads it.
  const fetchChildren = useCallback(
    (id: string, force: boolean) => {
      wanted.current.add(id);
      const key = `${handle?.project}\n${handle?.prefix}\n${period}\n${id}`;
      if (
        !record ||
        !handle ||
        period === null ||
        (!force && loaded[id]) ||
        loading.current.has(key)
      )
        return;
      const lazy = findTreeNode(treeDataRef.current ?? [], id)?.lazy;
      if (!lazy) return;
      const { cached, read } = readShown("tree-children", handle, [id, period], (handle) =>
        loadChildren(handle, lazy, id, record, period),
      );
      if (cached) {
        setLoaded((current) => ({ ...current, [id]: orNone(id, cached) }));
        return;
      }
      loading.current.add(key);
      read()
        .then((children) => setLoaded((current) => ({ ...current, [id]: orNone(id, children) })))
        .catch((error: unknown) => {
          if (isDropped(error)) return;
          console.error("Failed to load tree children", error);
          setLoaded((current) => ({
            ...current,
            [id]: [{ id: `${id}/error`, name: "Failed to load", kind: "placeholder" }],
          }));
        })
        .finally(() => loading.current.delete(key));
    },
    [handle, loaded, period, record],
  );
  const ensureLoaded = useCallback((id: string) => fetchChildren(id, false), [fetchChildren]);

  // Another scenario or period shown: every folder asked for, read again.
  // The previous lists stay until each arrives.
  useEffect(() => {
    for (const id of wanted.current) fetchChildren(id, true);
    // Only when the handle or period changes.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [handle, period]);

  // The open level's row is unfolded to and scrolled into view, whether
  // it was picked here, in search, in the table or on the map; so is the
  // map selection's first location or line. A row asked for by name (a
  // guided tour's) takes the open level's place until another level opens.
  const revealTree = { treeRef, treeData, loaded, height: size.height, ensureLoaded };
  const openPageId = useOpenRecordPageId();
  const selectionPageId = useSelectionPageId();
  const treeTarget = useLevelStore((s) => s.treeTarget);
  useRevealRow(treeTarget ? treeTarget.pageId : openPageId, revealTree, treeTarget);
  useRevealRow(selectionPageId, revealTree);

  return (
    <div className="flex h-full flex-col overflow-hidden">
      {/* The server opens a record on its first use, which can take a while. */}
      {!treeData && !failure && recordStatus !== "error" && <RecordTreeSkeletonHeader />}
      <ShownScenarioNote />
      {treeData && (
        <RecordSearchBox
          term={search}
          onChange={setSearch}
          placeholder="Find an entity, carrier or location"
        />
      )}
      <div
        ref={containerRef}
        className="relative min-h-0 flex-1 overflow-hidden py-1"
        // Enter opens the focused row, as a click does (the tree's arrow keys fold).
        onKeyDown={(event) => {
          const node = treeRef.current?.focusedNode;
          if (event.key !== "Enter" || !node || node.data.kind === "placeholder") return;
          event.preventDefault();
          const { level } = node.data;
          if (node.data.kind === "more") {
            if (level) openLevel(level);
            return;
          }
          activateTreeRow(node, level ? () => openLevel(level, node.data.selection) : null);
        }}
      >
        {/* Over the tree rather than instead of it, so the tree keeps its
            open folders for when the search clears. */}
        {treeData && search.trim() && period !== null && (
          <div
            className="bg-surface-800 absolute inset-0 z-10"
            onKeyDown={(event) => event.stopPropagation()}
          >
            <RecordSearchResults term={search} period={period} />
          </div>
        )}
        {!treeData ? (
          failure || recordStatus === "error" ? (
            <div
              role="alert"
              className="text-surface-400 flex h-full items-center justify-center px-4 text-center text-[12px]"
            >
              <span className="min-w-0 break-words">
                {failure
                  ? "Could not load the tree. " + failure.error
                  : "Can't reach the datarecord session."}{" "}
                <button
                  type="button"
                  onClick={failure ? failure.retry : reconnect}
                  className="text-accent-400 cursor-pointer font-medium hover:underline"
                >
                  Retry
                </button>
              </span>
            </div>
          ) : (
            <RecordTreeSkeletonRows />
          )
        ) : (
          size.height > 0 && (
            <Tree<TreeNode>
              ref={treeRef}
              data={treeData}
              openByDefault={false}
              initialOpenState={INITIAL_OPEN_STATE}
              width={size.width}
              height={size.height}
              rowHeight={24}
              indent={16}
              disableDrag
              disableDrop
              disableEdit
              renderRow={TruncatingRow}
              onToggle={ensureLoaded}
            >
              {TreeRow}
            </Tree>
          )
        )}
      </div>
    </div>
  );
}
