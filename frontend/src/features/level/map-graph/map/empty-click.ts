// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

// A click on the map that hits nothing returns the page to the start view,
// unless the map is in a mode that owns the click or a modifier asks for
// something else.

export type EmptyClickAction = "reset" | "ignore";

export interface EmptyClick {
  /** The click hit a feature (a location, line or site). */
  hit: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
  /** Measure mode is on. */
  measuring: boolean;
  /** "Select locations" (box-select mode) is on. */
  selecting: boolean;
}

/**
 * What a map click does to the start view. Ctrl/Cmd+Click adds to a
 * multi-selection, so a miss must not throw that selection away; Shift starts
 * a box selection, whose end MapLibre may still report as a click when the
 * box handler swallowed the mousedown.
 */
export function emptyClickAction(click: EmptyClick): EmptyClickAction {
  if (click.hit || click.measuring || click.selecting) return "ignore";
  if (click.ctrlKey || click.metaKey || click.shiftKey) return "ignore";
  return "reset";
}
