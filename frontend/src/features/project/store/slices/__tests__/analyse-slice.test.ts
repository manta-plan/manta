// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { beforeEach, describe, expect, it, vi } from "vitest";
import { create } from "zustand";
import {
  BUILT_IN_DASHBOARDS,
  MAX_NAME_LENGTH,
  newDashboard,
} from "../../../../analyse/data/dashboards";
import {
  deleteDashboard,
  listDashboards,
  listSavedElements,
  putDashboard,
} from "../../../../analyse/lib/dashboards-api";
import { dashboardSync } from "../../../../analyse/lib/dashboard-sync";
import type { Run } from "../../../../analyse/lib/run-source";
import { itemOfSaved } from "../../../../analyse/lib/element-library";
import {
  encodeElement,
  EMPTY_IMPORT_ERROR,
  UNREADABLE_IMPORT_ERROR,
} from "../../../../analyse/lib/element-share";
import {
  newCustomItem,
  newFilterItem,
  newNoteItem,
  presetItem,
  type CustomItem,
} from "../../../../analyse/lib/element-sets";
import type { ProjectState } from "../../types";
import { createAnalyseSlice } from "../analyse-slice";

vi.mock("../../../../analyse/lib/dashboards-api", () => ({
  listDashboards: vi.fn(),
  listSavedElements: vi.fn(),
  getDashboard: vi.fn(),
  putDashboard: vi.fn(),
  deleteDashboard: vi.fn(),
  putSavedElement: vi.fn(),
  deleteSavedElement: vi.fn(),
}));

function makeStore() {
  return create<ProjectState>(
    (set, get) =>
      ({
        currentProjectId: "project-1",
        ...createAnalyseSlice(set as never, get as never),
      }) as unknown as ProjectState,
  );
}

let store: ReturnType<typeof makeStore>;

beforeEach(async () => {
  vi.mocked(listDashboards).mockResolvedValue([]);
  vi.mocked(listSavedElements).mockResolvedValue([]);
  store = makeStore();
  await store.getState().loadProjectDashboards("project-1");
});

function created() {
  const dashboard = store.getState().createDashboard();
  return { dashboard, tabId: dashboard.tabs[0].id };
}

function itemsOf(dashboardId: string, tabId: string) {
  return (
    store
      .getState()
      .dashboards.find((dashboard) => dashboard.id === dashboardId)
      ?.tabs.find((tab) => tab.id === tabId)?.items ?? []
  );
}

