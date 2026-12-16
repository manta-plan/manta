// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { createContext, useContext, useEffect, useState, type RefObject } from "react";

/**
 * Whether the element that reads a query has come near the screen. An element that has not asks
 * for nothing yet, as the session answers one query at a time and a tab holds dozens. Outside a
 * grid that defers its cells, an element counts as near.
 */
export const ElementNearContext = createContext(true);

export function useIsElementNear(): boolean {
  return useContext(ElementNearContext);
}

/** How far outside its scrolling area a cell still counts as near, so its data is there as it scrolls in. */
const NEAR_MARGIN_PX = 400;

/** The nearest ancestor that scrolls, or null when the page itself does. */
function scrollParent(element: HTMLElement): HTMLElement | null {
  for (let parent = element.parentElement; parent; parent = parent.parentElement) {
    if (/auto|scroll/.test(getComputedStyle(parent).overflowY)) return parent;
  }
  return null;
}

/**
 * Whether the cell has been within NEAR_MARGIN_PX of its scrolling area yet. It stays true once it
 * has, so scrolling away does not take back what the cell asked for. Always true when `isDeferred`
 * is false, or where the browser cannot observe intersections.
 */
export function useHasBeenNear(ref: RefObject<HTMLElement | null>, isDeferred: boolean): boolean {
  const [hasBeenNear, setHasBeenNear] = useState(false);
  const canObserve = isDeferred && typeof IntersectionObserver !== "undefined";
  useEffect(() => {
    const element = ref.current;
    if (!canObserve || hasBeenNear || !element) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) setHasBeenNear(true);
      },
      { root: scrollParent(element), rootMargin: `${NEAR_MARGIN_PX}px 0px` },
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, [ref, canObserve, hasBeenNear]);
  return !canObserve || hasBeenNear;
}
