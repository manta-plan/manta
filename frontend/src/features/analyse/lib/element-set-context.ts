// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { createContext, useContext, useEffect, type RefObject } from "react";
import type { RefField } from "./run-refs";
import type { ElementSetItem } from "./element-sets";

// What an element card needs from the dashboard to offer its own actions: the
// item it renders and how to rebuild it as a custom element.
export interface ElementRunsValue {
  /** What the element's tab and dashboard give it. */
  inherited: { result: string | null; comparison: string | null };
  /** True when the page's header names the run the element draws (see `isNamedByPage`). */
  isNamedByPage: boolean;
  canCompare: boolean;
  onChange: (field: RefField, value: string | null | undefined) => void;
  /** Set on a frozen dashboard, where the runs are read-only labels instead of pickers. */
  labelOf?: (ref: string) => string;
}

export interface ElementItemContextValue {
  item: ElementSetItem;
  /** True on a frozen dashboard: an element keeps its controls that only look at data and drops the ones that change the layout, runs or its own settings. */
  isFrozen?: boolean;
  /** The run pickers of the element's header; absent for elements that draw no result. */
  runs?: ElementRunsValue;
  /** The element's name, for saving it to My elements. */
  title?: string;
  /** For built-ins a custom element can rebuild: replaces it with that copy, open for editing. */
  onEditCopy?: () => void;
}

export const ElementItemContext = createContext<ElementItemContextValue | null>(null);

export function useElementItem() {
  return useContext(ElementItemContext);
}

// The dashboard's data drawer: which element it shows, and the element
// that element renders its table into, so the table stays live.
export interface ElementDataDrawerValue {
  openItemId: string | null;
  target: HTMLElement | null;
  toggle: (itemId: string) => void;
  close: () => void;
}

export const ElementDataDrawerContext = createContext<ElementDataDrawerValue | null>(null);

/** The data drawer as the current element sees it; null outside a dashboard. */
export function useElementDataDrawer() {
  const drawer = useContext(ElementDataDrawerContext);
  const elementItem = useContext(ElementItemContext);
  if (!drawer || !elementItem) return null;
  const itemId = elementItem.item.id;
  return {
    isOpen: drawer.openItemId === itemId,
    target: drawer.target,
    toggle: () => drawer.toggle(itemId),
    close: drawer.close,
  };
}

// Keeps the element whose data is open in sight above the drawer.
export function useScrollIntoViewWhen(ref: RefObject<HTMLElement | null>, isActive: boolean) {
  useEffect(() => {
    if (isActive) ref.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [ref, isActive]);
}
