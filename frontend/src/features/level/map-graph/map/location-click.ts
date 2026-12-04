// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import type { Level } from "../../level";

/** What a click on a location does: open its level (highlight), or set the multi-selection. */
export type LocationClick =
  | { kind: "open"; level: Level }
  | { kind: "select"; locations: string[] };

/**
 * A plain click opens the location's level and leaves the selection alone.
 * Ctrl/Cmd+Click toggles the location in the selection; when nothing is
 * selected yet on a location level, it starts from that location too, so
 * Ctrl+Click on B while A is open selects A and B.
 */
export function locationClick(
  level: Level,
  selected: readonly string[],
  location: string,
  multi: boolean,
): LocationClick {
  if (!multi) return { kind: "open", level: { kind: "location", location } };
  if (selected.includes(location))
    return { kind: "select", locations: selected.filter((item) => item !== location) };
  const seed = selected.length === 0 && level.kind === "location" ? [level.location] : selected;
  return { kind: "select", locations: [...new Set([...seed, location])].sort() };
}
