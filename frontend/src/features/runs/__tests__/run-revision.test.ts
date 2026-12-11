// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import type { StoreReference, StoreRevisions } from "../../project/lib/record-server/api";
import { runRevision } from "../run-revision";

const reference = (name: string, revision: string, base: string | null, kind = "scenario") =>
  ({ name, revision, base, kind, label: name, description: null }) satisfies StoreReference;

const found = {
  store: "store",
  revisions: [
    { id: "r-base", parent: null },
    { id: "r-high", parent: "r-base" },
  ],
  references: [
    reference("base", "r-base", null),
    reference("high", "r-high", "base"),
    reference("base/run-1", "r-result", "base", "result"),
  ],
} as unknown as StoreRevisions;

describe("runRevision", () => {
  it("starts from the root scenario when no scenario is picked", () => {
    expect(runRevision(found, null)).toBe("r-base");
  });

  it("starts from the revision the picked scenario points to", () => {
    expect(runRevision(found, "high")).toBe("r-high");
  });

  it("takes the revision the scenario points to now, not the one it had when it was listed", () => {
    const moved = {
      ...found,
      references: [...found.references.slice(0, 1), reference("high", "r-moved", "base")],
    } as StoreRevisions;
    expect(runRevision(moved, "high")).toBe("r-moved");
  });

  it("refuses a scenario that is gone, or that is a result", () => {
    expect(() => runRevision(found, "gone")).toThrow(/no longer in the data record/);
    expect(() => runRevision(found, "base/run-1")).toThrow(/no longer in the data record/);
  });
});
