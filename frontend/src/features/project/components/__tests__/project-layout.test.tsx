// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { renderToString } from "react-dom/server";
import { Router } from "wouter";
import { describe, expect, it, vi } from "vitest";
import { ProjectLayout } from "../project-layout";

vi.mock("../header", () => ({ Header: () => null }));
vi.mock("../footer", () => ({ Footer: () => null }));
vi.mock("../sidebar", () => ({ Sidebar: () => null }));
vi.mock("../right-drawer", () => ({ RightDrawer: () => <aside /> }));
vi.mock("../../../analyse/components/analyse-sidebar", () => ({ AnalyseSidebar: () => null }));
vi.mock("../../../level/scenarios/scenario-change-drawer", () => ({
  ScenarioChangeDrawer: () => null,
}));
vi.mock("../../../level/scenarios/scenario-dialogs", () => ({ ScenarioDialogs: () => null }));

describe("ProjectLayout", () => {
  it("clips the main area instead of hiding its overflow", () => {
    const html = renderToString(
      <Router ssrPath="/project/p/build">
        <ProjectLayout>content</ProjectLayout>
      </Router>,
    );
    const main = html.match(/<main[^>]*>/)?.[0] ?? "";
    expect(
      main,
      "the workspace must clip overflowing content before it reaches the docked drawer",
    ).toContain("overflow-clip");
    expect(
      main,
      "overflow-hidden leaves main scrollable by a tour's scroll-into-view, hiding its left edge under the sidebar",
    ).not.toContain("overflow-hidden");
    expect(
      main,
      "a clipped flex item no longer shrinks below its content unless min-w-0 says so, and would widen past the viewport",
    ).toContain("min-w-0");
  });

  it.each(["build", "inspect", "run", "analyse"])("lays out the drawer alongside %s", (tab) => {
    const html = renderToString(
      <Router ssrPath={`/project/p/${tab}`}>
        <ProjectLayout>charts</ProjectLayout>
      </Router>,
    );
    expect(html).toContain("charts</main><aside");
  });
});
