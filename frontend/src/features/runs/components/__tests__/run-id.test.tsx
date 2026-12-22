// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { Route, Router } from "wouter";
import { ResultRunName } from "../../../level/level-page";
import { RunId } from "../run-id";

const UUID = "1a2b3c4d-0000-4000-8000-000000000000";

vi.mock("../../../analyse/lib/use-runs", () => ({
  useRuns: () => [{ id: "base/dispatch", runUuid: UUID, label: "Dispatch", submittedAt: null }],
}));

function renderResultName(id: string) {
  const result = {
    id,
    label: "Seed",
    scenario: "base",
    scenarioLabel: "Base case",
    revision: "r1",
  };
  return renderToStaticMarkup(
    <Router ssrPath="/project/p1/inspect">
      <Route path="/project/:projectId/inspect">
        <ResultRunName result={result} />
      </Route>
    </Router>,
  );
}

describe("ResultRunName", () => {
  it("links an Inspect result to the full run ID in the current project", () => {
    const markup = renderResultName("base/dispatch");
    expect(markup).toContain(`href="/project/p1/run/${UUID}"`);
    expect(markup).toContain(">Dispatch</a>");
  });

  it("shows a result without a matching run as plain text", () => {
    const markup = renderResultName("base/seed");
    expect(markup).toContain(">Seed</span>");
    expect(markup).not.toContain("href=");
  });
});

describe("RunId", () => {
  it("shows the start of the uuid and offers the whole of it to copy", () => {
    const markup = renderToStaticMarkup(<RunId uuid={UUID} />);
    expect(markup).toContain(">1a2b3c4d</span>");
    expect(markup).toContain(`title="${UUID}"`);
    expect(markup).toContain('aria-label="Copy the full run ID"');
    expect(markup, "the whole uuid is not shown as text").not.toContain(`>${UUID}<`);
  });
});
