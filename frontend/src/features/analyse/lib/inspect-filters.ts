// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { createContext, useContext } from "react";

// The filters a tab's filter elements apply: one set of period, bus, country
// and carrier filters for the elements of the tab. An element's query follows the
// ones it has a placeholder for ({{period}}, {{buses}}, {{carriers}}); a
// country filter narrows the buses.

export type FilterDimension =
  | "period"
  | "bus"
  | "country"
  | "carrier"
  | "bus_carrier"
  | "time"
  | "week"
  | "month";

export const FILTER_DIMENSIONS: FilterDimension[] = [
  "period",
  "time",
  "week",
  "month",
  "carrier",
  "bus_carrier",
  "country",
  "bus",
];

/** A bus property or a dimension of the results, for the label placeholder. */
export const FILTER_DIMENSION_DESCRIPTIONS: Record<FilterDimension, string> = {
  period: "period",
  bus: "bus",
  country: "bus country",
  carrier: "carrier",
  bus_carrier: "sector",
  time: "time",
  week: "week",
  month: "month",
};

export const FILTER_DIMENSION_PLURALS: Record<FilterDimension, string> = {
  period: "periods",
  bus: "buses",
  country: "countries",
  carrier: "carriers",
  bus_carrier: "sectors",
  time: "time ranges",
  week: "weeks",
  month: "months",
};

export interface InspectFilters {
  /** One investment period (`'2030'`), or null for all of them. */
  period: string | null;
  buses: string[];
  countries: string[];
  carriers: string[];
  /** The carriers of the buses (AC, H2, heat, …): the sectors. */
  busCarriers: string[];
  /** The days of the year to keep, first and last (1 to 366), or null for the whole year. */
  timeRange: [number, number] | null;
  /** The week of the year to keep (1 to 53, counted from 1 January), or null for the whole year. */
  week: number | null;
  /** The month of the year to keep (1 to 12), or null for the whole year. */
  month: number | null;
}

export const EMPTY_FILTERS: InspectFilters = {
  period: null,
  buses: [],
  countries: [],
  carriers: [],
  busCarriers: [],
  timeRange: null,
  week: null,
  month: null,
};

/** A value that no row has: a filter that keeps nothing. */
export const NO_MATCH = "(no match)";

export type FilterControl = "dropdown" | "multi" | "slider" | "range";

export const FILTER_CONTROL_LABELS: Record<FilterControl, string> = {
  dropdown: "Dropdown",
  multi: "Multi-select",
  slider: "Slider",
  range: "Range slider",
};

/** Whether a control fits a dimension: a period is one of an ordered few, the rest are unordered sets. */
export function controlAvailable(dimension: FilterDimension, control: FilterControl): boolean {
  if (dimension === "time") return control === "range";
  if (control === "range") return false;
  if (dimension === "period" || dimension === "week" || dimension === "month")
    return control !== "multi";
  return control !== "slider";
}

/** The first control that fits, for when a dimension change leaves the chosen one without. */
export function fittingControl(dimension: FilterDimension, control: FilterControl): FilterControl {
  if (controlAvailable(dimension, control)) return control;
  if (dimension === "time") return "range";
  return dimension === "period" || dimension === "week" || dimension === "month"
    ? "slider"
    : "multi";
}

/**
 * What a filter element has picked: the values it keeps, null for all of
 * them, and an empty list for none.
 */
export type FilterSelection = string[] | null;

export interface DimensionFilter {
  dimension: FilterDimension;
  selection: FilterSelection;
}

/** The selection after a value is switched on or off; everything switched on is all, which is null. */
export function toggleSelection(
  values: string[],
  selection: FilterSelection,
  value: string,
): FilterSelection {
  const picked = selection ?? values;
  const next = picked.includes(value)
    ? picked.filter((item) => item !== value)
    : values.filter((item) => item === value || picked.includes(item));
  return next.length === values.length ? null : next;
}

/** More values than this collapse a multi-select's chips into one button that opens a list. */
export const MAX_CHIPS = 10;

function intersect(current: string[], next: string[]): string[] {
  const kept = current.filter((value) => next.includes(value));
  return kept.length > 0 ? kept : [NO_MATCH];
}

function addList(current: string[], selection: string[]): string[] {
  const picked = selection.length > 0 ? selection : [NO_MATCH];
  return current.length === 0 ? picked : intersect(current, picked);
}

export const DAYS_IN_YEAR = 366;
export const WEEKS_IN_YEAR = 53;

