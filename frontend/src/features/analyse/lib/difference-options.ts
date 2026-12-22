// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import type { CustomQuery } from "./custom-query";
import { BUILT_IN_ELEMENT_SPECS, follow } from "./built-in-element-specs";

// What the "Difference between runs" element can compare, by the view it
// draws: each option is a query run for both runs, so the options are the
// built-in elements' own queries where there is one.

export const DIFFERENCE_ELEMENT_ID = "run-difference";

export type DifferenceView = "bars" | "time" | "map";

export interface DifferenceOption {
  id: string;
  label: string;
  query: CustomQuery;
}

const builtIn = (id: string, label?: string): DifferenceOption => ({
  id,
  label: label ?? BUILT_IN_ELEMENT_SPECS[id].label,
  query: BUILT_IN_ELEMENT_SPECS[id].query,
});

const query = (
  table: string,
  aggregate: CustomQuery["aggregate"],
  groupBy: string[],
): CustomQuery => ({
  table,
  aggregate,
  groupBy,
  where: follow("period", "locations", "carriers"),
  orderBy: null,
  limit: null,
});

export const DIFFERENCE_VIEWS: { value: DifferenceView; label: string }[] = [
  { value: "bars", label: "Bars" },
  { value: "time", label: "Time series" },
  { value: "map", label: "Map" },
];

export const DIFFERENCE_OPTIONS: Record<DifferenceView, DifferenceOption[]> = {
  bars: [
    {
      id: "installed-capacity",
      label: "Installed capacity by carrier",
      query: query("capacity", "sum", ["carrier"]),
    },
    builtIn("generator-supply"),
    builtIn("energy-capacity", "Storage energy capacity by carrier"),
    builtIn("withdrawal"),
    builtIn("curtailment"),
    builtIn("emissions-by-carrier"),
    {
      id: "cost-by-carrier",
      label: "System cost by carrier",
      query: query("carrier_costs", "sum", ["carrier"]),
    },
  ],
  time: [
    builtIn("load"),
    { id: "net-dispatch", label: "Net dispatch", query: query("dispatch", "avg", ["snapshot"]) },
  ],
  map: [
    builtIn("price-map-by-location"),
    {
      id: "capacity-by-location",
      label: "Installed capacity by location",
      query: query("capacity", "sum", ["location"]),
    },
    {
      id: "supply-by-location",
      label: "Generator supply by location",
      query: query("supply", "sum", ["location"]),
    },
  ],
};

/** The option of a view by id, the view's first when the id belongs to another view. */
export function differenceOption(view: DifferenceView, id: string | undefined): DifferenceOption {
  const options = DIFFERENCE_OPTIONS[view];
  return options.find((option) => option.id === id) ?? options[0];
}
