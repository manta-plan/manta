// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import {
  useRef,
  useState,
  type CSSProperties,
  type DragEvent,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
} from "react";
import { LuArrowDown, LuArrowUp, LuCornerDownLeft, LuPlus, LuX } from "react-icons/lu";
import { RxDragHandleHorizontal } from "react-icons/rx";
import {
  GRID_COLUMNS,
  GRID_GAP_PX,
  HEIGHT_STEP_PX,
  MIN_COLUMNS,
  MIN_HEIGHT_PX,
  clampColumns,
  describeSize,
  itemColumns,
  itemHeight,
  nextWidth,
  snapHeight,
} from "../lib/dashboard-layout";
import {
  isLibraryDrag,
  libraryRefOf,
  useLibraryDragging,
  type LibraryRef,
} from "../lib/library-drag";
import { itemLabel } from "../lib/element-library";
import { ElementNearContext, useHasBeenNear } from "../lib/element-visibility";
import type { ElementSetItem, ItemLayout } from "../lib/element-sets";
import { InsertMenu } from "./insert-menu";

/** What a drag of an element needs from the page: which one is held, and where it may land. */
export interface ElementDrag {
  draggingId: string | null;
  onStart: (id: string) => void;
  onEnd: () => void;
  /** Drops the held element before `beforeId`, or last. */
  onDrop: (beforeId: string | null) => void;
  /** Drops an element from the library before `beforeId`, or last. */
  onDropLibrary: (ref: LibraryRef, beforeId: string | null) => void;
}

const NO_DRAG: ElementDrag = {
  draggingId: null,
  onStart: () => {},
  onEnd: () => {},
  onDrop: () => {},
  onDropLibrary: () => {},
};

// Literal class names, so Tailwind finds them.
const COLUMN_SPAN_CLASS: Record<number, string> = {
  2: "col-span-2",
  3: "col-span-3",
  4: "col-span-4",
  5: "col-span-5",
  6: "col-span-6",
  7: "col-span-7",
  8: "col-span-8",
  9: "col-span-9",
  10: "col-span-10",
  11: "col-span-11",
  12: "col-span-12",
};

const handleClassName =
  "bg-accent-500/0 hover:bg-accent-500/60 focus-visible:bg-accent-500/60 absolute z-10 outline-none transition-colors";

