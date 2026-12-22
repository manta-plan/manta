// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import type { PlaybookDetail } from "../../../utils/playbookTypes";
import fixture from "../__fixtures__/playbook-detail.json";
import { getInitialInputs } from "../inputs";

const playbook = fixture as unknown as PlaybookDetail;

describe("getInitialInputs", () => {
  it("starts every input at its default", () => {
    expect(getInitialInputs(playbook)).toEqual({
      expansion_mode: "overnight",
      solver_name: "highs",
    });
  });

  it("leaves out an input without a default", () => {
    const detail: PlaybookDetail = {
      ...playbook,
      inputs: {
        region: { type: "string", description: null, required: true, default: null },
        relaxed: { type: "boolean", description: null, required: false, default: false },
      },
    };

    expect(getInitialInputs(detail)).toEqual({ relaxed: false });
  });
});
