// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import type { RunRefs } from "../lib/run-source";
import type { ElementSetItem, FilterSettings, ItemLayout } from "../lib/element-sets";

/** One tab of a dashboard: a label and its elements, in the order the grid flows them. */
export interface DashboardTab extends RunRefs {
  id: string;
  label: string;
  items: ElementSetItem[];
}

/** What a frozen dashboard keeps besides its content: where it came from and when, and the names of its runs. */
export interface FrozenInfo {
  /** The dashboard it was frozen from, which may since be deleted. */
  parentId: string;
  /** ISO time of the freeze. */
  frozenAt: string;
  note: string;
  /** Run id to run name as they were at the freeze, for when a run is no longer listed. */
  runLabels: Record<string, string>;
}

/**
 * A page of tabs of elements. `result` and `comparison` name the runs it shows:
 * `latest:<scenario>` for the newest run of a scenario, or a run's id.
 */
export interface Dashboard {
  id: string;
  name: string;
  result: string;
  comparison: string | null;
  tabs: DashboardTab[];
  /** Set on a frozen copy, whose layout and runs never change. */
  frozen?: FrozenInfo;
}

/** What an edit of a dashboard can change, and so what undo restores. */
export type DashboardContent = Pick<Dashboard, "name" | "tabs" | "result" | "comparison">;

export const DEFAULT_RESULT_REF = "latest:base";

/** Built-in dashboards: fixed pages every project has, copied to the user's own before any change. */
export interface BuiltInDashboard extends Dashboard {
  description: string;
}

/** What a built-in tab lists: the id of a built-in element, or the settings of a filter that narrows the tab. */
type BuiltInTabItem = string | (FilterSettings & ItemLayout);

const half = { cols: 6 };
const halfChart = { cols: 6, height: 360 };
const halfTall = { cols: 6, height: 460 };

function builtInTab(
  dashboardId: string,
  label: string,
  tabItems: BuiltInTabItem[],
  layout: Record<string, ItemLayout> = {},
): DashboardTab {
  const id = label.toLowerCase().replace(/[^a-z0-9]+/g, "-");
  return {
    id,
    label,
    items: tabItems.map((entry): ElementSetItem => {
      if (typeof entry !== "string")
        return { id: `${dashboardId}:${id}:filter-${entry.dimension}`, kind: "filter", ...entry };
      return {
        id: `${dashboardId}:${id}:${entry}`,
        kind: "preset",
        elementId: entry,
        ...layout[entry],
      };
    }),
  };
}

function builtInDashboard(
  id: string,
  name: string,
  description: string,
  tabs: Array<[label: string, items: BuiltInTabItem[], layout?: Record<string, ItemLayout>]>,
): BuiltInDashboard {
  return {
    id,
    name,
    description,
    result: DEFAULT_RESULT_REF,
    comparison: null,
    tabs: tabs.map(([label, items, layout]) => builtInTab(id, label, items, layout)),
  };
}

