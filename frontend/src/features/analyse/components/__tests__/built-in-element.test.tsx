// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { BuiltInElement } from "../built-in-element";

vi.hoisted(() => vi.stubGlobal("window", { location: { search: "" } }));

describe("BuiltInElement", () => {
  it("draws a notice for an id that no built-in element has", () => {
    const html = renderToStaticMarkup(
      <BuiltInElement elementId="price-duration-by-bus" resultName="Base scenario" />,
    );
    expect(html, "a saved dashboard with a renamed id keeps rendering").toContain(
      "Element no longer available",
    );
  });
});
