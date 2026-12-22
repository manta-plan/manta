// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { afterEach, describe, expect, it, vi } from "vitest";
import {
  mergeBackendProjects,
  useAppStore,
  withoutLocalProjects,
  type Project,
  type Theme,
} from "../store";

describe("theme preference", () => {
  function setupBrowser(system: Theme | "no-preference" | undefined, saved?: Theme) {
    const entries = new Map<string, string>();
    if (saved) entries.set("manta-plan-theme", saved);
    vi.stubGlobal("window", {
      localStorage: {
        getItem: (key: string) => entries.get(key) ?? null,
        setItem: (key: string, value: string) => entries.set(key, value),
      },
      matchMedia:
        system && ((query: string) => ({ matches: query === `(prefers-color-scheme: ${system})` })),
    });
    return entries;
  }

  async function loadStore() {
    vi.resetModules();
    return (await import("../store")).useAppStore;
  }

  afterEach(() => vi.unstubAllGlobals());

  it.each([
    ["dark", "dark"],
    ["light", "light"],
    ["no-preference", "light"],
    [undefined, "light"],
  ] as const)("starts with system preference %s in %s mode", async (system, expected) => {
    const entries = setupBrowser(system);
    expect((await loadStore()).getState().theme).toBe(expected);
    expect(entries.has("manta-plan-theme")).toBe(false);
  });

  it.each([
    ["light", "dark"],
    ["dark", "light"],
  ] as const)("keeps the saved %s theme on a %s system", async (saved, system) => {
    setupBrowser(system, saved);
    expect((await loadStore()).getState().theme).toBe(saved);
  });

  it("restores the toggled theme on reload", async () => {
    setupBrowser("light");
    const store = await loadStore();
    store.getState().toggleTheme();
    expect(store.getState().theme).toBe("dark");
    expect((await loadStore()).getState().theme).toBe("dark");
  });
});

const project = (id: string, extra: Partial<Project> = {}): Project => ({
  id,
  name: id,
  lastModified: "Just now",
  ...extra,
});

describe("withoutLocalProjects", () => {
  it("drops projects with a local id", () => {
    const result = withoutLocalProjects([project("project-1700000000000"), project("uuid-a")]);

    expect(result.map((item) => item.id)).toEqual(["uuid-a"]);
  });

  it("handles an empty list", () => {
    expect(withoutLocalProjects([])).toEqual([]);
  });
});

describe("mergeBackendProjects", () => {
  const backend = (uuid: string) => ({
    uuid,
    name: `Name ${uuid}`,
    description: null,
    updated_at: "2026-01-01T00:00:00Z",
  });

  it("drops local-only projects and projects the backend no longer has", () => {
    const result = mergeBackendProjects(
      [project("project-1"), project("gone"), project("uuid-a")],
      [backend("uuid-a")],
    );

    expect(result.map((item) => item.id)).toEqual(["uuid-a"]);
    expect(result[0].name).toBe("Name uuid-a");
  });

  it("keeps the browser-only record", () => {
    const [merged] = mergeBackendProjects(
      [project("uuid-a", { recordId: "rec" })],
      [backend("uuid-a")],
    );

    expect(merged.recordId).toBe("rec");
  });

  it("returns nothing for an empty backend list", () => {
    expect(mergeBackendProjects([project("uuid-a")], [])).toEqual([]);
  });

  it("loads a linked project without dropping the others or losing its local record", () => {
    const other = project("other");
    useAppStore.setState({ projects: [other, project("known", { recordId: "rec" })] });
    useAppStore.getState().syncProject(backend("known"));
    useAppStore.getState().syncProject(backend("new"));
    expect(useAppStore.getState().projects).toMatchObject([
      other,
      { id: "known", name: "Name known", recordId: "rec" },
      { id: "new", name: "Name new" },
    ]);
  });
});
