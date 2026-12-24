// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import type { ChartOptions } from "./chart-options";
import {
  LATEST_PERIOD,
  PLACEHOLDER_COLUMNS,
  type CustomQuery,
  type Placeholder,
} from "./custom-query";
import type { CustomChart } from "./element-sets";
import type { MapScale } from "./map-lines";

// The built-in elements, as data: each is a custom element's query and chart,
// with a title and subtitle. BuiltInElement draws it with CustomElement, and
// "Edit a copy" starts a custom element from the same spec, so a built-in is
// always something a user could have built. An element the custom element
// can't express doesn't belong here.

export interface BuiltInElementSpec {
  label: string;
  subtitle: string;
  query: CustomQuery;
  chart: CustomChart;
  options?: ChartOptions;
  /** A map's second query, drawn as lines between locations. */
  overlay?: CustomQuery;
  mapScale?: MapScale;
}

export const follow = (...placeholders: Placeholder[]) =>
  placeholders.map((placeholder) => ({ column: PLACEHOLDER_COLUMNS[placeholder], placeholder }));

/** The record's last investment period, whichever year that is. */
const IN_LATEST = { column: "period", values: [LATEST_PERIOD] };

const RENEWABLE_CARRIERS = [
  "offwind-ac",
  "biomass",
  "offwind-dc",
  "offwind-float",
  "solar",
  "solar-hsat",
  "solar rooftop",
  "onwind",
  "ror",
  "hydro",
];

const GENERATION_CARRIERS = [
  "oil",
  "CCGT",
  "OCGT",
  "battery",
  "biomass",
  "offwind-ac",
  "offwind-dc",
  "offwind-float",
  "onwind",
  "solar",
  "solar-hsat",
  "solar rooftop",
  "waste",
  "coal",
  "lignite",
  "nuclear",
  "geothermal",
  "hydro",
  "ror",
  "PHS",
];

const largestFirst = { orderBy: { by: "value", direction: "desc" } } as const;

const spec = (
  label: string,
  subtitle: string,
  query: Omit<CustomQuery, "orderBy" | "limit"> & Partial<Pick<CustomQuery, "orderBy" | "limit">>,
  chart: CustomChart,
  options?: ChartOptions,
): BuiltInElementSpec => ({
  label,
  subtitle,
  query: { orderBy: null, limit: null, ...query },
  chart,
  ...(options ? { options } : {}),
});

const connections = (component: "Line" | "Link"): Omit<CustomQuery, "orderBy" | "limit"> => ({
  table: "utilisation",
  aggregate: "avg",
  groupBy: ["location", "location1"],
  where: [
    ...follow("period", "time_range", "locations", "bus_carriers", "carriers"),
    { column: "scope", values: ["between"] },
    { column: "component", values: [component] },
  ],
});

const UTILISATION_SCALE: MapScale = { diverging: false, domain: [0, 100] };

