// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { ValidatePlaybookConfigResponse } from "../../../../utils/playbookTypes";
import type { DraftCheck } from "../../types";
import { DraftCheckNotice } from "../draft-check-notice";

const answer: ValidatePlaybookConfigResponse = {
  valid: true,
  issues: [],
  skipped_steps: [],
  skipped_inputs: [],
  resolved_settings: {},
  resolved_select: {},
};
const checked: DraftCheck = { state: "checked", error: null, answer, plan: answer };

function render(check: DraftCheck | undefined) {
  return renderToStaticMarkup(<DraftCheckNotice check={check} onRetry={() => {}} />);
}

describe("DraftCheckNotice", () => {
  it.each<[string, DraftCheck | undefined, string]>([
    ["a draft that was never checked", undefined, "Not started yet.</div>"],
    ["an edited draft", { ...checked, state: "outdated" }, "Changed since the last check."],
    ["a check under way", { ...checked, state: "checking" }, "Checking the inputs and settings"],
    ["a draft without issues", checked, "Review the Planned Flow, then Start."],
    [
      "a setting with an issue",
      { ...checked, answer: { ...answer, valid: false } },
      "Resolve the issues first.",
    ],
    [
      "an input with an issue before any plan",
      { ...checked, answer: { ...answer, valid: false, skipped_steps: null }, plan: null },
      "The flow shows every step until the inputs are valid.",
    ],
    [
      "an input with an issue after a plan",
      { ...checked, answer: { ...answer, valid: false, skipped_steps: null } },
      "The flow shows the steps for the last valid inputs.",
    ],
  ])("describes %s", (_case, check, text) => {
    const html = render(check);

    expect(html).toContain(text);
    expect(html).not.toContain("Retry");
  });

  it("gives the reason of a failed check, with a button to repeat it", () => {
    const html = render({ ...checked, state: "failed", error: "Failed to fetch" });

    expect(html).toContain("could not be checked: Failed to fetch");
    expect(html).toContain("Retry");
  });
});
