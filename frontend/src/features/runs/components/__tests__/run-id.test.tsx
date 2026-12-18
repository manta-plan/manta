// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { RunId } from "../run-id";

const UUID = "1a2b3c4d-0000-4000-8000-000000000000";

describe("RunId", () => {
  it("shows the start of the uuid and offers the whole of it to copy", () => {
    const markup = renderToStaticMarkup(<RunId uuid={UUID} />);
    expect(markup).toContain(">1a2b3c4d</span>");
    expect(markup).toContain(`title="${UUID}"`);
    expect(markup).toContain('aria-label="Copy the full run ID"');
    expect(markup, "the whole uuid is not shown as text").not.toContain(`>${UUID}<`);
  });
});
