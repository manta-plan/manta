// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { Fragment, type ReactNode } from "react";

/** An http(s) URL, less any punctuation that ends the sentence around it. */
const URL_PATTERN = /(https?:\/\/[^\s()<>`]*[^\s()<>`.,;:!?'"])/;

/** Text between backticks as inline code, the rest through `renderText`. */
export function withInlineCode(
  text: string,
  renderText: (part: string) => ReactNode = (part) => part,
): ReactNode[] {
  return text.split("`").map((part, index) =>
    index % 2 === 1 ? (
      <code className="font-mono" key={index}>
        {part}
      </code>
    ) : (
      <Fragment key={index}>{renderText(part)}</Fragment>
    ),
  );
}

/** Text with each http(s) URL as a link that opens in a new tab. */
export function withLinks(text: string): ReactNode[] {
  return text.split(URL_PATTERN).map((part, index) =>
    index % 2 === 1 ? (
      <a
        className="text-accent-400 break-all hover:underline"
        href={part}
        key={index}
        rel="noopener noreferrer"
        target="_blank"
      >
        {part}
      </a>
    ) : (
      part
    ),
  );
}

/** Text without its backticks, for an accessible name or any other plain string. */
export function plainText(text: string): string {
  return text.replaceAll("`", "");
}
