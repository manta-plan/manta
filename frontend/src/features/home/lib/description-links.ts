// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

/** A run of a description: plain text, or a Markdown link whose target is an http(s) URL. */
export type DescriptionPart = { text: string } | { text: string; href: string };

const MARKDOWN_LINK = /\[([^\]]+)\]\(((?:[^()\s]|\([^()\s]*\))+)\)/g;

function httpUrl(target: string): string | null {
  try {
    const url = new URL(target);
    return url.protocol === "http:" || url.protocol === "https:" ? url.href : null;
  } catch {
    return null;
  }
}

/**
 * `description` split into text and `[text](url)` links. A link to anything but an
 * http(s) URL becomes its text, so a description can never carry a script or relative link.
 */
export function descriptionParts(description: string): DescriptionPart[] {
  const parts: DescriptionPart[] = [];
  let text = "";
  let last = 0;
  for (const match of description.matchAll(MARKDOWN_LINK)) {
    const [whole, label, target] = match;
    text += description.slice(last, match.index);
    last = match.index + whole.length;
    const href = httpUrl(target);
    if (href === null) {
      text += label;
      continue;
    }
    if (text) parts.push({ text });
    parts.push({ text: label, href });
    text = "";
  }
  text += description.slice(last);
  if (text) parts.push({ text });
  return parts;
}

/** `description` as plain text, each link reduced to its text, for a tooltip. */
export function descriptionText(description: string): string {
  return descriptionParts(description)
    .map((part) => part.text)
    .join("");
}
