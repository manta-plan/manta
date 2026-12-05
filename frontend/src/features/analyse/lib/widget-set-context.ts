// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { createContext, useContext, useEffect, type RefObject } from "react";
import type { RefField } from "./run-refs";
import type { WidgetSetItem } from "./widget-sets";

// What a widget card needs from the dashboard to offer its own actions: the
// item it renders and how to rebuild it as a custom widget.
export interface WidgetRunsValue {
  /** What the widget's tab and dashboard give it. */
  inherited: { result: string | null; comparison: string | null };
  canCompare: boolean;
  onChange: (field: RefField, value: string | null | undefined) => void;
  /** Set on a frozen dashboard, where the runs are read-only labels instead of pickers. */
  labelOf?: (ref: string) => string;
}

export interface WidgetItemContextValue {
  item: WidgetSetItem;
  /** True on a frozen dashboard: a widget keeps its controls that only look at data and drops the ones that change the layout, runs or its own settings. */
  isFrozen?: boolean;
  /** The run pickers of the widget's header; absent for widgets that draw no result. */
  runs?: WidgetRunsValue;
  /** The widget's name, for saving it to My widgets. */
  title?: string;
  /** For built-ins a custom widget can rebuild: replaces it with that copy, open for editing. */
  onEditCopy?: () => void;
}

export const WidgetItemContext = createContext<WidgetItemContextValue | null>(null);

export function useWidgetItem() {
  return useContext(WidgetItemContext);
}

// The dashboard's data drawer: which widget it shows, and the element
// that widget renders its table into, so the table stays live.
export interface WidgetDataDrawerValue {
  openItemId: string | null;
  target: HTMLElement | null;
  toggle: (itemId: string) => void;
  close: () => void;
}

export const WidgetDataDrawerContext = createContext<WidgetDataDrawerValue | null>(null);

/** The data drawer as the current widget sees it; null outside a dashboard. */
export function useWidgetDataDrawer() {
  const drawer = useContext(WidgetDataDrawerContext);
  const widgetItem = useContext(WidgetItemContext);
  if (!drawer || !widgetItem) return null;
  const itemId = widgetItem.item.id;
  return {
    isOpen: drawer.openItemId === itemId,
    target: drawer.target,
    toggle: () => drawer.toggle(itemId),
    close: drawer.close,
  };
}

// Keeps the widget whose data is open in sight above the drawer.
export function useScrollIntoViewWhen(ref: RefObject<HTMLElement | null>, isActive: boolean) {
  useEffect(() => {
    if (isActive) ref.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [ref, isActive]);
}