function ResizeHandles({
  item,
  cellRef,
  gridRef,
  onResize,
}: {
  item: ElementSetItem;
  cellRef: React.RefObject<HTMLDivElement | null>;
  gridRef: React.RefObject<HTMLDivElement | null>;
  onResize: (patch: ItemLayout) => void;
}) {
  const columns = itemColumns(item);
  const height = itemHeight(item);
  const label = describeSize(columns, height);

  const columnsAt = (clientX: number) => {
    const cell = cellRef.current;
    const grid = gridRef.current;
    if (!cell || !grid) return columns;
    const style = getComputedStyle(grid);
    const inner = grid.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
    const column = (inner - (GRID_COLUMNS - 1) * GRID_GAP_PX) / GRID_COLUMNS;
    return clampColumns(
      (clientX - cell.getBoundingClientRect().left + GRID_GAP_PX) / (column + GRID_GAP_PX),
    );
  };
  const heightAt = (clientY: number) =>
    snapHeight(clientY - (cellRef.current?.getBoundingClientRect().top ?? 0));

  const drag = (axes: { x: boolean; y: boolean }) => ({
    onPointerDown: (event: PointerEvent<HTMLDivElement>) => {
      event.preventDefault();
      event.currentTarget.setPointerCapture(event.pointerId);
    },
    onPointerMove: (event: PointerEvent<HTMLDivElement>) => {
      if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
      const patch: ItemLayout = {};
      if (axes.x) patch.cols = columnsAt(event.clientX);
      if (axes.y) patch.height = heightAt(event.clientY);
      onResize(patch);
    },
  });

  const keys = (axes: { x: boolean; y: boolean }) => (event: KeyboardEvent<HTMLDivElement>) => {
    const patch: ItemLayout = {};
    const measured = cellRef.current?.offsetHeight ?? 0;
    if (axes.x && event.key === "ArrowRight") patch.cols = clampColumns(columns + 1);
    else if (axes.x && event.key === "ArrowLeft") patch.cols = clampColumns(columns - 1);
    else if (axes.y && event.key === "ArrowDown")
      patch.height = snapHeight((height ?? measured) + HEIGHT_STEP_PX);
    else if (axes.y && event.key === "ArrowUp")
      patch.height = snapHeight((height ?? measured) - HEIGHT_STEP_PX);
    else if (axes.y && event.key === "Home") patch.height = null;
    else if (axes.x && event.key === "End") patch.cols = GRID_COLUMNS;
    else return;
    event.preventDefault();
    onResize(patch);
  };

  return (
    <>
      <div
        role="slider"
        tabIndex={0}
        aria-label={`Width of ${itemLabel(item)}`}
        aria-orientation="horizontal"
        aria-valuemin={MIN_COLUMNS}
        aria-valuemax={GRID_COLUMNS}
        aria-valuenow={columns}
        aria-valuetext={label}
        onKeyDown={keys({ x: true, y: false })}
        {...drag({ x: true, y: false })}
        className={`${handleClassName} top-3 -right-1.5 bottom-3 w-2 cursor-col-resize touch-none`}
      />
      <div
        role="slider"
        tabIndex={0}
        aria-label={`Height of ${itemLabel(item)}`}
        aria-orientation="vertical"
        aria-valuemin={MIN_HEIGHT_PX}
        aria-valuenow={height ?? undefined}
        aria-valuetext={label}
        onKeyDown={keys({ x: false, y: true })}
        {...drag({ x: false, y: true })}
        className={`${handleClassName} right-3 -bottom-1.5 left-3 h-2 cursor-row-resize touch-none`}
      />
      <div
        role="slider"
        tabIndex={0}
        aria-label={`Size of ${itemLabel(item)}`}
        aria-valuemin={MIN_COLUMNS}
        aria-valuemax={GRID_COLUMNS}
        aria-valuenow={columns}
        aria-valuetext={label}
        onKeyDown={keys({ x: true, y: true })}
        {...drag({ x: true, y: true })}
        className={`${handleClassName} border-accent-500 -right-1.5 -bottom-1.5 h-3.5 w-3.5 cursor-nwse-resize touch-none rounded-sm border-r-2 border-b-2`}
      />
    </>
  );
}

const controlClassName =
  "border-surface-600 bg-surface-800 text-surface-300 hover:border-accent-500 hover:text-surface-50 focus-visible:border-accent-500 flex h-6 items-center justify-center rounded border px-1.5 text-[11px] font-medium outline-none";

