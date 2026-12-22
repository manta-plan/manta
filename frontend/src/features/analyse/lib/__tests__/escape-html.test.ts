// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import { escapeHtml } from "../escape-html";

describe("escapeHtml", () => {
  it("neutralises markup in a label", () => {
    expect(escapeHtml(`<img src=x onerror="a()">&'`)).toBe(
      "&lt;img src=x onerror=&quot;a()&quot;&gt;&amp;&#39;",
    );
  });

  it("leaves plain text alone", () => {
    expect(escapeHtml("Gas CCGT 2030"), "plain labels are unchanged").toBe("Gas CCGT 2030");
  });
});
