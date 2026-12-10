// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { withInlineCode, withLinks } from "../inline-code";

const html = (text: string) => renderToStaticMarkup(<p>{withInlineCode(text, withLinks)}</p>);

describe("withLinks", () => {
  it.each([
    ["(see https://go.pypsa.org/transmission-losses).", "https://go.pypsa.org/transmission-losses"],
    ["at http://example.org/a?b=1, then", "http://example.org/a?b=1"],
    ["https://example.org/x.", "https://example.org/x"],
  ])("links the URL in %j without the punctuation around it", (text, url) => {
    expect(html(text)).toContain(
      `<a class="text-accent-400 break-all hover:underline" href="${url}" rel="noopener noreferrer" target="_blank">${url}</a>`,
    );
  });

  it("leaves a URL in backticks as code", () => {
    expect(html("`https://example.org`")).toBe(
      '<p><code class="font-mono">https://example.org</code></p>',
    );
  });

  it("leaves text without a scheme as it is", () => {
    expect(html("see go.pypsa.org/x")).toBe("<p>see go.pypsa.org/x</p>");
  });
});

describe("withInlineCode", () => {
  it("adds no markup around plain text", () => {
    expect(renderToStaticMarkup(<p>{withInlineCode("Clip `p_max_pu`")}</p>)).toBe(
      '<p>Clip <code class="font-mono">p_max_pu</code></p>',
    );
  });
});
