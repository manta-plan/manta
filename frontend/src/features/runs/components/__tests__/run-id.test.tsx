// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { RunId } from "../run-id";

const uuid = "43ccfdca-ffe8-41e7-bf70-917741cf081b";

/** The text of `html`, without its markup. */
function text(html: string) {
  return html
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

describe("RunId", () => {
  const html = renderToStaticMarkup(<RunId id={uuid} />);

  it("shows the short id, with the full UUID only on hover", () => {
    expect(text(html)).toBe("43ccfdca");
    expect(html).toContain(`title="${uuid}"`);
  });

  it("has a button that copies the full UUID", () => {
    expect(html).toMatch(/<button[^>]*aria-label="Copy the full run ID"/);
  });
});
