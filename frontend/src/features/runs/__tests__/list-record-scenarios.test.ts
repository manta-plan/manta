// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import type { Revision } from "../../project/lib/record-server/types";
import { describeScenarioCount, listRecordScenarios } from "../list-record-scenarios";

function revision(name: string, parent: string | null, kind: Revision["kind"] = "scenario") {
  return {
    name,
    id: name,
    parent,
    kind,
    label: name,
    description: "",
    open: false,
    results: [],
    aggregation: null,
  };
}

describe("listRecordScenarios", () => {
  it("is empty without scenarios", () => {
    expect(listRecordScenarios([])).toEqual([]);
    expect(listRecordScenarios([revision("r", null, "result")])).toEqual([]);
  });

  it("leaves results out", () => {
    const names = listRecordScenarios([revision("base", null), revision("run", "base", "result")]);

    expect(names.map((item) => item.name)).toEqual(["base"]);
  });

  it("lists a parent before the scenarios that start from it", () => {
    const names = listRecordScenarios([
      revision("grandchild", "child"),
      revision("child", "base"),
      revision("base", null),
    ]);

    expect(names.map((item) => item.name)).toEqual(["base", "child", "grandchild"]);
  });

  it("does not loop on a cycle", () => {
    const names = listRecordScenarios([revision("a", "b"), revision("b", "a")]);

    expect(names).toHaveLength(2);
  });
});

describe("describeScenarioCount", () => {
  it.each(["idle", "loading"] as const)("says the scenarios are loading while %s", (status) => {
    expect(describeScenarioCount(null, status), "no count before the record loaded").toBe(
      "Loading scenarios...",
    );
  });

  it("says the scenarios could not be loaded when the record failed", () => {
    expect(describeScenarioCount(null, "error")).toBe("Could not load the scenarios");
  });

  it("counts the scenarios once the record is there, results left out", () => {
    expect(describeScenarioCount([], "ready")).toBe("0 available scenarios");
    expect(
      describeScenarioCount([revision("base", null), revision("run", "base", "result")], "ready"),
    ).toBe("1 available scenario");
    expect(
      describeScenarioCount([revision("base", null), revision("child", "base")], "ready"),
    ).toBe("2 available scenarios");
  });
});
