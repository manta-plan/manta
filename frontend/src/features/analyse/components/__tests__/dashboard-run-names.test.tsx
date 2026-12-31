// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

// @vitest-environment happy-dom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useProjectStore } from "../../../project/store/project-store";
import type { Dashboard } from "../../data/dashboards";
import { querySql, type CustomQuery, type QueryResult } from "../../lib/custom-query";
import type { CustomItem } from "../../lib/element-sets";
import { queryTableInfo } from "../../lib/record-result-source";
import { BUILT_IN_QUERIES } from "../../lib/result-queries";
import { runName } from "../../lib/run-refs";
import type { Run, RunRefs } from "../../lib/run-source";
import { DashboardWorkspace } from "../dashboard-workspace";

const run = (scenario: string, scenarioLabel: string, shortId: string): Run => ({
  id: `${scenario}-run`,
  scenario,
  scenarioLabel,
  label: scenarioLabel,
  block: null,
  playbookName: "Long-term planning",
  shortId,
  submittedAt: "2026-12-01T09:00:00Z",
  finishedAt: "2026-12-01T10:00:00Z",
  running: false,
});

const BASE = run("base", "Base case", "1a2b3c4d");
const WIND = run("wind", "High wind", "5e6f7a8b");
const TABLES = BUILT_IN_QUERIES.map(queryTableInfo);

/** The value each run's query answers with; a run left out has no value. */
const answers = vi.hoisted(() => ({ values: {} as Record<string, number> }));

vi.mock("../../lib/use-runs", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../lib/use-runs")>()),
  useRuns: () => [BASE, WIND],
  useFrozenLabel: () => (ref: string) => runName(ref === WIND.id ? WIND : BASE),
  useFollowNewRuns: () => {},
}));

vi.mock("../../lib/use-result-data", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../lib/use-result-data")>()),
  useLoadResultCatalogue: () => ({
    status: "ready",
    catalogue: { results: [BASE, WIND], periods: [], tables: TABLES },
  }),
  useSolvedPeriods: () => null,
  useResultQuery: (query: CustomQuery | null, resultId: string | null) => {
    if (!query || !resultId) return { status: "loading" };
    const data: QueryResult = {
      table: TABLES[0],
      xColumn: null,
      seriesColumn: null,
      xLabels: [""],
      series: [{ name: "value", values: [answers.values[resultId] ?? null] }],
    };
    return { status: "ready", data, isRefreshing: false };
  },
}));

const QUERY: CustomQuery = {
  table: TABLES[0].name,
  aggregate: "sum",
  groupBy: [],
  where: [],
  orderBy: null,
  limit: null,
};

const TITLE = "Operational expenditure";

const numberCard = (refs: RunRefs = {}): CustomItem => ({
  id: "card",
  kind: "custom",
  title: TITLE,
  subtitle: "Sum",
  mode: "builder",
  sql: querySql(QUERY),
  query: QUERY,
  chart: "number",
  mapViewState: { longitude: 0, latitude: 0, zoom: 1, bearing: 0, pitch: 0 },
  ...refs,
});

let root: Root;
let container: HTMLElement;

/** Opens a dashboard that follows the latest base run, with one number card on its one tab. */
function open({
  tab = {},
  card = {},
  ...dashboard
}: { tab?: RunRefs; card?: RunRefs } & Partial<Dashboard> = {}) {
  useProjectStore.setState({
    dashboardsStatus: "ready",
    showScenario: () => Promise.resolve(),
    dashboards: [
      {
        id: "d",
        name: "Costs",
        result: "latest:base",
        comparison: null,
        tabs: [{ id: "t", label: "Overview", items: [numberCard(card)], ...tab }],
        ...dashboard,
      },
    ],
  });
  act(() => root.render(<DashboardWorkspace pageId="d" />));
}

function cardTitle() {
  return container.querySelector("main section .truncate")?.textContent;
}

function resultsLine() {
  const lines = [...container.querySelectorAll("main section div")].map((div) => div.textContent);
  return lines.find((text) => text?.startsWith("Results of")) ?? null;
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  answers.values = { [BASE.id]: 12, [WIND.id]: 10 };
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

describe("the run's name on an element", () => {
  it.each<[string, Parameters<typeof open>[0]]>([
    ["takes the dashboard's run", {}],
    ["is locked to the run the dashboard shows", { card: { result: BASE.id } }],
    ["takes its tab's own run", { tab: { result: WIND.id } }],
    [
      "compares with nothing on a dashboard that compares",
      { comparison: WIND.id, card: { comparison: null } },
    ],
    [
      "is on a frozen dashboard",
      {
        result: BASE.id,
        frozen: { parentId: "p", frozenAt: "2026-12-02", note: "", runLabels: {} },
      },
    ],
  ])("is left out when the element %s", (_case, dashboard) => {
    open(dashboard);
    expect(cardTitle(), "the page's header names the run").toBe(TITLE);
    expect(resultsLine(), "the number card does not repeat it").toBeNull();
  });

  it.each<[string, Parameters<typeof open>[0], Run]>([
    ["has a run of its own", { card: { result: WIND.id } }, WIND],
    [
      "shows the dashboard's run on a tab with another",
      { tab: { result: WIND.id }, card: { result: BASE.id } },
      BASE,
    ],
    ["falls back to the first result", { result: "latest:gone" }, BASE],
  ])("is once in the title when the element %s", (_case, dashboard, shown) => {
    open(dashboard);
    expect(cardTitle()).toBe(`${TITLE}: ${runName(shown)}`);
    expect(resultsLine(), "the title already names the run").toBeNull();
  });

  it("is beside the change in a comparison", () => {
    open({ comparison: WIND.id });
    expect(cardTitle()).toBe(TITLE);
    expect(container.querySelector("main section")?.textContent).toContain(`vs ${runName(WIND)}`);
    expect(resultsLine()).toBeNull();
  });

  it("stays under the number in a comparison whose change is not known", () => {
    answers.values = { [BASE.id]: 12 };
    open({ comparison: WIND.id });
    expect(cardTitle()).toBe(TITLE);
    expect(resultsLine()).toBe(`Results of ${runName(BASE)}`);
  });
});
