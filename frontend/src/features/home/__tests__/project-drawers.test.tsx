// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import type { ReactNode } from "react";
import { renderToString } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Router } from "wouter";
import { handleFeedbackShortcut } from "../lib/feedback-draft";
import { NewProjectDrawer } from "../components/new-project-drawer";
import { RenameProjectDrawer } from "../components/rename-project-drawer";
import { useAppStore } from "../store";

vi.mock("../../auth/session", () => ({
  useSessionUser: () => ({ username: "tester", claims: { sub: "user-a", iss: "test" } }),
}));

vi.mock("../store", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../store")>();
  type State = ReturnType<typeof actual.useAppStore.getState>;
  return {
    ...actual,
    /** The real store, but hooks read its current state, which a server render otherwise skips. */
    useAppStore: Object.assign(
      <T,>(selector: (state: State) => T) => selector(actual.useAppStore.getState()),
      actual.useAppStore,
    ),
  };
});

/** The opening tag of the drawer's `<aside>` on its first render on Home. */
function asideTag(drawer: ReactNode) {
  const markup = renderToString(<Router ssrPath="/">{drawer}</Router>);
  const tag = /<aside[^>]*>/.exec(markup)?.[0];
  if (!tag) throw new Error(`no <aside> in the drawer's markup: ${markup}`);
  return tag;
}

describe("feedback shortcut", () => {
  const shortcut = {
    key: "Enter",
    ctrlKey: true,
    metaKey: false,
    isComposing: false,
    repeat: false,
  };

  it("submits once when Ctrl+Enter is held and leaves an unavailable form alone", () => {
    const form = { requestSubmit: vi.fn() };
    const event = { ...shortcut, preventDefault: vi.fn() };
    handleFeedbackShortcut(event, form);
    handleFeedbackShortcut({ ...event, repeat: true }, form);
    handleFeedbackShortcut(event, null);
    expect(form.requestSubmit).toHaveBeenCalledTimes(1);
    expect(event.preventDefault).toHaveBeenCalledTimes(3);
  });

  it("submits once with Command+Enter", () => {
    const form = { requestSubmit: vi.fn() };
    const event = { ...shortcut, ctrlKey: false, metaKey: true, preventDefault: vi.fn() };
    handleFeedbackShortcut(event, form);
    expect(form.requestSubmit).toHaveBeenCalledTimes(1);
    expect(event.preventDefault).toHaveBeenCalledOnce();
  });

  it.each([{ ctrlKey: false }, { isComposing: true }, { key: "a" }])(
    "preserves ordinary typing with %o",
    (keys) => {
      const form = { requestSubmit: vi.fn() };
      const event = { ...shortcut, ...keys, preventDefault: vi.fn() };
      handleFeedbackShortcut(event, form);
      expect(form.requestSubmit).not.toHaveBeenCalled();
      expect(event.preventDefault).not.toHaveBeenCalled();
    },
  );
});

const drawers = [
  {
    name: "New Project",
    drawer: <NewProjectDrawer />,
    open: () => useAppStore.getState().openNewProjectDrawer(),
  },
  {
    name: "Rename Project",
    drawer: <RenameProjectDrawer />,
    open: () =>
      useAppStore.getState().openRenameProjectDrawer({ id: "p1", name: "Grid", description: "" }),
  },
];

describe.each(drawers)("$name drawer", ({ drawer, open }) => {
  afterEach(() => useAppStore.setState({ isNewProjectDrawerOpen: false, projectToRename: null }));

  it("is inert and casts no shadow while closed", () => {
    const tag = asideTag(drawer);
    expect(tag, "a closed drawer is inert, so Tab cannot focus its fields").toMatch(/\sinert=""/);
    expect(tag, "a closed drawer is hidden from assistive technology").toContain(
      'aria-hidden="true"',
    );
    expect(tag, "a closed drawer casts no shadow onto the page's right edge").not.toContain(
      "shadow-2xl",
    );
  });

  it("is reachable and casts its shadow while open", () => {
    open();
    const tag = asideTag(drawer);
    expect(tag, "an open drawer is not inert, so its fields take focus").not.toMatch(/\sinert/);
    expect(tag, "an open drawer is exposed to assistive technology").toContain(
      'aria-hidden="false"',
    );
    expect(tag, "an open drawer keeps its shadow").toContain("shadow-2xl");
  });
});
