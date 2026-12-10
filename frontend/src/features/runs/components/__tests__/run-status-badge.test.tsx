// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Route, Router } from "wouter";
import type { CachedFrom } from "../../types";
import { RunStatusBadge } from "../run-status-badge";

const source: CachedFrom = { run_uuid: "1a2b3c4d-0000-4000-8000-000000000000", step: "cluster" };

/** The badge's markup, rendered on the page of run r2 in project p1. */
function html(cached: boolean, cachedFrom: CachedFrom | null) {
  return renderToStaticMarkup(
    <Router ssrPath="/project/p1/run/r2">
      <Route path="/project/:projectId/:tab?/:detailId?">
        <RunStatusBadge status="COMPLETED" cached={cached} cachedFrom={cachedFrom} />
      </Route>
    </Router>,
  );
}

describe("RunStatusBadge", () => {
  it("links a reused step to the run that computed its output", () => {
    const markup = html(true, source);
    expect(markup).toContain(`href="/project/p1/run/${source.run_uuid}"`);
    expect(markup).toMatch(/>Reused<\/a>$/);
  });

  it.each([
    [true, null],
    [false, null],
  ])("links nothing when cached is %s and the source is unknown", (cached, cachedFrom) => {
    expect(html(cached, cachedFrom)).not.toContain("<a ");
  });
});
