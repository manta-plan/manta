// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { BUILT_IN_ELEMENT_SPECS } from "./built-in-element-specs";
import { DIFFERENCE_ELEMENT_ID } from "./difference-options";
import { newCustomItem, presetItem, type CustomItem, type ElementSetItem } from "./element-sets";

export interface LibraryEntry {
  id: string;
  title: string;
  hint: string;
  /** The built-in element this entry adds; absent while the element is still to be built. */
  elementId?: string;
}

export interface LibraryFolder {
  id: string;
  name: string;
  entries: LibraryEntry[];
}

export const LIBRARY_FOLDERS: LibraryFolder[] = [
  {
    id: "capacity-and-energy",
    name: "Capacity and energy",
    entries: [
      {
        id: "installed-capacity",
        title: "Installed capacity by carrier",
        hint: "Stacked bars, per period",
        elementId: "installed-capacity",
      },
      {
        id: "generator-supply",
        title: "Generator supply by carrier",
        hint: "Energy supplied, per period",
        elementId: "generator-supply",
      },
      {
        id: "energy-capacity",
        title: "Storage energy capacity",
        hint: "Energy storage, per period",
        elementId: "energy-capacity",
      },
    ],
  },
  {
    id: "operation",
    name: "Operation",
    entries: [
      {
        id: "dispatch-stack",
        title: "Dispatch, one week",
        hint: "Hourly dispatch stack",
        elementId: "dispatch-stack",
      },
    ],
  },
  {
    id: "costs-and-emissions",
    name: "Costs and emissions",
    entries: [
      {
        id: "total-cost",
        title: "Headline figures",
        hint: "Total cost as one number",
        elementId: "total-cost",
      },
      {
        id: "cost-by-component",
        title: "System cost breakdown",
        hint: "Capex and opex",
        elementId: "cost-by-component",
      },
    ],
  },
  {
    id: "comparison",
    name: "Comparison",
    entries: [
      {
        id: "run-difference",
        title: "Difference between runs",
        hint: "Bars, time series or map",
        elementId: DIFFERENCE_ELEMENT_ID,
      },
    ],
  },
];

/** An element the user saved from a dashboard: its query, chart and title, not its results. */
export interface SavedElement {
  id: string;
  title: string;
  item: Exclude<ElementSetItem, { kind: "note" | "filter" }>;
}

export function libraryItem(entry: LibraryEntry): ElementSetItem | null {
  return entry.elementId ? presetItem(entry.elementId) : null;
}

export function editableCopyOf(item: ElementSetItem, mapViewState: CustomItem["mapViewState"]) {
  if (item.kind !== "preset") return null;
  const spec = BUILT_IN_ELEMENT_SPECS[item.elementId];
  if (!spec) return null;
  const { label, ...settings } = spec;
  const copy = newCustomItem({ ...settings, title: label, mapViewState });
  if (item.startRow !== undefined) copy.startRow = item.startRow;
  return copy;
}

export function savedElementOf(item: ElementSetItem, title: string): SavedElement | null {
  if (item.kind === "note" || item.kind === "filter") return null;
  const { id: _id, cols: _cols, height: _height, startRow: _startRow, ...rest } = item;
  return {
    id: crypto.randomUUID(),
    title: title.trim() || "Untitled element",
    item: { ...rest, id: "" } as SavedElement["item"],
  };
}

/** A fresh item from a saved element, ready to add to a tab. */
export function itemOfSaved(saved: SavedElement): ElementSetItem {
  return { ...saved.item, id: crypto.randomUUID() } as ElementSetItem | CustomItem;
}

/** What an item is called: an element's title, or its kind. */
export function itemLabel(item: ElementSetItem): string {
  if (item.kind === "preset")
    return item.elementId === DIFFERENCE_ELEMENT_ID
      ? "Difference between runs"
      : (BUILT_IN_ELEMENT_SPECS[item.elementId]?.label ?? "Element");
  if (item.kind === "custom") return item.title.trim() || "Custom chart";
  return item.kind === "note" ? "Note" : item.label.trim() || "Filter";
}
