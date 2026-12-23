// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import type { PlaybookDetail } from "../../../utils/playbookTypes";
import { playbook } from "../__fixtures__/playbook";
import { getInitialInputs } from "../inputs";

describe("getInitialInputs", () => {
  it("starts every input at its default", () => {
    expect(getInitialInputs(playbook)).toEqual({
      expansion_mode: "overnight",
      solver_name: "highs",
    });
  });

  it("starts a dict input with the default of each entry that has one", () => {
    const text = { type: "string" as const, description: null, required: false };
    const detail: PlaybookDetail = {
      ...playbook,
      inputs: {
        aggregate: {
          type: "dict",
          description: null,
          required: false,
          properties: { bus: { ...text, default: "country" }, entity: { ...text, default: null } },
          default: { bus: "country", entity: null },
        },
      },
    };

    expect(getInitialInputs(detail)).toEqual({ aggregate: { bus: "country" } });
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
