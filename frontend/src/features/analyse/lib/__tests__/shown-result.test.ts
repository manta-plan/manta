// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import { resolveShownResult } from "../shown-result";
import type { ResultCatalogue } from "../result-source";
import type { InspectResult } from "../../../project/lib/record-results";

const result = (id: string): InspectResult => ({
  id,
  label: id,
  scenario: "base",
  scenarioLabel: "Base",
  revision: id,
});

const catalogue: ResultCatalogue = {
  results: [result("a"), result("b"), result("c")],
  periods: [],
  tables: [],
};

describe("resolveShownResult", () => {
  it("follows the element's own result over the toolbar's", () => {
    const shown = resolveShownResult(catalogue, "c", { resultId: "b", comparisonId: "" });
    expect(shown.id, "the element's result wins").toBe("c");
  });

  it("falls back to the toolbar's selection outside an element", () => {
    const shown = resolveShownResult(catalogue, "", { resultId: "b", comparisonId: "" });
    expect(shown.id).toBe("b");
  });

  it("falls back when the element names a result that is gone", () => {
    const shown = resolveShownResult(catalogue, "gone", { resultId: "", comparisonId: "" });
    expect(shown.id, "the newest result").toBe("a");
  });
});