describe("creating a dashboard", () => {
  it("makes Untitled dashboard with an Overview tab, open in edit mode", () => {
    const { dashboard } = created();

    expect(dashboard.name).toBe("Untitled dashboard");
    expect(dashboard.tabs.map((tab) => tab.label)).toEqual(["Overview"]);
    expect(store.getState().selectedDashboardId).toBe(dashboard.id);
    expect(store.getState().isEditingLayout, "a new dashboard opens in edit mode").toBe(true);
  });

  it("gets a UUID for an id, which the backend keeps it under", () => {
    const { dashboard } = created();

    expect(dashboard.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
  });
});

describe("built-in dashboards", () => {
  it("are copied, with the same tab ids, before the first change", () => {
    const builtIn = BUILT_IN_DASHBOARDS[0];
    store.getState().selectDashboard(builtIn.id);

    const ownId = store.getState().ownDashboard(builtIn.id);

    const copy = store.getState().dashboards.find((dashboard) => dashboard.id === ownId);
    expect(ownId).not.toBe(builtIn.id);
    expect(copy?.name).toBe(`${builtIn.name} (copy)`);
    expect(copy?.tabs.map((tab) => tab.id)).toEqual(builtIn.tabs.map((tab) => tab.id));
    expect(store.getState().selectedDashboardId, "the copy replaces the open dashboard").toBe(
      ownId,
    );
  });

  it("leave the user's own dashboards as they are", () => {
    const { dashboard } = created();

    expect(store.getState().ownDashboard(dashboard.id)).toBe(dashboard.id);
    expect(store.getState().dashboards).toHaveLength(1);
  });
});

describe("tabs", () => {
  it("are added, renamed and removed, but one always stays", () => {
    const { dashboard, tabId } = created();
    const { addTab, renameTab, removeTab } = store.getState();

    const second = addTab(dashboard.id);
    renameTab(dashboard.id, second, "Costs");
    const labels = () =>
      store.getState().dashboards[0].tabs.map((tab) => `${tab.id === tabId ? "first" : tab.label}`);
    expect(labels()).toEqual(["first", "Costs"]);

    removeTab(dashboard.id, second);
    removeTab(dashboard.id, tabId);
    expect(labels(), "the last tab can't be removed").toEqual(["first"]);
  });

  it("show the new tab, and a neighbour after the open one is removed", () => {
    const { dashboard, tabId } = created();
    const second = store.getState().addTab(dashboard.id);
    expect(store.getState().activeTabIds[dashboard.id]).toBe(second);

    store.getState().removeTab(dashboard.id, second);

    expect(store.getState().activeTabIds[dashboard.id]).toBe(tabId);
  });
});

describe("elements", () => {
  it("discards a pending scroll when leaving the tab or dashboard", () => {
    const { dashboard, tabId } = created();
    const { addTab, setActiveTab, setFreshItem, selectDashboard } = store.getState();
    addTab(dashboard.id);
    const item = { id: newNoteItem().id, scrollIntoView: true };
    setFreshItem(item);
    setActiveTab(dashboard.id, tabId);
    expect(store.getState().freshItem).toBeNull();

    setFreshItem(item);
    selectDashboard(null);
    expect(store.getState().freshItem).toBeNull();
  });

  it("forgets a pending scroll when loading dashboards again", async () => {
    store.getState().setFreshItem({ id: newFilterItem().id, scrollIntoView: true });
    await store.getState().loadProjectDashboards("project-1");
    expect(store.getState().freshItem).toBeNull();
  });

  it("are added at the end, or before another element", () => {
    const { dashboard, tabId } = created();
    const [a, b, c] = [presetItem("load"), presetItem("curtailment"), newNoteItem()];
    store.getState().addItem(dashboard.id, tabId, a);
    store.getState().addItem(dashboard.id, tabId, b);

    store.getState().addItem(dashboard.id, tabId, c, b.id);

    expect(itemsOf(dashboard.id, tabId).map((item) => item.id)).toEqual([a.id, c.id, b.id]);
  });

  it("go to the end when the element to insert before is gone", () => {
    const { dashboard, tabId } = created();
    const [a, b] = [presetItem("load"), presetItem("curtailment")];
    store.getState().addItem(dashboard.id, tabId, a);

    store.getState().addItem(dashboard.id, tabId, b, "missing");

    expect(itemsOf(dashboard.id, tabId).map((item) => item.id)).toEqual([a.id, b.id]);
  });
});

describe("moving an element to another tab", () => {
  it("takes it from one tab to the end of the other, as one undo step", () => {
    const { dashboard, tabId } = created();
    const second = store.getState().addTab(dashboard.id);
    const [a, b, c] = [presetItem("load"), presetItem("curtailment"), newNoteItem()];
    for (const item of [a, b]) store.getState().addItem(dashboard.id, tabId, item);
    store.getState().addItem(dashboard.id, second, c);

    store.getState().moveItemToTab(dashboard.id, tabId, second, a.id);

    expect(itemsOf(dashboard.id, tabId).map((item) => item.id)).toEqual([b.id]);
    expect(itemsOf(dashboard.id, second).map((item) => item.id)).toEqual([c.id, a.id]);

    store.getState().undoDashboard(dashboard.id);

    expect(
      itemsOf(dashboard.id, tabId).map((item) => item.id),
      "undone in one step",
    ).toEqual([a.id, b.id]);
    expect(itemsOf(dashboard.id, second).map((item) => item.id)).toEqual([c.id]);
  });

  it("puts a moved filter after the destination's elements", () => {
    const { dashboard, tabId } = created();
    const second = store.getState().addTab(dashboard.id);
    const [filter, note] = [newFilterItem(), newNoteItem()];
    store.getState().addItem(dashboard.id, tabId, filter);
    store.getState().addItem(dashboard.id, second, note);

    store.getState().moveItemToTab(dashboard.id, tabId, second, filter.id);

    expect(
      itemsOf(dashboard.id, second).map((item) => item.id),
      "a move goes last, filters included",
    ).toEqual([note.id, filter.id]);
  });

  it("does nothing for the same tab or an unknown element", () => {
    const { dashboard, tabId } = created();
    const item = presetItem("load");
    store.getState().addItem(dashboard.id, tabId, item);

    store.getState().moveItemToTab(dashboard.id, tabId, tabId, item.id);
    store.getState().moveItemToTab(dashboard.id, tabId, "missing", item.id);

    expect(itemsOf(dashboard.id, tabId).map((i) => i.id)).toEqual([item.id]);
  });
});

describe("undo and redo", () => {
  it("step back and forward through layout edits", () => {
    const { dashboard, tabId } = created();
    const item = presetItem("load");
    store.getState().addItem(dashboard.id, tabId, item);
    store
      .getState()
      .updateTabItems(dashboard.id, tabId, (items) =>
        items.map((candidate) => ({ ...candidate, cols: 6 })),
      );
    expect(itemsOf(dashboard.id, tabId)[0].cols).toBe(6);

    store.getState().undoDashboard(dashboard.id);
    expect(itemsOf(dashboard.id, tabId)[0].cols, "undo restores the width").toBeUndefined();

    store.getState().undoDashboard(dashboard.id);
    expect(itemsOf(dashboard.id, tabId), "undo removes the added element").toHaveLength(0);

    store.getState().redoDashboard(dashboard.id);
    store.getState().redoDashboard(dashboard.id);
    expect(itemsOf(dashboard.id, tabId)[0].cols, "redo applies both edits again").toBe(6);
  });

  it("merge a burst of one edit into one step", () => {
    const { dashboard, tabId } = created();
    store.getState().addItem(dashboard.id, tabId, presetItem("load"));
    for (const cols of [4, 5, 6]) {
      store
        .getState()
        .updateTabItems(dashboard.id, tabId, (items) => items.map((item) => ({ ...item, cols })), {
          label: "Resize element",
          mergeKey: "resize",
        });
    }

    store.getState().undoDashboard(dashboard.id);

    expect(itemsOf(dashboard.id, tabId)[0].cols, "one undo undoes the whole drag").toBeUndefined();
  });
});

describe("deleting", () => {
  it("closes the dashboard if it was open and forgets its history", () => {
    const { dashboard } = created();

    store.getState().deleteDashboard(dashboard.id);

    expect(store.getState().dashboards).toHaveLength(0);
    expect(store.getState().selectedDashboardId).toBeNull();
    expect(store.getState().dashboardHistory[dashboard.id]).toBeUndefined();
  });
});

describe("My elements", () => {
  it("keep an element's query and chart under its title, and not notes", () => {
    const saved = store.getState().saveToMyElements(presetItem("load"), "Load");

    expect(saved?.item.kind).toBe("preset");
    expect(store.getState().saveToMyElements(newNoteItem(), "Note")).toBeNull();
    expect(store.getState().myElements.map((element) => element.title)).toEqual(["Load"]);
  });
});

describe("importing an element", () => {
  const custom = () =>
    newCustomItem({
      title: "Supply by bus",
      subtitle: "Per bus",
      query: {
        table: "supply",
        aggregate: "sum",
        groupBy: ["bus"],
        where: [],
        orderBy: null,
        limit: null,
      },
      chart: "line",
      mapViewState: { longitude: 1, latitude: 2, zoom: 3, bearing: 0, pitch: 0 },
    });

  it("gives a shared element back in My elements", () => {
    const original = custom();
    store.getState().saveToMyElements(original, original.title);
    const shared = store.getState().myElements[0];
    const text = encodeElement(shared.item as CustomItem);

    expect(store.getState().importMyElement(text)).toBeNull();

    const [imported] = store.getState().myElements;
    expect(imported.id).not.toBe(shared.id);
    expect(imported.title).toBe("Supply by bus");
    expect(imported.item).toEqual(shared.item);
    expect(itemOfSaved(imported)).toMatchObject({ kind: "custom", chart: "line" });
  });

  it("adds a SQL query as a custom element in SQL mode", () => {
    expect(
      store.getState().importMyElement("SELECT sum(value) FROM supply GROUP BY bus"),
    ).toBeNull();

    const [saved] = store.getState().myElements;
    expect(saved.item).toMatchObject({ kind: "custom", mode: "sql" });
  });

  it("refuses empty and unreadable text and adds nothing", () => {
    expect(store.getState().importMyElement("  ")).toBe(EMPTY_IMPORT_ERROR);
    expect(store.getState().importMyElement("hello")).toBe(UNREADABLE_IMPORT_ERROR);
    expect(store.getState().myElements).toEqual([]);
  });
});

describe("loading a project", () => {
  const saved = (id: string, name: string) => ({
    dashboard: { ...newDashboard(name), id },
    version: 3,
  });

  it("shows the dashboards and elements the backend holds, once they arrive", async () => {
    vi.mocked(listDashboards).mockResolvedValue([saved("d1", "Board")]);
    const loading = store.getState().loadProjectDashboards("project-1");

    expect(store.getState().dashboardsStatus).toBe("loading");
    expect(store.getState().dashboards, "nothing from the project before").toEqual([]);

    await loading;

    expect(store.getState().dashboardsStatus).toBe("ready");
    expect(store.getState().dashboards.map((dashboard) => dashboard.name)).toEqual(["Board"]);
    expect(store.getState().dashboardsProjectId).toBe("project-1");
  });

  it("says why it failed, and loads again when asked", async () => {
    vi.mocked(listDashboards).mockRejectedValueOnce(new Error("Backend down"));

    await store.getState().loadProjectDashboards("project-1");

    expect(store.getState().dashboardsStatus).toBe("error");
    expect(store.getState().dashboardsError).toBe("Backend down");

    await store.getState().loadProjectDashboards("project-1");

    expect(store.getState().dashboardsStatus).toBe("ready");
  });

  it("drops the answer of a load that a newer one replaced", async () => {
    let answerFirst: (dashboards: ReturnType<typeof saved>[]) => void = () => {};
    vi.mocked(listDashboards).mockReturnValueOnce(
      new Promise((resolve) => (answerFirst = resolve)),
    );
    const first = store.getState().loadProjectDashboards("project-1");
    await new Promise((resolve) => setTimeout(resolve, 0));
    vi.mocked(listDashboards).mockResolvedValueOnce([saved("d2", "Second project")]);
    await store.getState().loadProjectDashboards("project-2");

    answerFirst([saved("d1", "First project")]);
    await first;

    expect(store.getState().dashboards.map((dashboard) => dashboard.name)).toEqual([
      "Second project",
    ]);
  });

  it("adds a dashboard made on the backend without touching unsaved edits", async () => {
    vi.mocked(putDashboard).mockReset().mockResolvedValue(2);
    vi.mocked(deleteDashboard).mockReset();
    vi.mocked(listDashboards).mockResolvedValueOnce([saved("d1", "Mine")]);
    await store.getState().loadProjectDashboards("project-1");
    const stop = store.subscribe((state) => dashboardSync.update(state.dashboards, "project-1"));
    store.getState().renameDashboard("d1", "Mine, edited");

    store.getState().addLoadedDashboard("project-1", saved("d2", "From Rai"));
    store.getState().addLoadedDashboard("project-1", saved("d2", "From Rai"));
    await dashboardSync.flush();

    expect(store.getState().dashboards.map((dashboard) => dashboard.name)).toEqual([
      "From Rai",
      "Mine, edited",
    ]);
    expect(
      vi.mocked(putDashboard).mock.calls.map(([, dashboard]) => dashboard.name),
      "only the edit is saved, not the dashboard the backend made",
    ).toEqual(["Mine, edited"]);
    expect(deleteDashboard).not.toHaveBeenCalled();

    store.getState().renameDashboard("d2", "Renamed");
    await dashboardSync.flush();
    stop();
    expect(
      vi.mocked(putDashboard).mock.lastCall?.[2],
      "a later save quotes the version the backend gave",
    ).toBe(saved("d2", "From Rai").version);
  });

  it("does not add a dashboard to another project", () => {
    store.getState().addLoadedDashboard("project-2", saved("d2", "From Rai"));

    expect(store.getState().dashboards).toEqual([]);
  });

  it("puts the backend's copy in place of a dashboard, and forgets its undo steps", () => {
    const { dashboard } = created();
    store.getState().renameDashboard(dashboard.id, "Renamed");

    store.getState().replaceDashboard({ ...dashboard, name: "From the backend" });

    expect(store.getState().dashboards[0].name).toBe("From the backend");
    expect(store.getState().dashboardHistory[dashboard.id]).toBeUndefined();
  });
});

describe("freezing a dashboard", () => {
  const run = (number: number): Run => ({
    id: `base/r${number}`,
    scenario: "base",
    scenarioLabel: "Base",
    label: `Base #${number}`,
    block: null,
    playbookName: null,
    shortId: "1a2b3c4d",
    submittedAt: "2026-12-04T09:00:00Z",
    finishedAt: null,
    running: false,
  });
  const RUNS = [run(1), run(2)];

  function frozenOf(id: string) {
    const frozen = store.getState().freezeDashboard(id, RUNS, { name: "Board", note: "" });
    if (!frozen) throw new Error("not frozen");
    return frozen;
  }

  const stored = (id: string) => store.getState().dashboards.find((item) => item.id === id);

  it("saves the copy next to its parent and opens it", () => {
    const { dashboard } = created();
    const frozen = frozenOf(dashboard.id);

    expect(store.getState().dashboards.map((item) => item.id)).toEqual([frozen.id, dashboard.id]);
    expect(frozen.result).toBe("base/r2");
    expect(frozen.frozen?.parentId).toBe(dashboard.id);
    expect(store.getState().selectedDashboardId).toBe(frozen.id);
  });

  it("freezes a built-in dashboard without copying it to the user's own", () => {
    const frozen = frozenOf(BUILT_IN_DASHBOARDS[0].id);

    expect(store.getState().dashboards.map((item) => item.id)).toEqual([frozen.id]);
    expect(frozen.frozen?.parentId).toBe(BUILT_IN_DASHBOARDS[0].id);
  });

  it("does not freeze a frozen dashboard", () => {
    const { dashboard } = created();
    const frozen = frozenOf(dashboard.id);

    expect(
      store.getState().freezeDashboard(frozen.id, RUNS, { name: "Again", note: "" }),
    ).toBeNull();
  });

  it("refuses every edit of a frozen dashboard", () => {
    const { dashboard, tabId } = created();
    const frozen = frozenOf(dashboard.id);
    const before = JSON.stringify(stored(frozen.id));

    store.getState().renameDashboard(frozen.id, "Other");
    store.getState().setRunRef(frozen.id, {}, "result", "base/r1");
    store.getState().addItem(frozen.id, tabId, newNoteItem());
    store.getState().addTab(frozen.id);

    expect(JSON.stringify(stored(frozen.id)), "a frozen dashboard never changes").toBe(before);
  });

  it("keeps a copy's name within the length the backend accepts", () => {
    const { dashboard } = created();
    store.getState().renameDashboard(dashboard.id, "n".repeat(MAX_NAME_LENGTH));

    const copy = store.getState().duplicateDashboard(dashboard.id);

    expect(copy?.name.length).toBe(MAX_NAME_LENGTH);
    expect(copy?.name.endsWith(" (copy)")).toBe(true);
  });

  it("duplicates a frozen dashboard whose built-in parent was removed, naming the copy after the frozen one", () => {
    const { dashboard } = created();
    const frozen = frozenOf(dashboard.id);
    store.getState().replaceDashboard({
      ...frozen,
      frozen: { ...frozen.frozen!, parentId: "system-overview" },
    });

    const copy = store.getState().duplicateFrozenAsLive(frozen.id);

    expect(copy?.frozen).toBeUndefined();
    expect(copy?.name).toBe("Board (copy)");
  });

  it("duplicates as a live dashboard named after the parent, runs still locked", () => {
    const { dashboard } = created();
    const frozen = frozenOf(dashboard.id);
    const copy = store.getState().duplicateFrozenAsLive(frozen.id);

    expect(copy?.frozen).toBeUndefined();
    expect(copy?.name).toBe("Untitled dashboard (copy)");
    expect(copy?.result).toBe("base/r2");
    expect(store.getState().selectedDashboardId).toBe(copy?.id);
    expect(store.getState().duplicateFrozenAsLive(dashboard.id), "a live dashboard").toBeNull();
  });
});
