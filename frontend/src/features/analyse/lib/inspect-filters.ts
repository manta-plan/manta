// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { createContext, useContext } from "react";

// The filters a tab's filter elements apply: one set of snapshot field (period,
// weather_year, …), bus, country and carrier filters for the elements of the
// tab. An element's query follows the ones it has a placeholder for
// ({{snapshot}}, {{buses}}, {{carriers}}); a country filter narrows the buses.

/** A filter on one snapshot field: `snapshot:period`, `snapshot:weather_year`. */
export type SnapshotDimension = `snapshot:${string}`;

export type FilterDimension = "bus" | "country" | "carrier" | SnapshotDimension;

const SNAPSHOT_PREFIX = "snapshot:";

export const snapshotDimension = (field: string): SnapshotDimension => `${SNAPSHOT_PREFIX}${field}`;

/** The snapshot field a dimension filters, or null for the bus, country and carrier filters. */
export function dimensionField(dimension: FilterDimension): string | null {
  return dimension.startsWith(SNAPSHOT_PREFIX) ? dimension.slice(SNAPSHOT_PREFIX.length) : null;
}

/** What a filter element can filter by on a record with these snapshot fields. */
export function filterDimensions(fields: string[]): FilterDimension[] {
  return [...fields.map(snapshotDimension), "carrier", "country", "bus"];
}

/** A filter element saved as a legacy `period` filter filters the `period` field. */
export function upgradeDimension(dimension: FilterDimension): FilterDimension {
  return (dimension as string) === "period" ? snapshotDimension("period") : dimension;
}

/** How a snapshot field's filter combines its values besides keeping one: their weighted sum or weighted average. */
export type FieldTotal = "sum" | "average";

/** A snapshot field filter: one value, or the sum or average of all of them. */
export type FieldFilter = { mode: "value"; value: string } | { mode: FieldTotal };

export interface InspectFilters {
  /** Each filtered snapshot field's filter (`{period: {mode: "value", value: "2030"}}`); a field left out keeps its first value. */
  snapshot: Readonly<Record<string, FieldFilter>>;
  buses: string[];
  countries: string[];
  carriers: string[];
}

export const EMPTY_FILTERS: InspectFilters = {
  snapshot: {},
  buses: [],
  countries: [],
  carriers: [],
};

/** A value that no row has: a filter that keeps nothing. */
export const NO_MATCH = "(no match)";

export type FilterControl = "dropdown" | "multi" | "slider";

export const FILTER_CONTROL_LABELS: Record<FilterControl, string> = {
  dropdown: "Dropdown",
  multi: "Multi-select",
  slider: "Slider",
};

/** Whether a control fits a dimension: a snapshot field's value is one of an ordered few, the rest are unordered sets. */
export function controlAvailable(dimension: FilterDimension, control: FilterControl): boolean {
  if (dimensionField(dimension) !== null) return control !== "multi";
  return control !== "slider";
}

/** The first control that fits, for when a dimension change leaves the chosen one without. */
export function fittingControl(dimension: FilterDimension, control: FilterControl): FilterControl {
  if (controlAvailable(dimension, control)) return control;
  return dimensionField(dimension) !== null ? "slider" : "multi";
}

/**
 * What a filter element has picked: the values it keeps, null for all of
 * them, and an empty list for none. A snapshot field's filter keeps one value
 * (null: its first), or picks a total of all of them.
 */
export type FilterSelection = string[] | FieldTotal | null;

/** A bus, country or carrier selection: those have no totals. */
export function listSelection(selection: FilterSelection): string[] | null {
  if (typeof selection === "string")
    throw new Error(`Only snapshot field filters take a ${selection}`);
  return selection;
}

const sameFilter = (a: FieldFilter, b: FieldFilter) =>
  a.mode === b.mode && (a.mode !== "value" || a.value === (b as typeof a).value);

export interface DimensionFilter {
  dimension: FilterDimension;
  selection: FilterSelection;
}

function intersect(current: string[], next: string[]): string[] {
  const kept = current.filter((value) => next.includes(value));
  return kept.length > 0 ? kept : [NO_MATCH];
}

function addList(current: string[], selection: string[]): string[] {
  const picked = selection.length > 0 ? selection : [NO_MATCH];
  return current.length === 0 ? picked : intersect(current, picked);
}

