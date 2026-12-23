// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { Route, Router } from "wouter";
import { useSelectedRun } from "../../use-selected-run";
import { RunDetailView } from "../run-detail-view";
import { RunOverview } from "../run-overview";

vi.mock("../../use-selected-run", () => ({ useSelectedRun: vi.fn() }));

describe("linked runs", () => {
  it("offers a way back when the run is missing", () => {
    vi.mocked(useSelectedRun).mockReturnValueOnce({ kind: "missing" });
    const markup = renderToStaticMarkup(
      <Router ssrPath="/project/p1/run/gone">
        <RunDetailView projectId="p1" runId="gone" />
      </Router>,
    );
    expect(markup).toContain("Run not found");
    expect(markup).toContain('href="/project/p1/run"');
    expect(markup).not.toContain("Loading run");
  });
});

/** The markup of the overview's How Runs Work section. */
function howRunsWork() {
  const markup = renderToStaticMarkup(
    <Router ssrPath="/project/p1/run">
      <Route path="/project/:projectId/:tab?/:detailId?">
        <RunOverview projectId="p1" />
      </Route>
    </Router>,
  );
  const start = markup.indexOf("How Runs Work");
  return markup.slice(start, markup.indexOf("</section>", start));
}

describe("RunOverview", () => {
  it("shows the scenarios as loading before the record is there", () => {
    const section = howRunsWork();
    expect(section).toContain("Loading scenarios...");
    expect(section, "no count before the record loaded").not.toMatch(/\d+ available scenarios/);
  });

  it("offers shortcuts only for the two inputs of a run", () => {
    const section = howRunsWork();
    expect(section.match(/<button\b/g)).toHaveLength(2);
    expect(section).toContain(">Scenario</button>");
    expect(section).toContain(">Playbook</button>");
    expect(
      section.match(/<svg\b/g),
      "only the icons of Scenario, Playbook and Run: no arrow between them that reads as a link",
    ).toHaveLength(3);
  });
});
