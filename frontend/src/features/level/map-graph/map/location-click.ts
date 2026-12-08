// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import type { Level } from "../../level";
import type { Selection } from "../../level-store";

/** A map object that can join the selection: a location (polygon or point) or a line (or link). */
export interface SelectionTarget {
  kind: "location" | "line";
  name: string;
}

const listOf = (kind: SelectionTarget["kind"]) => (kind === "location" ? "locations" : "lines");

/** The selection with one of its lists replaced. */
function withList(
  selection: Selection,
  kind: SelectionTarget["kind"],
  names: readonly string[],
): Selection {
  return { ...selection, [listOf(kind)]: names };
}

/**
 * The selection after a click on a location or a line. A plain click selects
 * only the target. Ctrl/⌘+click (`multi`) toggles the target in its list and
 * keeps the rest; on a location level with nothing selected, it starts from
 * the open location too, so Ctrl/⌘+click on B while A is open selects A and B.
 */
export function selectionClick(
  level: Level,
  selection: Selection,
  target: SelectionTarget,
  multi: boolean,
): Selection {
  if (!multi) return withList({ locations: [], lines: [] }, target.kind, [target.name]);
  const names = selection[listOf(target.kind)];
  if (names.includes(target.name))
    return withList(
      selection,
      target.kind,
      names.filter((name) => name !== target.name),
    );
  const isEmpty = selection.locations.length === 0 && selection.lines.length === 0;
  const seed =
    isEmpty && target.kind === "location" && level.kind === "location" ? [level.location] : names;
  return withList(selection, target.kind, [...new Set([...seed, target.name])].sort());
}

/** Whether the map flies to the selection a click leaves: only when it leaves something selected. */
export function fliesTo(selection: Selection): boolean {
  return selection.locations.length > 0 || selection.lines.length > 0;
}

/** What a click on the map hits: a location or a line to select, an entity to open, or nothing. */
export type MapClick =
  | { kind: "location"; name: string }
  | { kind: "line"; name: string }
  | { kind: "entity"; name: string }
  | { kind: "none" };

/** A layer a click can hit, what it hits there, and the feature property that names it. */
export interface ClickLayer {
  id: string;
  kind: "location" | "line" | "entity";
  property: "location" | "entity";
}

/** A feature under the cursor, as MapLibre gives it. */
export interface ClickedFeature {
  layer: { id: string };
  properties: Record<string, unknown> | null;
}

/**
 * The first of `layers` (in priority order) with a feature under the cursor
 * that names something, whatever order the features come in. The map's line
 * hit layer is only a few pixels wider than the drawn line, so a line is hit
 * only when the cursor is on it, and a click beside it reaches the polygon.
 */
export function mapClick(
  features: readonly ClickedFeature[],
  layers: readonly ClickLayer[],
): MapClick {
  for (const { id, kind, property } of layers) {
    const value = features.find((feature) => feature.layer.id === id)?.properties?.[property];
    if (typeof value === "string" && value !== "") return { kind, name: value };
  }
  return { kind: "none" };
}
