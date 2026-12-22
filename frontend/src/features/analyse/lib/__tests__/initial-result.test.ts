// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { beforeEach, describe, expect, it, vi } from "vitest";
import type { RecordInfo, Revision } from "../../../project/lib/record-server/types";
import { initialScenario } from "../../../project/lib/record-scenarios";
import { likelyDashboardResult } from "../initial-result";

const revision = (name: string, kind: Revision["kind"], parent: string | null): Revision => ({
  name,
  id: `id-${name}`,
  parent,
  kind,
  label: name,
  description: "",
  open: false,
  results: [],
  aggregation: null,
});

const info = {
  id: "store",
  defaultScenario: "base",
  revisions: [
    revision("base", "scenario", null),
    revision("base-run-1", "result", "base"),
    revision("base-run-2", "result", "base"),
    revision("other", "scenario", null),
    revision("other-run-1", "result", "other"),
  ],
} as unknown as RecordInfo;

describe("likelyDashboardResult", () => {
  it("names the last result of the base scenario on a dashboard address", () => {
    expect(likelyDashboardResult(info, "/project/p/analyse/energy-system")).toBe("base-run-2");
  });

  it.each([
    ["the Analyse landing page", "/project/p/analyse"],
    ["a data page", "/project/p/analyse/computed:supply"],
    ["an encoded data page", "/project/p/analyse/raw%3Ap_nom_opt"],
    ["Build", "/project/p/build"],
  ])("names nothing for %s", (_label, pathname) => {
    expect(likelyDashboardResult(info, pathname), `${pathname} is not a dashboard`).toBeNull();
  });

  it("names nothing when the base scenario has no result", () => {
    const bare = { ...info, revisions: info.revisions.slice(0, 1) } as RecordInfo;
    expect(likelyDashboardResult(bare, "/project/p/analyse/energy-system")).toBeNull();
  });
});

describe("initialScenario with a likely result", () => {
  beforeEach(() => {
    vi.stubGlobal("window", { location: { search: "" } });
  });

  it("takes it over the default, and ignores one the record cannot show", () => {
    expect(initialScenario(info, "base-run-2")).toBe("base-run-2");
    expect(initialScenario(info, "missing"), "an unknown result falls back").toBe("base");
    expect(initialScenario(info)).toBe("base");
  });
});
