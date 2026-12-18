// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { renderToString } from "react-dom/server";
import { Router } from "wouter";
import { afterEach, describe, expect, it, vi } from "vitest";
import { COMMUNITY_URL } from "../../../../components/documentation-link";
import type { MenuAction } from "../menu-dropdown";
import { Header } from "../header";

const menus = vi.hoisted(() => new Map<string, MenuAction[]>());

vi.mock("../menu-dropdown", () => ({
  MenuDropdown: ({ label, items }: { label: string; items: MenuAction[] }) => {
    menus.set(label, items);
    return null;
  },
}));
vi.mock("../../../level/scenarios/change-button", () => ({ LevelToolbarActions: () => null }));
vi.mock("../../../home/components/feedback-dialog", () => ({ FeedbackDialog: () => null }));
vi.mock("../../../analyse/components/inspect-result-toolbar", () => ({
  InspectResultToolbar: () => null,
}));
vi.mock("../rai-mascot", () => ({ RaiIcon: () => null }));
vi.mock("../about-dialog", () => ({ AboutDialog: () => null }));
vi.mock("../keyboard-shortcuts-dialog", () => ({ KeyboardShortcutsDialog: () => null }));

function helpItem(label: string): MenuAction | undefined {
  renderToString(
    <Router ssrPath="/project/p/build">
      <Header />
    </Router>,
  );
  return menus.get("Help")?.find((item) => item.label === label);
}

describe("Header", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("opens the community forum in a new tab from the Help menu", () => {
    const item = helpItem("Community Forum");
    expect(item, "the Help menu lists the community forum").toBeDefined();
    const open = vi.fn();
    vi.stubGlobal("window", { open });
    item?.onSelect?.();

    expect(open).toHaveBeenCalledWith(COMMUNITY_URL, "_blank", "noopener,noreferrer");
  });
});