export const BUILT_IN_DASHBOARDS: BuiltInDashboard[] = [
  builtInDashboard(
    "energy-system",
    "Energy system",
    "The pre-built overview, from energy balance to impacts",
    [
      [
        "Energy balance",
        [
          {
            dimension: "week",
            control: "slider",
            label: "Week",
            selection: ["1"],
            required: true,
            cols: 6,
          },
          { dimension: "country", control: "multi", label: "Country", selection: null, cols: 6 },
          "renewable-share-last-period",
          "storage-reliance-last-period",
          "balance-by-bus-carrier-last-period",
          "electricity-balance-per-period",
          "electricity-balance-by-location-last-period",
          "net-imports-and-flows-last-period",
          "branch-flows-last-period",
          "generator-supply",
          "withdrawal",
          "energy-flow",
          "weekly-power-balance",
        ],
        {
          "renewable-share-last-period": half,
          "storage-reliance-last-period": half,
          "balance-by-bus-carrier-last-period": halfChart,
          "electricity-balance-per-period": halfChart,
          "net-imports-and-flows-last-period": halfTall,
          "branch-flows-last-period": halfTall,
          "generator-supply": halfChart,
          withdrawal: halfChart,
          "energy-flow": { height: 520 },
        },
      ],
      [
        "Economic impact",
        [
          {
            dimension: "bus_carrier",
            control: "dropdown",
            label: "Sector",
            selection: ["AC"],
            required: true,
          },
          "system-cost-per-period",
          "total-cost",
          "capex-total",
          "opex-total",
          "cost-per-mwh",
          "cost-by-component",
          "cost-by-carrier",
          "average-price-per-period",
          "price-map-last-period",
          "price-over-time",
          "capture-price-last-period",
          "revenue-by-carrier-last-period",
          "lcoe-last-period",
          "price-duration-system",
          "price-duration-by-location",
          "price-violin-last-period",
          { dimension: "time", control: "range", label: "Time", selection: null },
          "merit-order-last-period",
        ],
        {
          "total-cost": half,
          "capex-total": half,
          "opex-total": half,
          "cost-per-mwh": half,
          "cost-by-component": halfChart,
          "cost-by-carrier": halfChart,
          "average-price-per-period": halfTall,
          "price-map-last-period": halfTall,
          "capture-price-last-period": halfChart,
          "revenue-by-carrier-last-period": halfChart,
          "price-duration-system": halfChart,
          "price-duration-by-location": halfChart,
        },
      ],
      [
        "Dispatch decisions",
        [
          { dimension: "time", control: "range", label: "Time", selection: null, cols: 5 },
          { dimension: "bus_carrier", control: "multi", label: "Sector", selection: null, cols: 3 },
          { dimension: "carrier", control: "multi", label: "Carrier", selection: null, cols: 4 },
          "power-balance",
          "capacity-factor-over-time",
          "curtailed-energy",
          "curtailed-share-of-available",
          "average-capacity-factor",
          "storage-filling-level",
          "average-storage-filling-level",
          "residual-load-duration",
          "residual-load-by-hour-and-day",
          "load-shedding-over-time",
          "unserved-energy",
          "unserved-share-of-demand",
          "line-utilisation-map",
          "link-utilisation-map",
          "link-line-utilisation",
          "captive-link-utilisation",
          "capacity-factor-remaining-assets",
          "dispatch-stack",
          "load",
        ],
        {
          "curtailed-energy": half,
          "curtailed-share-of-available": half,
          "residual-load-duration": halfChart,
          "residual-load-by-hour-and-day": halfChart,
          "unserved-energy": half,
          "unserved-share-of-demand": half,
          "line-utilisation-map": halfTall,
          "link-utilisation-map": halfTall,
        },
      ],
      [
        "Investment decisions",
        [
          "installed-renewables-last-period",
          "generation-capacity-last-period",
          "capacity-per-period",
          "capacity-per-period-table",
          "capacity-by-component-last-period",
          "generator-capacity-by-location",
          "link-capacity-by-location",
          "storage-power-by-location",
          "storage-energy-by-location",
        ],
        {
          "installed-renewables-last-period": half,
          "generation-capacity-last-period": half,
          "capacity-per-period": { cols: 6, height: 440 },
          "capacity-per-period-table": { cols: 6, height: 440 },
          "generator-capacity-by-location": halfChart,
          "link-capacity-by-location": halfChart,
          "storage-power-by-location": halfChart,
          "storage-energy-by-location": halfChart,
        },
      ],
      [
        "Auxiliary impacts",
        [
          "cumulative-emissions",
          "co2-price-last-period",
          "land-use-binding-last-period",
          "emissions-by-period",
          "emissions-map-last-period",
          "co2-price-by-period",
          "land-use-used-last-period",
          "land-use-limited-map-last-period",
          "curtailment",
        ],
        {
          "emissions-by-period": halfTall,
          "emissions-map-last-period": halfTall,
          "land-use-used-last-period": halfTall,
          "land-use-limited-map-last-period": halfTall,
        },
      ],
    ],
  ),
];

/** Built-in dashboards that were removed; a link to one goes to the pre-built dashboard instead. */
const RETIRED_BUILT_IN_DASHBOARD_IDS = [
  "system-overview",
  "system-costs",
  "power-dispatch",
  "emissions",
];

export const isRetiredBuiltInDashboard = (id: string | null) =>
  id !== null && RETIRED_BUILT_IN_DASHBOARD_IDS.includes(id);

export function builtInDashboardById(id: string | null) {
  return BUILT_IN_DASHBOARDS.find((dashboard) => dashboard.id === id) ?? null;
}

/** A run reference as people read it: "Latest Base" for `latest:base`, otherwise as given. */
export function runRefLabel(ref: string): string {
  if (!ref.startsWith("latest:")) return ref;
  const scenario = ref.slice("latest:".length).replace(/[-_]+/g, " ").trim();
  return `Latest ${scenario ? scenario[0].toUpperCase() + scenario.slice(1) : ""}`.trim();
}

/** A tab id no other tab of the dashboard has. */
export function newTabId(): string {
  return `tab-${crypto.randomUUID()}`;
}

/** The longest name the backend keeps for a dashboard or a saved element. */
export const MAX_NAME_LENGTH = 256;

/** A dashboard id; the backend keeps a dashboard under the id it was made with, so it is a UUID. */
export function newDashboardId(): string {
  return crypto.randomUUID();
}

export function newDashboard(name = "Untitled dashboard"): Dashboard {
  return {
    id: newDashboardId(),
    name,
    result: DEFAULT_RESULT_REF,
    comparison: null,
    tabs: [{ id: newTabId(), label: "Overview", items: [] }],
  };
}

/** The tab a dashboard shows: the one chosen in `activeTabIds`, else its first. */
export function activeTabOf(
  dashboard: Dashboard,
  activeTabIds: Record<string, string>,
): DashboardTab {
  return dashboard.tabs.find((tab) => tab.id === activeTabIds[dashboard.id]) ?? dashboard.tabs[0];
}
