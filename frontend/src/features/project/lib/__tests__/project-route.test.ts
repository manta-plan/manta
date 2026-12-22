// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import {
  getActiveProjectTab,
  projectAnalyseHref,
  projectInspectHref,
  projectRecordPageHref,
  projectRunHref,
  projectTabHref,
  projectTabSwitchHref,
  rememberBuildPage,
} from "../project-route";

describe("project routes", () => {
  it("returns from Run and Analyse to the project's last Build page", () => {
    rememberBuildPage("a", "component:Generator");
    expect(projectTabSwitchHref("a", "run", "build", "run-id")).toBe(
      "/project/a/build/component:Generator",
    );
    expect(projectTabSwitchHref("b", "run", "build")).toBe("/project/b/build");
    rememberBuildPage("b", "locations");
    expect(projectTabSwitchHref("a", "analyse", "build", "dashboard-id")).toBe(
      "/project/a/build/component:Generator",
    );
    rememberBuildPage("a");
    expect(projectTabSwitchHref("a", "run", "build")).toBe("/project/a/build");
    expect(projectTabSwitchHref("b", "analyse", "build")).toBe("/project/b/build/locations");
  });

  it("lets explicit Build links and the current Inspect page override the remembered page", () => {
    rememberBuildPage("p", "component:Generator");
    expect(projectRecordPageHref("p", "build")).toBe("/project/p/build");
    expect(projectRecordPageHref("p", "build", "locations")).toBe("/project/p/build/locations");
    expect(projectTabSwitchHref("p", "inspect", "build")).toBe("/project/p/build");
    expect(projectTabSwitchHref("p", "inspect", "build", "entity:BE0%2Fwind")).toBe(
      "/project/p/build/entity:BE0%2Fwind",
    );
  });

  it("keeps the current record page when switching between Build and Inspect", () => {
    expect(projectTabSwitchHref("p1", "build", "inspect", "component:Generator")).toBe(
      "/project/p1/inspect/component:Generator",
    );
    expect(projectTabSwitchHref("p1", "inspect", "build", "entity:BE0%2Fwind")).toBe(
      "/project/p1/build/entity:BE0%2Fwind",
    );
    expect(projectTabSwitchHref("p1", "build", "inspect")).toBe("/project/p1/inspect");
    expect(projectTabSwitchHref("p1", "run", "inspect", "run-id")).toBe("/project/p1/inspect");
  });

  it("reads the tab from the address", () => {
    expect(getActiveProjectTab("/project/p1")).toBe("build");
    expect(getActiveProjectTab("/project/p1/build")).toBe("build");
    expect(getActiveProjectTab("/project/p1/build/entity:x")).toBe("build");
    expect(getActiveProjectTab("/project/p1/run")).toBe("run");
    expect(getActiveProjectTab("/project/p1/run/abc")).toBe("run");
    expect(getActiveProjectTab("/project/p1/inspect")).toBe("inspect");
    expect(getActiveProjectTab("/project/p1/inspect/component:Generator")).toBe("inspect");
    expect(getActiveProjectTab("/project/p1/analyse")).toBe("analyse");
    expect(getActiveProjectTab("/project/p1/inspect?scenario=a/b")).toBe("inspect");
  });

  it("builds the tab and page addresses", () => {
    expect(projectTabHref("p1", "build")).toBe("/project/p1/build");
    expect(projectRunHref("p1", "r1")).toBe("/project/p1/run/r1");
    expect(projectInspectHref("p1")).toBe("/project/p1/inspect");
    expect(projectRecordPageHref("p1", "inspect", "locations")).toBe(
      "/project/p1/inspect/locations",
    );
    expect(projectRecordPageHref("p1", "build", null)).toBe("/project/p1/build");
    expect(projectAnalyseHref("p1")).toBe("/project/p1/analyse");
  });
});
