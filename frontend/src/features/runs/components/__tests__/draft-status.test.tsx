// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { checked } from "../../../playbook-config/__fixtures__/playbook";
import type { DraftCheck } from "../../types";
import { DraftStatus } from "../draft-status";

const failed: DraftCheck = { ...checked, state: "failed", error: "Failed to fetch" };
const failure = "The inputs and settings could not be checked: Failed to fetch";

describe("DraftStatus", () => {
  it.each<[string, DraftCheck | undefined, string | null, string, boolean]>([
    ["a draft that was never checked", undefined, null, "Not checked yet.", false],
    ["an edited draft", { ...checked, state: "outdated" }, null, "Not checked yet.", false],
    ["a check under way", { ...checked, state: "checking" }, null, "Checking the inputs", false],
    ["a draft without issues", checked, null, "Ready to start.", false],
    ["a draft with issues", checked, "Resolve it.", "Resolve it.", true],
    ["issues checked again", { ...checked, state: "checking" }, "Resolve it.", "Resolve it.", true],
    ["a failed check", failed, null, failure, true],
    ["a failed check over older issues", failed, "Resolve it.", failure, true],
  ])("describes %s", (_case, check, blockedReason, text, isAlert) => {
    const html = renderToStaticMarkup(
      <DraftStatus blockedReason={blockedReason} check={check} onRetry={() => {}} />,
    );

    expect(html).toContain(`>${text}`);
    expect(html.includes('role="alert"')).toBe(isAlert);
    expect(html.includes("Retry"), "only a failed check can be repeated").toBe(check === failed);
  });
});