// Every element follows the period filter: energies and costs are a period's.
export const BUILT_IN_ELEMENT_SPECS: Record<string, BuiltInElementSpec> = {
  // System Overview
  "installed-capacity": spec(
    "Installed capacity by component",
    "Optimised power capacity per component, stacked by carrier · links at their input",
    {
      table: "capacity",
      aggregate: "sum",
      groupBy: ["component", "carrier"],
      where: follow("period", "locations", "carriers"),
    },
    "stacked-bar",
  ),
  "energy-capacity": spec(
    "Storage energy capacity by carrier",
    "Optimised energy capacity of stores",
    {
      table: "energy_capacity",
      aggregate: "sum",
      groupBy: ["carrier"],
      where: follow("period", "locations", "carriers"),
      ...largestFirst,
    },
    "bar",
  ),
  "generator-supply": spec(
    "Generator supply by carrier",
    "Energy supplied by generators, largest first",
    {
      table: "supply",
      aggregate: "sum",
      groupBy: ["carrier"],
      where: follow("period", "locations", "carriers"),
      ...largestFirst,
    },
    "bar",
  ),
  withdrawal: spec(
    "Withdrawal by carrier",
    "Energy drawn by loads, largest first",
    {
      table: "withdrawal",
      aggregate: "sum",
      groupBy: ["carrier"],
      where: follow("period", "locations", "carriers"),
      ...largestFirst,
    },
    "bar",
  ),
  "price-map-by-location": spec(
    "Time-averaged bus prices",
    "Hours-weighted average AC price at each location",
    {
      table: "prices",
      aggregate: "avg",
      groupBy: ["location"],
      where: [...follow("period", "locations"), { column: "carrier", values: ["AC"] }],
    },
    "map",
  ),
  // Energy balance
  "balance-by-bus-carrier-last-period": spec(
    "Energy balance by bus carrier in the last period",
    "Supply above zero, consumption below",
    {
      table: "energy_balance",
      aggregate: "sum",
      groupBy: ["bus_carrier", "carrier"],
      where: [...follow("period", "locations", "carriers"), IN_LATEST],
    },
    "stacked-bar",
  ),
  "electricity-balance-per-period": spec(
    "Electricity balance per period",
    "Supply above zero, consumption below, at the AC buses",
    {
      table: "energy_balance",
      aggregate: "sum",
      groupBy: ["period", "carrier"],
      where: [...follow("locations", "carriers"), { column: "bus_carrier", values: ["AC"] }],
    },
    "stacked-bar",
  ),
  "electricity-balance-by-location-last-period": spec(
    "Electricity balance by location in the last period",
    "Supply above zero, consumption below, at the AC buses",
    {
      table: "energy_balance",
      aggregate: "sum",
      groupBy: ["location", "carrier"],
      where: [
        ...follow("period", "locations", "carriers"),
        IN_LATEST,
        { column: "bus_carrier", values: ["AC"] },
      ],
    },
    "stacked-bar",
  ),
  "net-imports-by-location-last-period": spec(
    "Net electricity imports by location in the last period",
    "Energy entering each location through its lines and DC links, TWh · negative is an export",
    {
      table: "energy_balance",
      aggregate: "sum",
      groupBy: ["location"],
      where: [
        ...follow("period", "locations"),
        IN_LATEST,
        { column: "bus_carrier", values: ["AC"] },
        { column: "component", values: ["Line", "Link"] },
        { column: "carrier", values: ["AC", "DC"] },
      ],
    },
    "map",
  ),
  "net-imports-and-flows-last-period": {
    ...spec(
      "Net electricity imports and flows in the last period",
      "Locations coloured by what they import (negative: export), lines by the energy they carry, with an arrow along the flow, TWh",
      {
        table: "energy_balance",
        aggregate: "sum",
        groupBy: ["location"],
        where: [
          ...follow("period", "locations"),
          IN_LATEST,
          { column: "bus_carrier", values: ["AC"] },
          { column: "component", values: ["Line", "Link"] },
          { column: "carrier", values: ["AC", "DC"] },
        ],
      },
      "map",
    ),
    overlay: {
      table: "branch_flow",
      aggregate: "sum",
      groupBy: ["location0", "location1"],
      where: [...follow("period"), IN_LATEST, { column: "carrier", values: ["AC", "DC"] }],
      orderBy: null,
      limit: null,
    },
    mapScale: { diverging: true, domain: null },
  },
  "branch-flows-last-period": spec(
    "Net flow on lines and DC links in the last period",
    "TWh from the first location to the second; negative flows the other way",
    {
      table: "branch_flow",
      aggregate: "sum",
      groupBy: ["location0", "location1"],
      where: [...follow("period"), IN_LATEST, { column: "carrier", values: ["AC", "DC"] }],
    },
    "table",
  ),
  "renewable-share-last-period": spec(
    "Renewable share of generator supply in the last period",
    "Wind, solar, run of river, hydro and biomass, of the electricity generated at the AC buses",
    {
      table: "electricity_shares",
      aggregate: "avg",
      groupBy: [],
      where: [
        ...follow("period", "locations"),
        IN_LATEST,
        { column: "measure", values: ["Renewable share"] },
      ],
    },
    "number",
  ),
  "storage-reliance-last-period": spec(
    "Reliance on storage for flexibility in the last period",
    "Electricity delivered from storage as a share of generation",
    {
      table: "electricity_shares",
      aggregate: "avg",
      groupBy: [],
      where: [
        ...follow("period", "locations"),
        IN_LATEST,
        { column: "measure", values: ["Storage reliance"] },
      ],
    },
    "number",
  ),
  // Dispatch
  "power-balance": spec(
    "Energy balance",
    "GW · supply above zero, consumption below",
    {
      table: "power_balance",
      aggregate: "sum",
      groupBy: ["snapshot", "carrier"],
      where: follow("period", "time_range", "locations", "bus_carriers", "carriers"),
    },
    "area",
  ),
  "weekly-power-balance": spec(
    "Electricity balance in one week",
    "GW · supply above zero, consumption below",
    {
      table: "power_balance",
      aggregate: "sum",
      groupBy: ["snapshot", "carrier"],
      where: [
        ...follow("period", "week", "countries", "carriers"),
        { column: "bus_carrier", values: ["AC"] },
      ],
    },
    "area",
  ),
  "capacity-factor-over-time": spec(
    "Capacity factor of generators",
    "Output of installed capacity (%)",
    {
      table: "capacity_factor",
      aggregate: "avg",
      groupBy: ["snapshot", "carrier"],
      where: [
        ...follow("period", "time_range", "carriers"),
        { column: "share", values: ["Generated"] },
      ],
    },
    "line",
  ),
  "curtailed-energy": spec(
    "Curtailed energy",
    "Energy the variable carriers could have produced and did not, wind, solar and run of river by default (TWh)",
    {
      table: "variable_curtailment",
      aggregate: "sum",
      groupBy: [],
      where: follow("period", "time_range", "locations", "carriers"),
    },
    "number",
  ),
  "curtailed-share-of-available": spec(
    "Curtailed share of available energy",
    "Curtailed energy as a share of what the variable carriers could have produced (%)",
    {
      table: "variable_curtailment_share",
      aggregate: "avg",
      groupBy: [],
      where: follow("period", "time_range", "locations", "carriers"),
    },
    "number",
  ),
  "average-capacity-factor": spec(
    "Average capacity factor of generators",
    "Realised, and curtailed from what the weather made available (%)",
    {
      table: "capacity_factor",
      aggregate: "avg",
      groupBy: ["carrier", "share"],
      where: follow("period", "time_range", "carriers"),
    },
    "stacked-bar",
  ),
  "storage-filling-level": spec(
    "Storage filling levels",
    "Share of energy capacity used",
    {
      table: "storage_level",
      aggregate: "avg",
      groupBy: ["snapshot", "carrier"],
      where: follow("period", "time_range", "bus_carriers", "carriers"),
    },
    "line",
  ),
  "average-storage-filling-level": spec(
    "Average storage filling level",
    "Stored energy over storage capacity, averaged over the selected time (%)",
    {
      table: "storage_level",
      aggregate: "avg",
      groupBy: ["carrier"],
      where: follow("period", "time_range", "bus_carriers", "carriers"),
    },
    "bar",
  ),
  "residual-load-duration": spec(
    "Residual load duration curve",
    "Load, and load minus wind, solar and run of river, sorted (GW)",
    {
      table: "residual_load",
      aggregate: "sum",
      groupBy: ["snapshot", "quantity"],
      where: follow("period", "time_range", "locations", "bus_carriers"),
    },
    "duration",
  ),
  "residual-load-by-hour-and-day": spec(
    "Residual load by hour and day",
    "Load minus available wind and solar (GW)",
    {
      table: "residual_load",
      aggregate: "sum",
      groupBy: ["day", "hour"],
      where: [
        ...follow("period", "time_range", "locations", "bus_carriers"),
        { column: "quantity", values: ["Residual"] },
      ],
    },
    "heatmap",
  ),
  "unserved-energy": spec(
    "Unserved energy",
    "Load shed by the dispatch or supplied by shedding generators (GWh)",
    {
      table: "unserved_energy",
      aggregate: "sum",
      groupBy: [],
      where: follow("period", "time_range", "locations"),
    },
    "number",
  ),
  "unserved-share-of-demand": spec(
    "Unserved share of demand",
    "Load shed as a share of the energy demanded (%)",
    {
      table: "unserved_share",
      aggregate: "avg",
      groupBy: [],
      where: follow("period", "time_range", "locations"),
    },
    "number",
  ),
  "load-shedding-over-time": spec(
    "Load shedding over time",
    "Residual load, the firm capacity that could meet it (dashed) and the load shed (red marks) (GW)",
    {
      table: "shedding_balance",
      aggregate: "avg",
      groupBy: ["snapshot", "quantity"],
      where: follow("period", "time_range", "locations", "bus_carriers"),
    },
    "line",
  ),
  "link-line-utilisation": spec(
    "Utilisation of lines and links",
    "Flow as share of capacity, averaged over the selected time, most used first",
    {
      table: "utilisation",
      aggregate: "avg",
      groupBy: ["connection"],
      where: [
        ...follow("period", "time_range", "locations", "bus_carriers", "carriers"),
        { column: "scope", values: ["between"] },
      ],
      ...largestFirst,
      limit: 20,
    },
    "bar",
  ),
  "captive-link-utilisation": spec(
    "Capacity factor of captive links by location",
    "Average utilisation of links inside a location, over the selected time (%)",
    {
      table: "utilisation",
      aggregate: "avg",
      groupBy: ["location", "carrier"],
      where: [
        ...follow("period", "time_range", "locations", "bus_carriers", "carriers"),
        { column: "scope", values: ["within"] },
      ],
    },
    "heatmap",
  ),
  "line-utilisation-map": {
    ...spec(
      "Utilisation of lines on the map",
      "Flow as share of capacity, averaged over the selected time (%)",
      connections("Line"),
      "map",
    ),
    mapScale: UTILISATION_SCALE,
  },
  "link-utilisation-map": {
    ...spec(
      "Utilisation of links on the map",
      "Flow as share of capacity, averaged over the selected time (%)",
      connections("Link"),
      "map",
    ),
    mapScale: UTILISATION_SCALE,
  },
  "capacity-factor-remaining-assets": spec(
    "Capacity factor (remaining assets)",
    "Utilisation by component over the selected time: lines, links and storage charging and discharging (%)",
    {
      table: "utilisation",
      aggregate: "avg",
      groupBy: ["carrier", "component"],
      where: follow("period", "time_range", "locations", "bus_carriers", "carriers"),
    },
    "bar",
  ),
  "price-duration-system": spec(
    "Price duration curve",
    "System-wide average of the bus prices, sorted from highest to lowest",
    {
      table: "prices",
      aggregate: "avg",
      groupBy: ["snapshot"],
      where: follow("period", "locations", "bus_carriers"),
    },
    "duration",
    { average: true, demandWeightedAverage: true },
  ),
  "price-duration-by-location": spec(
    "Price duration curves by location",
    "Prices at each location, sorted from highest to lowest, with each location's average and the demand-weighted one dashed",
    {
      table: "prices",
      aggregate: "avg",
      groupBy: ["snapshot", "location"],
      where: follow("period", "locations", "bus_carriers"),
    },
    "duration",
    { average: true, demandWeightedAverage: true },
  ),
  "price-violin-last-period": spec(
    "Price distribution by location in the last period",
    "Distribution of hourly prices at each location: median, middle half, and the mean of all locations",
    {
      table: "prices",
      aggregate: "avg",
      groupBy: ["snapshot", "location"],
      where: [...follow("period", "locations", "bus_carriers"), IN_LATEST],
    },
    "violin",
  ),
  "merit-order-last-period": spec(
    "Merit order of electricity supply and demand in the last period",
    "Available and generated output by marginal cost against demand bids, averaged over the selected days",
    {
      table: "merit_order",
      aggregate: "avg",
      groupBy: ["carrier", "quantity"],
      where: [...follow("period", "time_range", "locations", "bus_carriers"), IN_LATEST],
    },
    "merit-order",
  ),
  "capture-price-last-period": spec(
    "Capture price by carrier in the last period",
    "Price earned per MWh delivered, at the AC buses; the percentage is the capture rate against the average price",
    {
      table: "capture_price",
      aggregate: "avg",
      groupBy: ["carrier"],
      where: [...follow("period", "locations", "carriers"), IN_LATEST],
      ...largestFirst,
    },
    "bar",
    { captureRate: true },
  ),
  "revenue-by-carrier-last-period": spec(
    "Revenue by carrier in the last period",
    "Output times capture price, before costs",
    {
      table: "revenue",
      aggregate: "sum",
      groupBy: ["carrier"],
      where: [...follow("period", "locations", "carriers"), IN_LATEST],
      ...largestFirst,
    },
    "bar",
  ),
  "lcoe-last-period": spec(
    "Levelised cost of electricity in the last period",
    "Annualised capex and opex per MWh delivered, by generator carrier; the red marker is the capture price",
    {
      table: "lcoe",
      aggregate: "sum",
      groupBy: ["carrier", "cost_type"],
      where: [...follow("period", "carriers"), IN_LATEST],
    },
    "stacked-bar",
    { capturePriceMarkers: true },
  ),
  // Economic impact: prices, which follow the tab's sector
  "average-price-per-period": spec(
    "Average price per period",
    "Demand-weighted average price",
    {
      table: "demand_weighted_price",
      aggregate: "avg",
      groupBy: ["period"],
      where: follow("locations", "bus_carriers"),
    },
    "line",
  ),
  "price-map-last-period": spec(
    "Average price by location in the last period",
    "Time-weighted average price",
    {
      table: "prices",
      aggregate: "avg",
      groupBy: ["location"],
      where: [...follow("period", "locations", "bus_carriers"), IN_LATEST],
    },
    "map",
  ),
  "price-over-time": spec(
    "Price over time",
    "System-wide average of the bus prices; the numbered markers are its highest and lowest, and those at a single node",
    {
      table: "prices",
      aggregate: "avg",
      groupBy: ["snapshot"],
      where: follow("period", "locations", "bus_carriers"),
    },
    "line",
    { extremes: true },
  ),
  // Economic impact: costs
  "system-cost-per-period": spec(
    "System cost per period",
    "Annualised capital and operating costs, by carrier, and their total as a line",
    {
      table: "carrier_costs",
      aggregate: "sum",
      groupBy: ["period", "carrier"],
      where: follow("locations", "carriers"),
    },
    "stacked-bar",
    { total: true },
  ),
  "capex-total": spec(
    "Capital expenditure",
    "Annualised",
    {
      table: "carrier_costs",
      aggregate: "sum",
      groupBy: [],
      where: [...follow("period", "locations"), { column: "cost_type", values: ["Capex"] }],
    },
    "number",
  ),
  "opex-total": spec(
    "Operational expenditure",
    "Annualised",
    {
      table: "carrier_costs",
      aggregate: "sum",
      groupBy: [],
      where: [...follow("period", "locations"), { column: "cost_type", values: ["Opex"] }],
    },
    "number",
  ),
  "cost-per-mwh": spec(
    "Cost per MWh of demand",
    "System cost over the energy all loads draw, across sectors",
    { table: "cost_per_mwh", aggregate: "avg", groupBy: [], where: follow("period") },
    "number",
  ),
  // System Costs
  "cost-by-component": spec(
    "Annualised system cost by component",
    "Capital and operational expenditure",
    {
      table: "component_costs",
      aggregate: "sum",
      groupBy: ["component", "cost_type"],
      where: follow("period", "locations"),
    },
    "stacked-bar",
  ),
  "cost-by-carrier": spec(
    "System cost by carrier",
    "Ten most expensive carriers, capex and opex",
    {
      table: "carrier_costs",
      aggregate: "sum",
      groupBy: ["carrier", "cost_type"],
      where: follow("period", "locations", "carriers"),
      ...largestFirst,
      limit: 10,
    },
    "stacked-bar",
  ),
  // Power Dispatch
  "dispatch-stack": spec(
    "Dispatch by carrier",
    "Generators and storage units · charging below zero",
    {
      table: "dispatch",
      aggregate: "avg",
      groupBy: ["snapshot", "carrier"],
      where: follow("period", "time_range", "locations", "carriers"),
    },
    "area",
  ),
  load: spec(
    "Electricity demand",
    "Power drawn by loads, on the same time axis as dispatch",
    {
      table: "load",
      aggregate: "avg",
      groupBy: ["snapshot"],
      where: follow("period", "time_range", "locations", "carriers"),
    },
    "line",
  ),
  curtailment: spec(
    "Curtailment by carrier",
    "Available energy that was not used, largest first",
    {
      table: "curtailment",
      aggregate: "sum",
      groupBy: ["carrier"],
      where: follow("period", "locations", "carriers"),
      ...largestFirst,
    },
    "bar",
  ),
  // Energy balance
  "energy-flow": spec(
    "Annual energy flows",
    "Energy from technologies into carriers and out to demand and conversion · loops return to a second node",
    {
      table: "energy_flow",
      aggregate: "sum",
      groupBy: ["source", "target"],
      where: follow("period", "locations", "carriers"),
    },
    "sankey",
  ),
  // Emissions & Policy
  // Investment decisions
  "installed-renewables-last-period": spec(
    "Installed renewables in the last period",
    "Including biomass",
    {
      table: "capacity",
      aggregate: "sum",
      groupBy: [],
      where: [
        ...follow("period", "locations", "carriers"),
        IN_LATEST,
        { column: "carrier", values: RENEWABLE_CARRIERS },
      ],
    },
    "number",
  ),
  "generation-capacity-last-period": spec(
    "Total generation capacity in the last period",
    "Optimised power capacity",
    {
      table: "capacity",
      aggregate: "sum",
      groupBy: [],
      where: [
        ...follow("period", "locations", "carriers"),
        IN_LATEST,
        { column: "carrier", values: GENERATION_CARRIERS },
      ],
    },
    "number",
  ),
  "capacity-per-period": spec(
    "Installed capacity per investment period",
    "Stacked by technology group",
    {
      table: "capacity",
      aggregate: "sum",
      groupBy: ["period", "carrier"],
      where: follow("period", "locations", "carriers"),
    },
    "area",
  ),
  "capacity-per-period-table": spec(
    "Installed capacity per investment period",
    "The same figures as a table",
    {
      table: "capacity",
      aggregate: "sum",
      groupBy: ["period", "carrier"],
      where: follow("period", "locations", "carriers"),
    },
    "table",
  ),
  "capacity-by-component-last-period": spec(
    "Installed capacity by component in the last period",
    "Optimised power capacity per component, stacked by technology group · links at their input",
    {
      table: "capacity",
      aggregate: "sum",
      groupBy: ["component", "carrier"],
      where: [...follow("period", "locations", "carriers"), IN_LATEST],
    },
    "stacked-bar",
  ),
  "generator-capacity-by-location": spec(
    "Generator installed capacities by location",
    "Stacked by technology group",
    {
      table: "capacity",
      aggregate: "sum",
      groupBy: ["location", "carrier"],
      where: [
        ...follow("period", "locations", "carriers"),
        IN_LATEST,
        { column: "component", values: ["Generator"] },
      ],
    },
    "stacked-bar",
  ),
  "link-capacity-by-location": spec(
    "Link installed capacities by location in the last period",
    "Stacked by technology group · at the link's input",
    {
      table: "capacity",
      aggregate: "sum",
      groupBy: ["location", "carrier"],
      where: [
        ...follow("period", "locations", "carriers"),
        IN_LATEST,
        { column: "component", values: ["Link"] },
      ],
    },
    "stacked-bar",
  ),
  "storage-power-by-location": spec(
    "Storage installed (dis)charge capacities by location in the last period",
    "Stacked by technology group",
    {
      table: "capacity",
      aggregate: "sum",
      groupBy: ["location", "carrier"],
      where: [
        ...follow("period", "locations", "carriers"),
        IN_LATEST,
        { column: "component", values: ["StorageUnit"] },
      ],
    },
    "stacked-bar",
  ),
  "storage-energy-by-location": spec(
    "Storage installed reservoir capacities by location in the last period",
    "Stacked by technology group",
    {
      table: "energy_capacity",
      aggregate: "sum",
      groupBy: ["location", "carrier"],
      where: [...follow("period", "locations", "carriers"), IN_LATEST],
    },
    "stacked-bar",
  ),

  // Key figures: one number each.
  "total-cost": spec(
    "Total system cost",
    "Annualised capex and opex",
    {
      table: "component_costs",
      aggregate: "sum",
      groupBy: [],
      where: follow("period", "locations"),
    },
    "number",
  ),
  "total-supply": spec(
    "Total generator supply",
    "Energy supplied by generators",
    {
      table: "supply",
      aggregate: "sum",
      groupBy: [],
      where: follow("period", "locations", "carriers"),
    },
    "number",
  ),
  "total-emissions": spec(
    "Total CO2 emissions",
    "From generators' fuel",
    {
      table: "emissions",
      aggregate: "sum",
      groupBy: [],
      where: follow("period", "locations", "carriers"),
    },
    "number",
  ),
  "total-curtailment": spec(
    "Total curtailment",
    "Available wind and solar energy not used",
    {
      table: "curtailment",
      aggregate: "sum",
      groupBy: [],
      where: follow("period", "locations", "carriers"),
    },
    "number",
  ),
  // Auxiliary impacts
  "cumulative-emissions": spec(
    "Cumulative CO2 emissions to the last period",
    "All periods, each counted for the years it stands for",
    {
      table: "cumulative_emissions",
      aggregate: "sum",
      groupBy: [],
      where: follow("locations", "carriers"),
    },
    "number",
  ),
  "co2-price-last-period": spec(
    "CO2 price in the last period",
    "What one more tonne of allowed CO2 saves",
    { table: "co2_price", aggregate: "avg", groupBy: [], where: [...follow("period"), IN_LATEST] },
    "number",
  ),
  "land-use-binding-last-period": spec(
    "Land use limits binding in the last period",
    "Technologies at a location that reach their limit",
    {
      table: "land_use_binding",
      aggregate: "sum",
      groupBy: [],
      where: [...follow("period", "locations", "carriers"), IN_LATEST],
    },
    "number",
  ),
  "emissions-by-period": spec(
    "Sources of CO2 emissions",
    "Per period, stacked by carrier",
    {
      table: "emissions",
      aggregate: "sum",
      groupBy: ["period", "carrier"],
      where: follow("period", "locations", "carriers"),
    },
    "stacked-bar",
  ),
  "emissions-map-last-period": spec(
    "CO2 emissions by location in the last period",
    "Generators' fuel use at each location",
    {
      table: "emissions",
      aggregate: "sum",
      groupBy: ["location"],
      where: [...follow("period", "locations", "carriers"), IN_LATEST],
    },
    "map",
  ),
  "co2-price-by-period": spec(
    "CO2 price trajectory",
    "Per period",
    { table: "co2_price", aggregate: "avg", groupBy: ["period"], where: follow("period") },
    "line",
  ),
  "land-use-limited-map-last-period": spec(
    "Technologies limited by land use, by location in the last period",
    "How many reach their limit at each location",
    {
      table: "land_use_binding",
      aggregate: "sum",
      groupBy: ["location"],
      where: [...follow("period", "locations", "carriers"), IN_LATEST],
    },
    "map",
  ),
  "land-use-used-last-period": spec(
    "Share of land use limit used in the last period",
    "Installed capacity as a share of each technology's limit, by location",
    {
      table: "land_use_used",
      aggregate: "avg",
      groupBy: ["location", "carrier"],
      where: [...follow("period", "locations", "carriers"), IN_LATEST],
    },
    "heatmap",
  ),
  "emissions-by-carrier": spec(
    "CO2 emissions by carrier",
    "Generators' fuel use × the carrier's CO2 intensity, largest first",
    {
      table: "emissions",
      aggregate: "sum",
      groupBy: ["carrier"],
      where: follow("period", "locations", "carriers"),
      ...largestFirst,
    },
    "bar",
  ),
};
