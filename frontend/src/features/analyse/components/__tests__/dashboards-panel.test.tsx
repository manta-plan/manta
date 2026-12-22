// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { renderToStaticMarkup } from "react-dom/server";
import { Router } from "wouter";
import { describe, expect, it, vi } from "vitest";
import { DashboardsPanel } from "../dashboards-panel";
import { DashboardGrid } from "../dashboard-grid";
import { presetItem } from "../../lib/element-sets";
import { editableCopyOf, savedElementOf } from "../../lib/element-library";

type Status = "loading" | "ready" | "error";

const state = vi.hoisted(() => ({ dashboardsStatus: "loading" as string }));

vi.mock("../../lib/library-drag", () => ({ useLibraryDragging: () => false }));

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

describe("dashboard row breaks", () => {
  const chart = { ...presetItem("generator-supply"), cols: 6, startRow: true };

  it.each([true, false])("keeps a chart on a new row when editing is %s", (isEditing) => {
    const html = renderToStaticMarkup(
      <DashboardGrid
        items={[{ ...presetItem("total-cost"), cols: 4 }, chart]}
        isEditing={isEditing}
        insertBeforeId={null}
        renderItem={(item) => item.id}
        onResize={vi.fn()}
        onRemove={vi.fn()}
        onMove={vi.fn()}
        onInsert={vi.fn()}
        onChooseFromLibrary={vi.fn()}
      />,
    );
    expect(html.match(/col-start-1\b/g)).toHaveLength(1);
    expect(html).toMatch(/col-span-6[^"]*col-start-1/);
    expect(html.includes('aria-pressed="true"')).toBe(isEditing);
  });

  it.each([true, false, undefined])(
    "keeps startRow=%s when editing a copy of a preset",
    (startRow) => {
      const preset = presetItem("total-cost");
      if (startRow !== undefined) preset.startRow = startRow;
      const copy = editableCopyOf(preset, {
        longitude: 1,
        latitude: 2,
        zoom: 3,
        bearing: 0,
        pitch: 0,
      });
      expect(copy).toMatchObject({ kind: "custom", chart: "number" });
      expect(copy?.id).not.toBe(preset.id);
      expect(copy?.startRow).toBe(startRow);
    },
  );

  it("leaves row breaks out of elements saved for reuse", () => {
    const saved = savedElementOf(chart, "Supply");
    expect(saved?.item).toBeDefined();
    expect(saved?.item).not.toHaveProperty("startRow");
  });
});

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
