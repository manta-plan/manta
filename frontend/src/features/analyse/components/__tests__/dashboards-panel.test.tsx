// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { renderToStaticMarkup } from "react-dom/server";
import { Router } from "wouter";
import { describe, expect, it, vi } from "vitest";
import { DashboardsPanel } from "../dashboards-panel";

type Status = "loading" | "ready" | "error";

const state = vi.hoisted(() => ({ dashboardsStatus: "loading" as string }));

// The panel is rendered to markup, where zustand reads the store's initial state, so the store
// is replaced by a state this test sets.
vi.mock("../../../project/store/project-store", () => ({
  useProjectStore: (select: (value: Record<string, unknown>) => unknown) =>
    select({
      selectedDashboardId: null,
      dashboards: [],
      dashboardsStatus: state.dashboardsStatus,
      dashboardsError: null,
      selectDashboard: () => {},
      loadProjectDashboards: () => {},
      duplicateDashboard: () => null,
      duplicateFrozenAsLive: () => null,
      deleteDashboard: () => {},
      createDashboard: () => ({ id: "new" }),
    }),
}));

const DISABLED_ATTRIBUTE = /\sdisabled(=|\s|>)/;

function duplicateButtons(status: Status) {
  state.dashboardsStatus = status;
  const html = renderToStaticMarkup(
    <Router ssrPath="/">
      <DashboardsPanel />
    </Router>,
  );
  return html.match(/<button[^>]*aria-label="Duplicate [^"]*"[^>]*>/g) ?? [];
}

describe("DashboardsPanel", () => {
  it.each<Status>(["loading", "error"])(
    "disables duplicating while the dashboards are %s",
    (status) => {
      const buttons = duplicateButtons(status);
      expect(buttons.length, "built-in dashboards list a duplicate button").toBeGreaterThan(0);
      for (const button of buttons) {
        expect(button, "a copy made before the load would be replaced by it").toMatch(
          DISABLED_ATTRIBUTE,
        );
      }
    },
  );

  it("enables duplicating once the dashboards have loaded", () => {
    const buttons = duplicateButtons("ready");
    expect(buttons.length).toBeGreaterThan(0);
    for (const button of buttons) expect(button).not.toMatch(DISABLED_ATTRIBUTE);
  });
});
