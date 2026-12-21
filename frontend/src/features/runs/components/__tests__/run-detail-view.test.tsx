// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ScenarioRow } from "../run-detail-view";

/** The text of `html`, without its markup. */
function text(html: string) {
  return html
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

describe("ScenarioRow", () => {
  it("shows the scenario a run started from", () => {
    expect(text(renderToStaticMarkup(<ScenarioRow scenario="High cost #4" />))).toBe(
      "Scenario High cost #4",
    );
  });

  it("says why a run has no scenario, instead of a bare Not recorded", () => {
    const shown = text(renderToStaticMarkup(<ScenarioRow scenario={null} />));

    expect(shown).toBe(
      "Scenario Not found Its data record no longer has the scenario this run started from.",
    );
    expect(shown, "the old wording read as a missing feature").not.toContain("Not recorded");
  });
});
