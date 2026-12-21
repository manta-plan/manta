// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Route, Router } from "wouter";
import { RunOverview } from "../run-overview";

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

  it("shows the concepts of a run without controls", () => {
    const section = howRunsWork();
    expect(section, "the section explains, it has nothing to click").not.toMatch(/<(a|button)\b/);
    expect(
      section.match(/<svg\b/g),
      "only the icons of Scenario, Playbook and Run: no arrow between them that reads as a link",
    ).toHaveLength(3);
  });
});