/** The filters that every element filter of a tab asks for together: two on one dimension both hold. */
export function combineFilters(filters: DimensionFilter[]): InspectFilters {
  return filters.reduce<InspectFilters>((combined, { dimension, selection }) => {
    if (selection === null) return combined;
    const field = dimensionField(dimension);
    if (field !== null) {
      const next: FieldFilter =
        typeof selection === "string"
          ? { mode: selection }
          : { mode: "value", value: selection[0] ?? NO_MATCH };
      const current = combined.snapshot[field];
      return {
        ...combined,
        snapshot: {
          ...combined.snapshot,
          [field]:
            current === undefined || sameFilter(current, next)
              ? next
              : { mode: "value", value: NO_MATCH },
        },
      };
    }
    const list = listSelection(selection)!;
    switch (dimension) {
      case "bus":
        return { ...combined, buses: addList(combined.buses, list) };
      case "country":
        return { ...combined, countries: addList(combined.countries, list) };
      default:
        return { ...combined, carriers: addList(combined.carriers, list) };
    }
  }, EMPTY_FILTERS);
}

export function activeDimensions(filters: InspectFilters): FilterDimension[] {
  return [
    ...Object.keys(filters.snapshot).map(snapshotDimension),
    ...(filters.buses.length > 0 ? ["bus" as const] : []),
    ...(filters.countries.length > 0 ? ["country" as const] : []),
    ...(filters.carriers.length > 0 ? ["carrier" as const] : []),
  ];
}

// Carrier groups an analyst would filter by. Each matches the carrier and
// technology labels the elements use.
export const CARRIER_GROUPS: { id: string; label: string; color: string; match: string[] }[] = [
  {
    id: "solar",
    label: "Solar",
    color: "#f9d002",
    match: ["solar-pv-utility", "solar-pv-rooftop", "Solar PV", "solar"],
  },
  { id: "onwind", label: "Onshore wind", color: "#235ebc", match: ["Onshore Wind", "onwind"] },
  { id: "offwind", label: "Offshore wind", color: "#6895dd", match: ["offwind", "Offshore Wind"] },
  {
    id: "hydro",
    label: "Hydro",
    color: "#298c81",
    match: ["hydro", "run of river", "hydro-phs", "hydro-phs-pure", "Pumped Hydro"],
  },
  { id: "nuclear", label: "Nuclear", color: "#ff8c00", match: ["nuclear", "Nuclear", "uranium"] },
  {
    id: "gas",
    label: "Gas",
    color: "#e05b09",
    match: ["gas", "Gas CCGT", "gas boiler", "biogas", "CCGT", "OCGT"],
  },
  { id: "coal", label: "Coal & lignite", color: "#545454", match: ["coal", "Coal", "lignite"] },
  {
    id: "oil",
    label: "Oil",
    color: "#aaaaaa",
    match: ["oil", "oil primary", "land transport oil", "shipping oil", "kerosene for aviation"],
  },
  {
    id: "biomass",
    label: "Biomass",
    color: "#dd88cc",
    match: ["biomass", "solid biomass", "biomass final energy demand"],
  },
  {
    id: "hydrogen",
    label: "Hydrogen",
    color: "#bf13a0",
    match: [
      "H2",
      "H2 Store",
      "H2 pipeline",
      "H2 Electrolysis",
      "import H2",
      "H2 exogenous demand",
      "Fischer-Tropsch",
    ],
  },
  {
    id: "battery",
    label: "Battery",
    color: "#ace37f",
    match: ["Battery Storage", "home battery", "battery"],
  },
  {
    id: "grid",
    label: "Grid",
    color: "#70af1d",
    match: ["AC", "DC", "electricity distribution grid", "electricity"],
  },
];

const GROUP_BY_LABEL = new Map(
  CARRIER_GROUPS.flatMap((group) =>
    group.match.map((label) => [label.toLowerCase(), group.id] as const),
  ),
);

export function carrierGroupOf(label: string): string | null {
  const key = label.toLowerCase();
  const exact = GROUP_BY_LABEL.get(key);
  if (exact) return exact;
  // Labels like "Battery Fleet — North" or "Pumped Hydro — Site A".
  return (
    CARRIER_GROUPS.find((group) => group.match.some((match) => key.startsWith(match.toLowerCase())))
      ?.id ?? null
  );
}

/** Whether a carrier-labelled row survives the carrier filter. */
export function carrierAllowed(filters: InspectFilters, label: string) {
  if (filters.carriers.length === 0) return true;
  const group = carrierGroupOf(label);
  return group !== null && filters.carriers.includes(group);
}

export interface InspectFilterContextValue {
  filters: InspectFilters;
  /** Every bus filters can pick from, for bus shares. */
  allBuses: string[];
}

export const InspectFilterContext = createContext<InspectFilterContextValue>({
  filters: EMPTY_FILTERS,
  allBuses: [],
});

export function useInspectFilters() {
  return useContext(InspectFilterContext);
}
