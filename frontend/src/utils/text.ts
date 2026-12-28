// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

const conjunction = new Intl.ListFormat("en", { type: "conjunction" });

/** `items` as part of a sentence: "a, b, and c". */
export function listText(items: string[]): string {
  return conjunction.format(items);
}

/** The texts there are, as the paragraphs of one tooltip; null when there are none. */
export function joinParagraphs(...texts: (string | null)[]): string | null {
  return texts.filter(Boolean).join("\n\n") || null;
}

/** `message` with a capital: the backend writes an issue to follow the name of its subject. */
export function toSentence(message: string): string {
  return message.charAt(0).toUpperCase() + message.slice(1);
}

/** The message the backend or the network gave, with a capital; or the fallback when it has none. */
export function toMessage(error: unknown, fallback: string): string {
  return error instanceof Error && error.message !== "" ? toSentence(error.message) : fallback;
}
