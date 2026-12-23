// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { renderToStaticMarkup } from "react-dom/server";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { builtInDashboardById, type Dashboard } from "../../data/dashboards";
import type { Run } from "../../lib/run-source";
import { TabBar } from "../dashboard-tab-bar";

const RUNS: Run[] = [
  {
    id: "base-run-1",
    scenario: "base",
    scenarioLabel: "Base scenario",
    label: "Base scenario",
    block: null,
    playbookName: "PyPSA-Eur",
    shortId: "1a2b3c4d",
    submittedAt: "2026-01-02T09:00:00Z",
    finishedAt: "2026-01-02T10:00:00Z",
    running: false,
  },
  {
    id: "high-renewables-run-12",
    scenario: "high-renewables",
    scenarioLabel: "High renewables with long-duration storage",
    label: "High renewables with long-duration storage",
    block: null,
    playbookName: "PyPSA-Eur",
    shortId: "5e6f7a8b",
    submittedAt: "2026-01-03T09:00:00Z",
    finishedAt: "2026-01-03T10:00:00Z",
    running: false,
  },
];

vi.mock("../../../project/store/project-store", () => ({
  useProjectStore: (select: (value: Record<string, unknown>) => unknown) =>
    select({
      record: null,
      setActiveTab: () => {},
      renameTab: () => {},
      removeTab: () => {},
      addTab: () => {},
    }),
}));

vi.mock("../../lib/library-drag", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../lib/library-drag")>()),
  useLibraryDragging: () => false,
}));

vi.mock("../../lib/use-runs", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../lib/use-runs")>()),
  useRuns: () => RUNS,
}));

function energySystem(): Dashboard {
  const dashboard = builtInDashboardById("energy-system");
  if (!dashboard) throw new Error("the Energy system dashboard is built in");
  return { ...dashboard, comparison: "high-renewables-run-12" };
}

function renderTabBar(dashboard: Dashboard) {
  return renderToStaticMarkup(
    <TabBar
      dashboard={dashboard}
      activeTabId={dashboard.tabs[0].id}
      isEditing={false}
      isDragging={false}
      onDropOnTab={() => {}}
      setRef={() => {}}
    />,
  );
}

function openingTag(html: string, marker: RegExp): string {
  const tag = html.match(new RegExp(`<div[^>]*${marker.source}[^>]*>`))?.[0];
  if (!tag) throw new Error(`no <div> matching ${marker}`);
  return tag;
}

function classesOf(tag: string): string[] {
  return tag.match(/class="([^"]*)"/)?.[1].split(/\s+/) ?? [];
}

describe("TabBar with a comparison set", () => {
  const dashboard = energySystem();
  let html = "";
  beforeAll(() => {
    html = renderTabBar(dashboard);
  });

  it("lists every tab of the dashboard, the last one included", () => {
    const tablist = html.slice(
      html.indexOf('role="tablist"'),
      html.indexOf('aria-label="This tab"'),
    );
    for (const tab of dashboard.tabs) {
      expect(tablist, `${tab.label} is a tab in the tab list`).toMatch(
        new RegExp(`role="tab"[^>]*>${tab.label}<`),
      );
    }
    expect(dashboard.tabs.at(-1)?.label).toBe("Auxiliary impacts");
  });

  it("shows the comparison beside the tabs", () => {
    expect(html).toContain(
      'aria-label="Tab comparison: High renewables with long-duration storage',
    );
  });

  it("wraps the tab's runs to their own line instead of squeezing the tabs", () => {
    const row = classesOf(html.match(/^<div[^>]*>/)?.[0] ?? "");
    expect(row, "a row that does not wrap gives the runs the tabs' room (#895)").toContain(
      "flex-wrap-reverse",
    );
    expect(row, "under wrap-reverse the tabs line sits on the border").toContain("items-start");
  });

  it("scrolls the tab list within the row when the tabs alone are wider than it", () => {
    const tablist = classesOf(openingTag(html, /role="tablist"/));
    expect(tablist, "the tab list never grows past the row").toContain("max-w-full");
    expect(tablist, "tabs past the row's width stay reachable by scrolling").toContain(
      "overflow-x-auto",
    );
  });
});
