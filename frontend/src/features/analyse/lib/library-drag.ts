// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { useSyncExternalStore } from "react";
import { LIBRARY_FOLDERS, itemOfSaved, libraryItem, type SavedElement } from "./element-library";
import type { ElementSetItem } from "./element-sets";

const LIBRARY_DRAG_TYPE = "application/x-manta-library";

/** A library element held in a drag: a built-in entry, or one the user saved. */
export type LibraryRef = { source: "library" | "saved"; id: string };

export function startLibraryDrag(event: React.DragEvent, ref: LibraryRef) {
  event.dataTransfer.effectAllowed = "copy";
  event.dataTransfer.setData(LIBRARY_DRAG_TYPE, JSON.stringify(ref));
  setLibraryDragging(true);
}

/** True while the drag holds a library element; its payload can't be read before the drop. */
export function isLibraryDrag(data: DataTransfer): boolean {
  return data.types.includes(LIBRARY_DRAG_TYPE);
}

export function libraryRefOf(data: DataTransfer): LibraryRef | null {
  try {
    const ref = JSON.parse(data.getData(LIBRARY_DRAG_TYPE)) as LibraryRef;
    return ref && typeof ref.id === "string" ? ref : null;
  } catch {
    return null;
  }
}

/** A new element for what was dragged, or null when it is no longer in the library. */
export function itemOfLibraryRef(
  ref: LibraryRef,
  myElements: SavedElement[],
): ElementSetItem | null {
  if (ref.source === "saved") {
    const saved = myElements.find((element) => element.id === ref.id);
    return saved ? itemOfSaved(saved) : null;
  }
  const entry = LIBRARY_FOLDERS.flatMap((folder) => folder.entries).find((e) => e.id === ref.id);
  return entry ? libraryItem(entry) : null;
}

let isDragging = false;
const listeners = new Set<() => void>();

export function setLibraryDragging(next: boolean) {
  if (isDragging === next) return;
  isDragging = next;
  for (const listener of listeners) listener();
}

/** Whether a library element is being dragged, so the dashboard can show where it may land. */
export function useLibraryDragging(): boolean {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => isDragging,
  );
}
