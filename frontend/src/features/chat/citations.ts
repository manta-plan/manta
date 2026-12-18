// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import type { ChatMessage } from "./conversation";
import type { ChatCitation } from "./types";

/** A `[n]` marker of an answer, or a list such as `[1, 2]`: the same grammar as the server's. */
const markerPattern = /\[(\d+(?:\s*,\s*\d+)*)\]/g;

function markerNumbers(list: string) {
  return list.split(",").map(Number);
}

/**
 * The `[n]` numbers of the raw text that point to a citation, or null when they are not a list of
 * positive whole numbers. A citation from before they were sent, by an older server or in a stored
 * chat, has none and is cited by its own `index`.
 */
export function toMarkers(value: unknown, index: unknown): number[] | null {
  if (value === undefined) {
    return typeof index === "number" ? [index] : null;
  }

  return Array.isArray(value) &&
    value.length > 0 &&
    value.every((marker) => Number.isInteger(marker) && marker > 0)
    ? value
    : null;
}

/**
 * The sources to show under a reply: those its text cites, each page section once, in the order
 * they came. Only a finished reply has sources: a stopped, interrupted or failed one shows none.
 */
export function citedSources(message: ChatMessage): ChatCitation[] {
  if (message.status !== "complete") {
    return [];
  }

  const cited = new Set(
    Array.from(message.text.matchAll(markerPattern), ([, list]) => markerNumbers(list)).flat(),
  );
  const byUrl = new Map<string, ChatCitation>();

  for (const citation of message.citations) {
    const markers = citation.markers.filter((marker) => cited.has(marker));
    const same = byUrl.get(citation.url);

    if (markers.length === 0) {
      continue;
    }

    byUrl.set(
      citation.url,
      same === undefined
        ? { ...citation, markers }
        : { ...same, markers: [...same.markers, ...markers] },
    );
  }

  return [...byUrl.values()];
}

/**
 * `text` with each `[n]` marker numbered as the source it points to is listed. A marker that
 * points to no listed source is left as it is.
 */
export function numberMarkers(text: string, sources: ChatCitation[]) {
  const shownAs = new Map(
    sources.flatMap((source) => source.markers.map((marker) => [marker, source.index] as const)),
  );

  return text.replace(markerPattern, (marker, list: string) => {
    const numbers = markerNumbers(list);

    if (!numbers.some((number) => shownAs.has(number))) {
      return marker;
    }

    const shown = new Set(numbers.map((number) => shownAs.get(number) ?? number));
    return `[${[...shown].join(", ")}]`;
  });
}
