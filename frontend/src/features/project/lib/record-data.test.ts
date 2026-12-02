// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import { unstable_serialize } from "swr";
import { recordKey } from "./record-data";
import { RecordScope } from "./record-server/scope";

const scopeIn = (project: string) => new RecordScope(project, "pypsa-eur", "base", new Map());

describe("recordKey", () => {
  it("keeps two projects' stores of the same name and scenario apart", () => {
    const keys = ["alpha", "beta"].map((project) =>
      unstable_serialize(recordKey("buses", scopeIn(project), ["AC"])),
    );
    expect(new Set(keys).size, "each project has its own cache entry").toBe(2);
  });

  it("keeps two revisions of one store apart", () => {
    const scope = scopeIn("alpha");
    const keys = [scope, scope.withPrefix("result_1")].map((rs) =>
      unstable_serialize(recordKey("buses", rs, [])),
    );
    expect(new Set(keys).size, "each revision has its own cache entry").toBe(2);
  });

  it.each([
    ["no scope", null, []],
    ["no args", scopeIn("alpha"), null],
  ])("skips the read with %s", (_, scope, args) => {
    expect(recordKey("buses", scope, args)).toBeNull();
  });
});
