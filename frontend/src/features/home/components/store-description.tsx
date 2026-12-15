// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { descriptionParts } from "../lib/description-links";

/** A store's description with its Markdown links as links that open in a new tab. */
export function StoreDescription({ description }: { description: string }) {
  return descriptionParts(description).map((part, index) =>
    "href" in part ? (
      <a
        key={index}
        href={part.href}
        target="_blank"
        rel="noopener noreferrer"
        className="text-accent-400 hover:text-accent-300 focus-visible:outline-accent-500 rounded-sm underline underline-offset-2 focus-visible:outline-2"
      >
        {part.text}
      </a>
    ) : (
      part.text
    ),
  );
}
