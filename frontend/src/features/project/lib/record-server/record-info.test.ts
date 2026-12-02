// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import type { StoreReference } from "./api";
import { baseOf, forkPoint, rootRevision } from "./record-info";
import { diffRegistrationName, viewRegistrationName } from "./registrations";

const reference = (name: string, kind: string, revision: string, base: string | null) =>
  ({ name, kind, revision, base, label: name, description: null }) satisfies StoreReference;

describe("forkPoint", () => {
  // root ← a ← b (the base case), and a ← c ← d (a scenario made at a)
  const lineage = { a: null, b: "a", c: "a", d: "c" };

  it("is the newest revision both share", () => {
    expect(forkPoint(lineage, "d", "b")).toBe("a");
  });

  it("is the base's own revision when the scenario was made from it", () => {
    expect(forkPoint(lineage, "d", "a")).toBe("a");
  });

  it("is null for revisions that share none", () => {
    expect(forkPoint({ ...lineage, z: null }, "z", "b")).toBeNull();
  });
});

describe("rootRevision", () => {
  it("is the reference named base, whatever the order", () => {
    const references = [
      reference("wind", "scenario", "2", "base"),
      reference("base", "scenario", "1", null),
    ];

    expect(rootRevision(references)).toBe("1");
  });

  it("is the first scenario when none is named base, and never a result", () => {
    const references = [
      reference("base/myopic", "result", "3", "root"),
      reference("root", "scenario", "1", null),
    ];

    expect(rootRevision(references)).toBe("1");
    expect(rootRevision([references[0]])).toBeUndefined();
  });
});

describe("registration names", () => {
  const uuid = "1bad4cfd-1111-4222-8333-444455556666";

  it("name a view by its revision, in what the session accepts", () => {
    expect(viewRegistrationName(uuid)).toMatch(/^[a-z0-9][a-z0-9_-]{0,62}$/);
    expect(viewRegistrationName(uuid)).toBe("v1bad4cfd111142228333444455556666");
  });

  it("name a diff by both revisions, within the 63 characters", () => {
    const name = diffRegistrationName(uuid, "9f9f9f9f-aaaa-4bbb-8ccc-ddddeeeeffff");

    expect(name).toMatch(/^[a-z0-9][a-z0-9_-]{0,62}$/);
    expect(name).toBe("d1bad4cfd111142228333-9f9f9f9faaaa4bbb8ccc");
  });
});

describe("baseOf", () => {
  // 1 ← 2 (the base case), 1 ← 3 ← 4 (a scenario, solved at 5)
  const lineage = { "1": null, "2": "1", "3": "1", "4": "3", "5": "4" };
  const references = [
    reference("base", "scenario", "1", null),
    reference("wind", "scenario", "3", null),
    reference("wind/myopic", "result", "5", null),
  ];

  it("is the named base when the reference has one", () => {
    expect(baseOf(reference("x", "scenario", "3", "other"), references, lineage)).toBe("other");
  });

  it("is the nearest named ancestor when it has none", () => {
    expect(baseOf(references[1], references, lineage)).toBe("base");
    expect(baseOf(references[2], references, lineage)).toBe("wind");
  });

  it("is null for the root", () => {
    expect(baseOf(references[0], references, lineage)).toBeNull();
  });
});