/** A week filter's selection (the week as text) as a number; 0, which no row has, when it is malformed. */
export function parseWeek(selection: string[]): number {
  const week = Number(selection[0]);
  return Number.isInteger(week) && week >= 1 && week <= WEEKS_IN_YEAR ? week : 0;
}

export const MONTHS_IN_YEAR = 12;

/** A month filter's selection (the month as text) as a number; 0, which no row has, when it is malformed. */
export function parseMonth(selection: string[]): number {
  const month = Number(selection[0]);
  return Number.isInteger(month) && month >= 1 && month <= MONTHS_IN_YEAR ? month : 0;
}

/** A month as people read it: "January". */
export function monthLabel(month: number): string {
  return new Date(Date.UTC(2000, month - 1, 1)).toLocaleDateString("en", {
    month: "long",
    timeZone: "UTC",
  });
}

/** The first and last day of the year a week covers; the last week is the year's remaining days. */
export function weekDays(week: number): [number, number] {
  return [(week - 1) * 7 + 1, Math.min(week * 7, DAYS_IN_YEAR)];
}

/** A time filter's selection ([first day, last day] as text) as numbers; the whole year when it is malformed. */
export function parseTimeRange(selection: string[]): [number, number] {
  const from = Number(selection[0]);
  const to = Number(selection[1]);
  if (!Number.isInteger(from) || !Number.isInteger(to)) return [1, DAYS_IN_YEAR];
  return [Math.min(from, to), Math.max(from, to)];
}

/** A day of the year as a date, in a leap year so that day 366 exists: "1 Jan". */
export function dayLabel(day: number): string {
  return new Date(Date.UTC(2000, 0, day)).toLocaleDateString("en", {
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  });
}

/** A week as people read it: "Week 2 · Jan 8 – Jan 14". */
export function weekLabel(week: number): string {
  const [first, last] = weekDays(week);
  return `Week ${week} · ${dayLabel(first)} – ${dayLabel(last)}`;
}

/** The filters that every element filter of a tab asks for together: two on one dimension both hold. */
export function combineFilters(filters: DimensionFilter[]): InspectFilters {
  return filters.reduce<InspectFilters>((combined, { dimension, selection }) => {
    if (selection === null) return combined;
    switch (dimension) {
      case "period": {
        const period = selection[0] ?? NO_MATCH;
        return {
          ...combined,
          period: combined.period === null || combined.period === period ? period : NO_MATCH,
        };
      }
      case "bus":
        return { ...combined, buses: addList(combined.buses, selection) };
      case "country":
        return { ...combined, countries: addList(combined.countries, selection) };
      case "carrier":
        return { ...combined, carriers: addList(combined.carriers, selection) };
      case "time": {
        const [from, to] = parseTimeRange(selection);
        const [first, last] = combined.timeRange ?? [from, to];
        return { ...combined, timeRange: [Math.max(first, from), Math.min(last, to)] };
      }
      case "week": {
        const week = parseWeek(selection);
        return { ...combined, week: combined.week === null || combined.week === week ? week : 0 };
      }
      case "month": {
        const month = parseMonth(selection);
        return {
          ...combined,
          month: combined.month === null || combined.month === month ? month : 0,
        };
      }
      case "bus_carrier":
        return { ...combined, busCarriers: addList(combined.busCarriers, selection) };
    }
  }, EMPTY_FILTERS);
}

export function activeDimensions(filters: InspectFilters): FilterDimension[] {
  return [
    ...(filters.period !== null ? ["period" as const] : []),
    ...(filters.buses.length > 0 ? ["bus" as const] : []),
    ...(filters.countries.length > 0 ? ["country" as const] : []),
    ...(filters.carriers.length > 0 ? ["carrier" as const] : []),
    ...(filters.busCarriers.length > 0 ? ["bus_carrier" as const] : []),
    ...(filters.timeRange !== null ? ["time" as const] : []),
    ...(filters.week !== null ? ["week" as const] : []),
    ...(filters.month !== null ? ["month" as const] : []),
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

export function createFilterBatch() {
  const listeners = new Set<() => void>();
  let pending = 0;
  const notify = () => listeners.forEach((listener) => listener());
  return {
    busy: () => pending > 0,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    start() {
      if (++pending === 1) notify();
      return () => {
        if (--pending === 0) notify();
      };
    },
  };
}

export interface InspectFilterContextValue {
  filters: InspectFilters;
  batch?: ReturnType<typeof createFilterBatch>;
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
