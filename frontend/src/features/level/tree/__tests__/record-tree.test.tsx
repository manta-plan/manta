// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

// @vitest-environment happy-dom

import { act, useImperativeHandle, type Ref } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useLevelStore } from "../../level-store";
import { RecordTree } from "../record-tree";

const { scrollTo, page, nodes } = vi.hoisted(() => {
  const row = (id: string, pageId: string) => ({ id, name: id, kind: "ctype", pageId });
  return {
    scrollTo: vi.fn<(id: string) => void>(),
    page: { id: "component:Load" },
    nodes: [row("generators", "component:Generator"), row("loads", "component:Load")],
  };
});

vi.mock("react-arborist", () => ({
  Tree: ({ ref }: { ref: Ref<unknown> }) => {
    useImperativeHandle(ref, () => ({ visibleNodes: nodes, openParents: () => {}, scrollTo }));
    return null;
  },
}));
vi.mock("../tree-reveal", () => ({
  shownRowOf: (_rows: unknown, pageId: string) =>
    nodes.find((node) => node.pageId === pageId)?.id ?? null,
}));
vi.mock("../tree-nodes", () => ({ buildTree: () => nodes }));
vi.mock("../tree-queries", () => ({}));
vi.mock("../record-search", () => ({ RecordSearchBox: () => null }));
vi.mock("../../scenarios/shown-scenario-note", () => ({ ShownScenarioNote: () => null }));
vi.mock("../../map-graph/map-graph-data", () => ({ useLocationCountries: () => READY }));
vi.mock("../../periods", () => ({ usePeriods: () => ({ periods: [], period: "2030" }) }));
vi.mock("../../../project/lib/use-element-size", () => ({
  useElementSize: () => [() => {}, { width: 200, height: 200 }],
}));
vi.mock("../../../project/lib/use-record-page", () => ({
  useOpenRecordPage: () => () => {},
  useOpenRecordPageId: () => page.id,
}));
vi.mock("../../../project/lib/record-data", () => ({
  useShownData: () => READY,
  useShownHandle: () => ({ handle: null }),
}));
vi.mock("../../../project/store/project-store", () => ({
  useProjectStore: (select: (state: object) => unknown) => select({ record: {} }),
}));

const READY = { status: "ready", data: {} };

let root: Root;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  scrollTo.mockClear();
  page.id = "component:Load";
  root = createRoot(document.body.appendChild(document.createElement("div")));
  act(() => root.render(<RecordTree />));
});

afterEach(() => {
  act(() => root.unmount());
  useLevelStore.getState().resetForProject();
  vi.unstubAllGlobals();
});

it("shows a row each time it is asked for, then follows the open level again", () => {
  const { revealInTree, resetForLevel } = useLevelStore.getState();
  expect(scrollTo.mock.calls, "the open level").toEqual([["loads"]]);

  act(() => revealInTree("component:Generator"));
  act(() => revealInTree("component:Generator"));
  expect(scrollTo.mock.calls.slice(1), "the user may have scrolled in between").toEqual([
    ["generators"],
    ["generators"],
  ]);

  act(() => resetForLevel("component:Load"));
  expect(scrollTo.mock.lastCall, "another level has opened").toEqual(["loads"]);
});