function GridCell({
  item,
  isEditing,
  gridRef,
  children,
  onResize,
  onRemove,
  onMove,
  isFirst,
  isLast,
  onInsert,
  onChooseFromLibrary,
  isInsertTarget,
  drag,
  isDeferred,
}: {
  item: ElementSetItem;
  isEditing: boolean;
  gridRef: React.RefObject<HTMLDivElement | null>;
  children: ReactNode;
  onResize: (patch: ItemLayout) => void;
  onRemove: () => void;
  onMove: (step: -1 | 1) => void;
  isFirst: boolean;
  isLast: boolean;
  onInsert: (added: ElementSetItem) => void;
  onChooseFromLibrary: () => void;
  isInsertTarget: boolean;
  drag: ElementDrag;
  /** Whether the cell's element waits to ask for its data until the cell is near the screen. */
  isDeferred: boolean;
}) {
  const cellRef = useRef<HTMLDivElement>(null);
  const isNear = useHasBeenNear(cellRef, isDeferred);
  const [isOver, setOver] = useState(false);
  const accepts = (data: DataTransfer) =>
    isLibraryDrag(data) || (drag.draggingId !== null && drag.draggingId !== item.id);
  const columns = itemColumns(item);
  const height = itemHeight(item);
  const label = itemLabel(item);
  return (
    <div
      ref={cellRef}
      role="listitem"
      data-item-id={item.id}
      onDragOver={
        isEditing
          ? (event: DragEvent) => {
              if (!accepts(event.dataTransfer)) return;
              event.preventDefault();
              event.dataTransfer.dropEffect = isLibraryDrag(event.dataTransfer) ? "copy" : "move";
              setOver(true);
            }
          : undefined
      }
      onDragLeave={isEditing ? () => setOver(false) : undefined}
      onDrop={
        isEditing
          ? (event: DragEvent) => {
              if (!accepts(event.dataTransfer)) return;
              event.preventDefault();
              setOver(false);
              dropOn(event.dataTransfer, drag, item.id);
            }
          : undefined
      }
      style={height === null ? undefined : ({ "--cell-height": `${height}px` } as CSSProperties)}
      className={`relative min-w-0 break-inside-avoid ${COLUMN_SPAN_CLASS[columns]} has-[[data-editing]]:col-span-full @max-[56rem]/built-in:col-span-full ${height === null ? "" : "h-[var(--cell-height)] has-[[data-editing]]:h-auto"} ${
        isEditing
          ? `outline-1 outline-offset-2 outline-dashed ${isInsertTarget || isOver ? "outline-accent-500" : "outline-surface-500"}`
          : ""
      } ${item.startRow ? "col-start-1" : ""} ${drag.draggingId === item.id ? "opacity-40" : ""}`}
    >
      <ElementNearContext.Provider value={isNear}>{children}</ElementNearContext.Provider>
      {isEditing && (
        <>
          <button
            type="button"
            draggable
            onDragStart={(event) => {
              event.dataTransfer.effectAllowed = "move";
              event.dataTransfer.setData("text/plain", label);
              if (cellRef.current) event.dataTransfer.setDragImage(cellRef.current, 16, 16);
              drag.onStart(item.id);
            }}
            onDragEnd={drag.onEnd}
            aria-label={`Drag ${label}. Use the move buttons from the keyboard`}
            title="Drag to move, onto a tab to move it there"
            className="text-surface-400 hover:text-accent-300 focus-visible:text-accent-300 absolute top-0 left-[3px] z-20 flex h-4 cursor-grab items-center justify-center rounded-br outline-none active:cursor-grabbing"
          >
            <RxDragHandleHorizontal size={14} />
          </button>
          <InsertMenu
            title={`Insert before “${label}”`}
            onAdd={onInsert}
            onChooseFromLibrary={onChooseFromLibrary}
            trigger={
              <button
                type="button"
                aria-label={`Insert before “${label}”`}
                title={`Insert before “${label}”`}
                className="border-surface-600 bg-surface-800 text-surface-400 hover:border-accent-500 hover:text-accent-300 focus-visible:border-accent-500 absolute -top-2 left-1/2 z-20 flex h-4 w-7 -translate-x-1/2 items-center justify-center rounded border outline-none"
              >
                <LuPlus size={11} />
              </button>
            }
          />
          <div className="absolute top-1.5 right-1.5 z-20 flex items-center gap-1">
            <button
              type="button"
              disabled={isFirst}
              onClick={() => onMove(-1)}
              aria-label={`Move ${label} earlier`}
              title="Move earlier"
              className={`${controlClassName} disabled:hover:border-surface-600 disabled:hover:text-surface-300 w-6 px-0 disabled:opacity-40`}
            >
              <LuArrowUp size={13} />
            </button>
            <button
              type="button"
              disabled={isLast}
              onClick={() => onMove(1)}
              aria-label={`Move ${label} later`}
              title="Move later"
              className={`${controlClassName} disabled:hover:border-surface-600 disabled:hover:text-surface-300 w-6 px-0 disabled:opacity-40`}
            >
              <LuArrowDown size={13} />
            </button>
            <button
              type="button"
              onClick={() => onResize({ cols: nextWidth(columns) })}
              aria-label={`Width of ${label}: ${columns} of ${GRID_COLUMNS} columns. Change width`}
              title="Change width"
              className={controlClassName}
            >
              {columns}/{GRID_COLUMNS}
            </button>
            <button
              type="button"
              onClick={onRemove}
              aria-label={`Remove ${label}`}
              title="Remove element"
              className={`${controlClassName} hover:border-danger-500 hover:text-danger-400 w-6 px-0`}
            >
              <LuX size={13} />
            </button>
          </div>
          {(!isFirst || item.startRow) && (
            <button
              type="button"
              onClick={() => onResize({ startRow: !item.startRow })}
              aria-label={`Start a new row with ${label}`}
              aria-pressed={!!item.startRow}
              title={item.startRow ? "Remove row break" : "Start a new row"}
              className={`${controlClassName} aria-pressed:border-accent-500 aria-pressed:text-accent-300 absolute bottom-1.5 left-1.5 z-20 gap-1`}
            >
              <LuCornerDownLeft size={13} />
              New row
            </button>
          )}
          <ResizeHandles item={item} cellRef={cellRef} gridRef={gridRef} onResize={onResize} />
        </>
      )}
    </div>
  );
}

