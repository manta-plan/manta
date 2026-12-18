// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { StopRunButton } from "../stop-run-button";

describe("StopRunButton", () => {
  it("offers to cancel the run, as the Cancelled status names the outcome", () => {
    const html = renderToStaticMarkup(
      <StopRunButton runId="r1" runName="Run #4 · Dispatch" status="RUNNING" />,
    );

    expect(html).toContain("Cancel run</button>");
    expect(html).toContain('aria-label="Cancel Run #4 · Dispatch"');
    expect(html, "no label says stop").not.toMatch(/stop/i);
  });

  it("shows nothing for a finished run", () => {
    expect(
      renderToStaticMarkup(<StopRunButton runId="r1" runName="Dispatch" status="COMPLETED" />),
    ).toBe("");
  });
});