// A drop of a library element or of an element on the page, before `beforeId` or last.
function dropOn(data: DataTransfer, drag: ElementDrag, beforeId: string | null) {
  const ref = isLibraryDrag(data) ? libraryRefOf(data) : null;
  if (ref) drag.onDropLibrary(ref, beforeId);
  else drag.onDrop(beforeId);
}

// After the last element, where a dragged one is dropped to go last.
function EndDropZone({ onDrop }: { onDrop: (data: DataTransfer) => void }) {
  const [isOver, setOver] = useState(false);
  return (
    <div
      onDragOver={(event) => {
        event.preventDefault();
        event.dataTransfer.dropEffect = isLibraryDrag(event.dataTransfer) ? "copy" : "move";
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(event) => {
        event.preventDefault();
        setOver(false);
        onDrop(event.dataTransfer);
      }}
      className={`text-surface-400 col-span-full flex h-10 items-center justify-center rounded border border-dashed text-[11px] ${isOver ? "border-accent-500 text-accent-300" : "border-surface-600"}`}
    >
      Drop here to place last
    </div>
  );
}

/** A tab's elements on a 12-column grid, flowing in order. In edit mode each one carries its layout controls. */
export function DashboardGrid({
  items,
  isEditing,
  insertBeforeId,
  renderItem,
  onResize,
  onRemove,
  onMove,
  onInsert,
  onChooseFromLibrary,
  drag = NO_DRAG,
  deferOffscreen = false,
  children,
}: {
  items: ElementSetItem[];
  isEditing: boolean;
  insertBeforeId: string | null;
  renderItem: (item: ElementSetItem) => ReactNode;
  onResize: (id: string, patch: ItemLayout) => void;
  onRemove: (id: string) => void;
  onMove: (id: string, step: -1 | 1) => void;
  onInsert: (beforeId: string, item: ElementSetItem) => void;
  onChooseFromLibrary: (beforeId: string) => void;
  drag?: ElementDrag;
  /** Whether an element asks for its data only once its cell is near the screen: for a grid on the page, not one that is printed. */
  deferOffscreen?: boolean;
  children?: ReactNode;
}) {
  const gridRef = useRef<HTMLDivElement>(null);
  const isLibraryDragging = useLibraryDragging();
  const groupedCount = isEditing ? 0 : fullFilterRows(items);
  const cells = items.map((item, index) => (
    <GridCell
      key={item.id}
      isFirst={index === 0}
      isLast={index === items.length - 1}
      onMove={(step) => onMove(item.id, step)}
      item={item}
      isEditing={isEditing}
      gridRef={gridRef}
      isInsertTarget={insertBeforeId === item.id}
      drag={drag}
      isDeferred={deferOffscreen}
      onResize={(patch) => onResize(item.id, patch)}
      onRemove={() => onRemove(item.id)}
      onInsert={(added) => onInsert(item.id, added)}
      onChooseFromLibrary={() => onChooseFromLibrary(item.id)}
    >
      {renderItem(item)}
    </GridCell>
  ));
  return (
    <div
      ref={gridRef}
      role="list"
      aria-label="Elements"
      style={{ gap: GRID_GAP_PX }}
      className="grid shrink-0 grid-cols-12 content-start p-4"
    >
      {groupedCount > 0 && (
        <div
          className="bg-surface-900 sticky top-0 z-20 col-span-full grid max-h-[35vh] grid-cols-12 overflow-y-auto print:max-h-none print:overflow-visible"
          style={{ gap: GRID_GAP_PX }}
        >
          {cells.slice(0, groupedCount)}
        </div>
      )}
      {cells.slice(groupedCount)}
      {isEditing && (drag.draggingId !== null || isLibraryDragging) && (
        <EndDropZone onDrop={(data) => dropOn(data, drag, null)} />
      )}
      {children}
    </div>
  );
}

function fullFilterRows(items: ElementSetItem[]) {
  let columns = 0;
  let count = 0;
  for (const [index, item] of items.entries()) {
    if (item.kind !== "filter") break;
    const width = itemColumns(item);
    columns += width;
    if (columns > GRID_COLUMNS) break;
    if (columns === GRID_COLUMNS) {
      count = index + 1;
      columns = 0;
    }
  }
  return count;
}
