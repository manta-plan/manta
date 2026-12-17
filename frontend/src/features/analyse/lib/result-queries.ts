// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { injection, oneportSign } from "../../project/lib/record-server/power-sql";
import { viewName } from "../../project/lib/record-server/view-names";
import {
  DEFAULT_CARRIER_ROLES,
  LOAD_SHEDDING,
  resolveCarrierRoles,
  type CarrierRoles,
} from "./carrier-roles";

// The Analyse page's computed tables: our SQL that prepares a solved
// result's raw tables (attributes.p, marginal_price, p_nom_opt, …) into tables
// elements can chart. Each is plain SQL over the record's views, written
// without a prefix (`attributes.p`, `dimensions.snapshot`); it runs against
// whichever result the page shows. They're listed, with their SQL and
// assumptions, under Computed in the table registry.
//
// Every table has a numeric `value`, plus dimension columns. Some names mean
// more:
// - `period`: the investment period, as text; the period filter follows it.
// - `bus`: a location (site), as the map and the bus filter name them.
// - `carrier`: the carrier filter follows it.
// - `snapshot`: the record's snapshot (STRUCT(period, timestep), or
//   STRUCT(timestep) when the record has no investment periods); a time axis.
// - `duration`: the hours a snapshot stands for, to weight averages over time.
// - `weight`: in place of `duration`, another weight for averages, such as the
//   energy a price applies to.

/**
 * How `value` adds up:
 * - energy: an amount per row (energy, emissions, money); sums over everything.
 * - power: a rate; sums over places and labels, then averages over time,
 *   weighted by the hours each snapshot stands for.
 * - price: averages over places and over time (hours-weighted).
 * - static: one value per period, no snapshots (capacity, annual costs).
 */
export type ValueKind = "energy" | "power" | "price" | "static";

export const VALUE_KINDS: { id: ValueKind; label: string; detail: string }[] = [
  {
    id: "energy",
    label: "Amount",
    detail: "Adds up over places and time: energy, emissions, money.",
  },
  {
    id: "power",
    label: "Rate",
    detail: "Adds up over places, averages over time (hours-weighted): power.",
  },
  { id: "price", label: "Price", detail: "Averages over places and time (hours-weighted)." },
  {
    id: "static",
    label: "Per period",
    detail: "One value per period, no snapshots: capacity, annual costs.",
  },
];

/** The column averages weight by: the hours per snapshot, or another weight such as an energy. */
export type Weighting = "duration" | "weight";

/** SQL that answers a query from one of BROWSER_TABLES, which it reads by that table's name. */
export interface BrowserTotal {
  table: keyof typeof BROWSER_TABLES;
  sql: string;
}

export interface ResultQuery {
  /** The SQL name elements read it by: FROM supply. */
  name: string;
  label: string;
  description: string;
  /** Unit of `value`. */
  unit: string;
  /** What `value` measures, for axis names: "Supply". */
  valueLabel: string;
  kind: ValueKind;
  sql: string;
  /** Output columns besides `value` and the weighting, in order. */
  columns: string[];
  /** The output column that averages weight by, if any. */
  weighting: Weighting | null;
  /** The rows of `sql` added up over the whole year, from a table that the browser holds. */
  total?: BrowserTotal;
  hourly?: HourlyTerms;
}

/**
 * How the browser answers a query that names no place: from tables of hourly series (see HOURLY).
 * A value of the query at a time step is the sum of its terms, each a series × a factor.
 */
export interface HourlyTerms {
  /** The SQL of the tables it reads. */
  tables: string[];
  /** The columns of the query that tell its terms apart, beside those of time. */
  labels: string[];
  /**
   * The terms as rows of `series`: their labels, the `name` of the series, and the SQL of the
   * `factor`. A query of a price or a share averages over its rows, so its terms have a `weight`
   * too: the SQL of how many rows, or how much demand, the series adds up.
   */
  terms: string;
}

export interface BuiltInQuery extends ResultQuery {
  builtIn: true;
  /** Choices baked into the definition that change its numbers. */
  assumptions: string[];
}

// ------------------------------------------------------------ Shared SQL

// A record's snapshot is a STRUCT(period, timestep), or a STRUCT(timestep) when it
// has no investment periods. SQL reads its parts through these markers, which
// compileQuerySql expands for the record's shape (a record without periods has
// the empty period "" and every entity is active):
//   @period_text(x)    the period as text
//   @period_num(x)     the period as a number (NULL without periods)
//   @period_prefix(x)  the period and a separator, to put before a time label
//   @timestep(x)       the timestep
// and the carriers a project sets (carrier-roles.ts):
//   @variable_carriers   the weather-driven carriers, as a list to follow IN
//   @shedding_carrier    the carrier of the load shedding generators
// and the attributes only some results declare, which read no rows elsewhere:
//   @p_shed              the load the dispatch shed (snapshot, bus, value)
//   @marginal_cost_shed  its cost per MWh (period, bus, value); a NULL period is every period
// and, in a query that adds rows of several locations up to one value without a `bus`:
//   @place_filter        whether the bus and country filters keep the `bus` of a row it adds up
const SNAPSHOT_MARKER = /@(period_text|period_num|period_prefix|timestep)\(([^()]+)\)/g;

/** `sql` with its snapshot markers written out for a snapshot with or without investment periods. */
export function resolveSnapshotParts(sql: string, hasPeriods: boolean): string {
  return sql.replace(SNAPSHOT_MARKER, (_match, part: string, snapshot: string) => {
    switch (part) {
      case "period_text":
        return hasPeriods ? `CAST(${snapshot}.period AS VARCHAR)` : "''";
      case "period_num":
        return hasPeriods ? `${snapshot}.period` : "NULL::DOUBLE";
      case "period_prefix":
        return hasPeriods ? `CAST(${snapshot}.period AS VARCHAR) || ' · '` : "''";
      default:
        return `${snapshot}.timestep`;
    }
  });
}

/** Each attribute only some results declare: what its marker reads where it is `declared`, and the `empty` relation that stands in elsewhere. A result stores p_shed as 0 at the snapshots it did not dispatch, so only those that have a p count. */
const OPTIONAL_ATTRIBUTES = {
  p_shed: {
    declared:
      "(SELECT snapshot, bus, value FROM attributes.p_shed WHERE snapshot IN (SELECT snapshot FROM attributes.p))",
    empty:
      "(SELECT snapshot, NULL::VARCHAR AS bus, NULL::DOUBLE AS value FROM dimensions.snapshot WHERE false)",
  },
  marginal_cost_shed: {
    declared: "attributes.marginal_cost_shed",
    empty:
      "(SELECT NULL::BIGINT AS period, NULL::VARCHAR AS bus, NULL::DOUBLE AS value WHERE false)",
  },
};

/** `sql` with the markers of OPTIONAL_ATTRIBUTES written out for a result declaring `declared`. */
function resolveOptionalAttributes(sql: string, declared: ReadonlySet<string>): string {
  return Object.entries(OPTIONAL_ATTRIBUTES).reduce(
    (text, [name, source]) =>
      text.replaceAll(`@${name}`, declared.has(name) ? source.declared : source.empty),
    sql,
  );
}

/** Each snapshot, its period (as text), the hours it stands for (`duration`), its weight in costs and revenue (`objective_weight`) and an `id` to join hourly tables on. The session stores it as a table, whose size DuckDB knows, where it misjudges the join behind it. */
const SNAPSHOTS = "SELECT id, snapshot, period, duration, objective_weight FROM manta.snapshot";

/** Power (MW) at an entity's own bus, or at a link's (or line's) input, with its type, carrier and location: `p` is what enters that bus (a load's demand is its negative), `p_raw` PyPSA's p. */
const flows = (
  ctypes: string[],
) => `SELECT p.connection, p.connection.entity AS entity, e.ctype, e.carrier, bl.location AS bus, bl.carrier AS bus_carrier, pc.bus AS bus_id, p.snapshot,
        ${injection("e", "p.value")} AS p,
        p.value AS p_raw
    FROM attributes.p p
    JOIN properties.connection pc ON pc.connection = p.connection
    JOIN properties.entity e ON e.entity = p.connection.entity
    JOIN manta.bus_location bl ON bl.bus = pc.bus
    WHERE e.ctype IN (${ctypes.map((ctype) => `'${ctype}'`).join(", ")})
      AND p.connection.port = 0
      AND NOT bl.virtual`;

/** Whether the entity `e` is a generator that stands for load shedding; other components may share its carrier. */
const isShedding = (e: string) =>
  `(${e}.ctype = 'Generator' AND ${e}.carrier IS NOT DISTINCT FROM @shedding_carrier)`;

/** The carrier of the entity `e`, with a shedding generator's shown as LOAD_SHEDDING. */
const shownCarrier = (e: string) =>
  `CASE WHEN ${isShedding(e)} THEN '${LOAD_SHEDDING}' ELSE ${e}.carrier END`;

/** Load shed (MW) per snapshot and location, as the carrier LOAD_SHEDDING: the solver's p_shed and the output of the shedding carrier's generators, which are separate terms of a bus's balance. */
const SHED = `SELECT s.snapshot, bl.location AS bus, bl.carrier AS bus_carrier, '${LOAD_SHEDDING}' AS carrier, s.value AS p
    FROM @p_shed s
    JOIN manta.bus_location bl ON bl.bus = s.bus
    WHERE NOT bl.virtual
    UNION ALL
    SELECT snapshot, bus, bus_carrier, '${LOAD_SHEDDING}', p FROM (
        ${flows(["Generator"])}
    ) WHERE carrier = @shedding_carrier`;

/** Power (MW) that `ctypes` supply at their bus, with all load shed as one more carrier. */
const supplied = (
  ctypes: string[],
) => `SELECT f.snapshot, f.bus, f.bus_carrier, f.carrier, f.p FROM (
        ${flows(ctypes)}
    ) f WHERE NOT ${isShedding("f")}
    UNION ALL
    ${SHED}`;

/** An entity's location: where it's attached, or a link's input. */
const LOCATIONS = `SELECT pc.connection.entity AS entity, any_value(bl.location) AS bus
    FROM properties.connection pc
    JOIN manta.bus_location bl ON bl.bus = pc.bus
    WHERE pc.connection.port = 0 AND NOT bl.virtual
    GROUP BY 1`;

/** The periods each entity is active in: build_year ≤ period < build_year + lifetime, and `active`. Without periods, in the one empty period whenever `active`. */
const ACTIVE = `SELECT e.entity, coalesce(CAST(y.period AS VARCHAR), '') AS period
    FROM properties.entity e
    CROSS JOIN (SELECT DISTINCT @period_num(snapshot) AS period FROM dimensions.snapshot) y
    LEFT JOIN attributes.build_year b ON b.entity = e.entity
    LEFT JOIN attributes.lifetime l ON l.entity = e.entity
    LEFT JOIN attributes.active a ON a.entity = e.entity
    WHERE (y.period IS NULL
        OR (coalesce(b.value, 0) <= y.period
            AND y.period < coalesce(b.value, 0) + coalesce(l.value, 'inf'::DOUBLE)))
      AND coalesce(a.value, true)`;

/** Every entity at its own bus, or a link's input, with an `id` to join hourly tables on and a `site` per location (`bus`), bus carrier and carrier. The session stores it as a table, whose size DuckDB knows, where it misjudges the joins behind it. A CTE of it is NOT MATERIALIZED, so that DuckDB sees the table. */
const ENTITIES =
  "SELECT id, site, connection, entity, ctype, sign, carrier, bus, bus_carrier FROM manta.entity_site";

/** An attribute's value per entity where it holds for every snapshot. Grouped, so that DuckDB expects one row per entity rather than one per stored value. */
const CONSTANT = (attribute: string) => `SELECT entity, any_value(value) AS value
    FROM attributes.${attribute}
    WHERE snapshot.timestep IS NULL
    GROUP BY entity`;

/** The raw p of the CTE generators at the snapshots in the CTE t, on their ids. */
const NUMBERED_DISPATCH = `SELECT generators.id AS entity_id, t.id AS snapshot_id, t.period, p.value
    FROM attributes.p p
    JOIN generators ON generators.connection = p.connection
    JOIN t ON t.snapshot = p.snapshot
    WHERE p.connection.port = 0`;

/** Optimised capacity: p_nom_opt, s_nom_opt for lines, e_nom_opt for stores. */
const NOMINAL = `SELECT entity, value FROM attributes.p_nom_opt
    UNION ALL SELECT entity, value FROM attributes.s_nom_opt
    UNION ALL SELECT entity, value FROM attributes.e_nom_opt`;

/** Optimised power capacity in MW, p_nom_opt being in the unit of PyPSA's p: `capacity_mw` is its size, `max_injection_mw` the most it can put into its bus (negative where PyPSA's `sign` is). */
const POWER_CAPACITY = `SELECT n.entity, abs(${oneportSign("e")}) * n.value AS capacity_mw, ${oneportSign("e")} * n.value AS max_injection_mw
    FROM attributes.p_nom_opt n
    JOIN properties.entity e ON e.entity = n.entity`;

/** The marginal costs that vary over time (€/MWh), on the ids of manta.entity_site and the CTE t. */
const COST_SERIES = `SELECT entity_site.id AS entity_id, t.id AS snapshot_id, mc.value
    FROM attributes.marginal_cost mc
    JOIN manta.entity_site ON entity_site.entity = mc.entity
    JOIN t ON t.snapshot = mc.snapshot`;

/** Annualised costs (€/a) per period, entity type, carrier and location, from the CTEs t and `charged`: the year's dispatch of each entity times the marginal cost series, and what the series does not cover. */
const COST_ROWS = `-- Capex: capital_cost × optimised capacity, for what's active in the period; the shedding generators have no capacity to build (their p_nom can be infinite).
  SELECT a.period, l.bus, e.ctype AS component, e.carrier, 'Capex' AS cost_type, cc.value * n.value AS value
  FROM attributes.capital_cost cc
  JOIN (${NOMINAL}) n ON n.entity = cc.entity
  JOIN properties.entity e ON e.entity = cc.entity
  JOIN (${ACTIVE}) a ON a.entity = cc.entity
  JOIN (${LOCATIONS}) l ON l.entity = cc.entity
  WHERE NOT ${isShedding("e")}
  UNION ALL
  -- Opex: marginal_cost × dispatch × snapshot_weighting_objective (a series, or a constant for every snapshot).
  SELECT c.period, entity_site.bus, entity_site.ctype, ${shownCarrier("entity_site")} AS carrier, 'Opex', sum(coalesce(c.by_series, 0) + coalesce(mk.value, 0) * coalesce(c.other_mwh, 0))
  FROM charged c
  JOIN manta.entity_site ON entity_site.id = c.entity_id
  LEFT JOIN attributes.marginal_cost mk ON mk.entity = entity_site.entity AND mk.snapshot.timestep IS NULL
  GROUP BY ALL
  UNION ALL
  -- Opex of p_shed: the shedding cost of the bus in the period × the load shed × snapshot_weighting_objective.
  SELECT t.period, bl.location, 'Bus', '${LOAD_SHEDDING}', 'Opex', sum(c.value * s.value * t.objective_weight)
  FROM @p_shed s
  JOIN @marginal_cost_shed c ON c.bus = s.bus AND (c.period IS NULL OR c.period = @period_num(s.snapshot))
  JOIN manta.bus_location bl ON bl.bus = s.bus
  JOIN t ON t.snapshot = s.snapshot
  WHERE NOT bl.virtual
  GROUP BY ALL`;

/**
 * Annualised costs (€/a) per period, entity type, carrier and location. `dispatch` is the energy,
 * by the objective's snapshot weights, PyPSA charges marginal_cost on: a storage unit's p_dispatch, the raw p of the rest. It meets the
 * marginal cost series on integer ids, as a join of tens of millions of rows on the labels
 * themselves outgrows the session's memory.
 */
const COSTS = `WITH t AS (
    ${SNAPSHOTS}
  ), dispatch AS (
    SELECT entity_site.id AS entity_id, t.id AS snapshot_id, t.period, p.value * t.objective_weight AS mwh
    FROM attributes.p p
    JOIN manta.entity_site ON entity_site.connection = p.connection
    JOIN t ON t.snapshot = p.snapshot
    WHERE p.connection.port = 0 AND entity_site.ctype IN ('Generator', 'Store', 'Link')
    UNION ALL
    SELECT entity_site.id, t.id, t.period, pd.value * t.objective_weight
    FROM attributes.p_dispatch pd
    JOIN manta.entity_site ON entity_site.entity = pd.entity
    JOIN t ON t.snapshot = pd.snapshot
  ), cost_series AS (
    ${COST_SERIES}
  ), charged AS (
    SELECT d.entity_id, d.period, sum(ms.value * d.mwh) AS by_series, sum(d.mwh) FILTER (WHERE ms.value IS NULL) AS other_mwh
    FROM dispatch d
    LEFT JOIN cost_series ms ON ms.entity_id = d.entity_id AND ms.snapshot_id = d.snapshot_id
    GROUP BY ALL
  )
  ${COST_ROWS}`;

/** The component types whose power counts in the balance of a bus. */
const BALANCED_TYPES =
  "'Generator', 'StorageUnit', 'Store', 'Load', 'Link', 'Line', 'Transformer', 'Process'";

/** What enters each bus at each snapshot, times `scale` (a hours factor, or a unit): the rows of the energy and power balance. */
const balance = (scale: string) => `
WITH t AS (
    ${SNAPSHOTS}
)
SELECT t.period, t.snapshot, e.bus, e.country, e.bus_carrier,
    e.ctype AS component, ${shownCarrier("e")} AS carrier,
    ${injection("e", "p.value")} * ${scale} AS value,
    t.duration
FROM attributes.p p
JOIN manta.connection_site e ON e.connection = p.connection
JOIN t ON t.snapshot = p.snapshot
WHERE e.ctype IN (${BALANCED_TYPES})
UNION ALL
SELECT t.period, t.snapshot, bl.location, b.country, bl.carrier, 'Bus', '${LOAD_SHEDDING}', s.value * ${scale}, t.duration
FROM @p_shed s
JOIN properties.bus b ON b.bus = s.bus
JOIN manta.bus_location bl ON bl.bus = s.bus
JOIN t ON t.snapshot = s.snapshot`;

/**
 * `rows` of a browser table with what its filters look up: the `countries` of all buses at a
 * location, and the last period and the number of periods of the whole record, which can have more
 * periods than a result has rows for.
 */
const withLookups = (rows: string) => `
WITH added AS (
    ${rows.trim()}
), places AS (
    SELECT bl.location, list(DISTINCT b.country) AS countries
    FROM manta.bus_location bl
    JOIN properties.bus b ON b.bus = bl.bus
    GROUP BY bl.location
), record AS (
    SELECT max(period) AS latest_period, count(DISTINCT period) AS period_count FROM manta.snapshot
)
SELECT added.*, places.countries, record.latest_period, record.period_count
FROM added
CROSS JOIN record
JOIN places ON places.location = added.bus`;

/**
 * The rows of `energy_balance` added up per port of an entity and period: the table the browser
 * answers energy totals from. The energies are added up before the labels are looked up, so `p` is
 * read once and the rest runs on a few thousand rows. `delivered` adds up only the snapshots at
 * which the port puts energy into its bus, so it is more than `value` where a port goes both ways.
 *
 * `far_buses` are the locations that a branch reaches from its port 0, one per branch between two
 * locations. The load shed of @p_shed has no entity.
 */
const ENERGY_PER_CONNECTION = withLookups(`
WITH t AS (
    ${SNAPSHOTS}
), added AS (
    SELECT p.connection, t.period, sum(greatest(p.value * t.duration, 0)) / 1e6 AS forward,
        sum(least(p.value * t.duration, 0)) / 1e6 AS backward
    FROM attributes.p p
    JOIN t ON t.snapshot = p.snapshot
    GROUP BY ALL
), energy AS (
    SELECT e.entity, e.port, a.period, e.bus, e.virtual, e.country, e.bus_carrier,
        e.ctype AS component, ${shownCarrier("e")} AS carrier,
        ${injection("e", "(a.forward + a.backward)")} AS value,
        greatest(${injection("e", "a.forward")}, ${injection("e", "a.backward")}) AS delivered
    FROM added a
    JOIN manta.connection_site e ON e.connection = a.connection
    WHERE e.ctype IN (${BALANCED_TYPES})
    UNION ALL
    SELECT NULL, NULL, t.period, bl.location, bl.virtual, b.country, bl.carrier,
        'Bus', '${LOAD_SHEDDING}', sum(s.value * t.duration) / 1e6,
        sum(greatest(s.value * t.duration, 0)) / 1e6
    FROM @p_shed s
    JOIN properties.bus b ON b.bus = s.bus
    JOIN manta.bus_location bl ON bl.bus = s.bus
    JOIN t ON t.snapshot = s.snapshot
    GROUP BY ALL
), branches AS (
    SELECT entity, list(location1) AS far_buses
    FROM manta.branches
    WHERE scope = 'between'
    GROUP BY entity
)
SELECT energy.*, branches.far_buses
FROM energy
LEFT JOIN branches ON branches.entity = energy.entity AND energy.port = 0`);

/** `sums` per period, location and carrier over the power `g.p` that generators and storage units put into the AC buses, at the bus's price `pr.value`, without the shedding generators. */
const sales = (sums: string) => `
WITH g AS (
    ${flows(["Generator", "StorageUnit"])}
), t AS (
    ${SNAPSHOTS}
), pr AS (
    SELECT bus AS bus_id, snapshot, value FROM attributes.marginal_price
)
SELECT t.period, g.bus, g.carrier,${sums}
FROM g
JOIN t ON t.snapshot = g.snapshot
JOIN pr ON pr.snapshot = g.snapshot AND pr.bus_id = g.bus_id
WHERE g.p > 0 AND g.bus_carrier = 'AC' AND NOT ${isShedding("g")}
GROUP BY t.period, g.bus, g.carrier`;

/**
 * What a year's costs come to: one `value` per period, location, component, carrier and
 * `quantity`, which is
 * - Capex or Opex: the rows of COSTS (€).
 * - Energy: what a generator or a load injects (MWh), without the shedding generators.
 *
 * A product of hourly values is added up per entity, in one pass over `p`.
 */
const YEARLY_COSTS = withLookups(`
WITH t AS (
    ${SNAPSHOTS}
), dispatch AS (
    SELECT s.id AS entity_id, t.id AS snapshot_id, t.period, p.value * t.objective_weight AS mwh, p.value * t.duration AS energy
    FROM attributes.p p
    JOIN manta.entity_site s ON s.connection = p.connection
    JOIN t ON t.snapshot = p.snapshot
    WHERE p.connection.port = 0 AND s.ctype IN ('Generator', 'Store', 'Link', 'Load')
    UNION ALL
    SELECT s.id, t.id, t.period, pd.value * t.objective_weight, NULL
    FROM attributes.p_dispatch pd
    JOIN manta.entity_site s ON s.entity = pd.entity
    JOIN t ON t.snapshot = pd.snapshot
), cost_series AS (
    ${COST_SERIES}
), charged AS MATERIALIZED (
    SELECT d.entity_id, d.period, sum(ms.value * d.mwh) AS by_series, sum(d.mwh) FILTER (WHERE ms.value IS NULL) AS other_mwh,
        sum(d.energy) AS energy
    FROM dispatch d
    LEFT JOIN cost_series ms ON ms.entity_id = d.entity_id AND ms.snapshot_id = d.snapshot_id
    GROUP BY ALL
)
SELECT period, bus, component, carrier, cost_type AS quantity, sum(value) AS value
FROM (
    ${COST_ROWS}
)
WHERE component <> 'Load'
GROUP BY ALL
UNION ALL
SELECT c.period, s.bus, s.ctype, s.carrier, 'Energy', sum(${injection("s", "c.energy")})
FROM charged c
JOIN manta.entity_site s ON s.id = c.entity_id
WHERE s.ctype IN ('Generator', 'Load') AND NOT ${isShedding("s")}
GROUP BY ALL`);

/**
 * The sums of `sales` over a year: `revenue` (€) counts a snapshot by its weight in the objective,
 * `payment` (€) and `sold` (MWh) by its hours. A table of its own, as a query that held the prices
 * beside the marginal costs would outgrow the memory of the session and spill to its disk.
 */
const YEARLY_SALES = withLookups(
  sales(`
    sum(pr.value * g.p * t.objective_weight) AS revenue, sum(pr.value * g.p * t.duration) AS payment, sum(g.p * t.duration) AS sold`),
);

/** Generators' CO2 per snapshot, by bus and carrier, in Mt: what `emissions` and the tables built on it read. */
const EMISSIONS = `
WITH g AS (
    ${flows(["Generator"])}
), t AS (
    ${SNAPSHOTS}
)
SELECT t.period, t.snapshot, g.bus, g.carrier, g.p / coalesce(es.value, ek.value, 1) * co.value * t.duration / 1e6 AS value, t.duration
FROM g
JOIN attributes.co2_emissions co ON co.carrier = g.carrier AND co.value <> 0
JOIN t ON t.snapshot = g.snapshot
LEFT JOIN attributes.efficiency es ON es.connection = g.connection AND es.snapshot = g.snapshot
LEFT JOIN attributes.efficiency ek ON ek.connection = g.connection AND ek.snapshot.timestep IS NULL`;

/** The rows of `emissions` added up over a year, with the `years` the period stands for. A table of its own, as it reads only the power of generators that emit. */
const YEARLY_EMISSIONS = withLookups(`
SELECT e.*, y.value AS years
FROM (
    SELECT period, bus, carrier, sum(value) AS value
    FROM (
        ${EMISSIONS}
    )
    GROUP BY ALL
) e
LEFT JOIN attributes.period_weighting_years y ON CAST(y.period AS VARCHAR) = e.period`);

/** The tables the browser holds of a result, by the name that the SQL of a total reads. */
export const BROWSER_TABLES = {
  energy: ENERGY_PER_CONNECTION,
  costs: YEARLY_COSTS,
  sales: YEARLY_SALES,
  co2: YEARLY_EMISSIONS,
};

/**
 * The labels of every port with power and of every bus with load shed, without a value or a period:
 * rows that both the `total` of an energy and the `terms` of HOURLY.power can read for their
 * labels alone. The session lists which subjects have an attribute when it opens the revision, so
 * `p` is not read.
 */
export const POWER_LABELS = `
SELECT e.bus, e.virtual, e.country, e.bus_carrier, e.ctype AS component, ${shownCarrier("e")} AS carrier,
    branches.far_buses, NULL::DOUBLE AS value, NULL::VARCHAR AS name, NULL::VARCHAR AS period
FROM manta.connection_site e
JOIN properties.connection c ON c.connection = e.connection
SEMI JOIN (FROM manta.attribute_summary WHERE attribute = 'p' AND dim = 'entity') p ON p.label = e.entity AND p.bus = c.bus
LEFT JOIN (
    SELECT entity, list(location1) AS far_buses
    FROM manta.branches
    WHERE scope = 'between'
    GROUP BY entity
) branches ON branches.entity = e.entity AND e.port = 0
WHERE e.ctype IN (${BALANCED_TYPES})
UNION ALL
SELECT bl.location, bl.virtual, b.country, bl.carrier, 'Bus', '${LOAD_SHEDDING}', NULL, NULL, NULL, NULL
FROM manta.attribute_summary s
JOIN properties.bus b ON b.bus = s.label
JOIN manta.bus_location bl ON bl.bus = s.label
WHERE s.attribute = 'p_shed' AND s.dim = 'bus'`;

/**
 * The renewable share and the storage reliance per period, from the energy `delivered` to each bus:
 * rows of period, bus, bus_carrier, component, carrier and value. Which carriers are storage is
 * read from all of them; the place filter keeps the rows the shares are of.
 */
const electricityShares = (delivered: string) => `WITH e AS (
    ${delivered}
), sb AS (
    SELECT bus_carrier FROM e WHERE component <> 'Link'
    GROUP BY bus_carrier HAVING bool_and(component = 'Store')
), st AS (
    SELECT DISTINCT carrier FROM e WHERE bus_carrier IN (SELECT bus_carrier FROM sb)
), ac AS (
    SELECT * FROM e WHERE bus_carrier = 'AC' AND value > 0 AND @place_filter
)
SELECT period, 'Renewable share' AS measure,
    100 * coalesce(sum(value) FILTER (WHERE (carrier IN @variable_carriers OR carrier IN ('hydro', 'biomass'))), 0)
        / nullif(sum(value), 0) AS value
FROM ac
WHERE component IN ('Generator', 'Bus')
    OR (component = 'StorageUnit' AND carrier = 'hydro')
    OR (component = 'Link' AND carrier <> 'DC' AND carrier NOT IN (SELECT carrier FROM st))
GROUP BY period
UNION ALL
SELECT period, 'Storage reliance',
    100 * coalesce(sum(value) FILTER (WHERE (component = 'StorageUnit' AND carrier <> 'hydro') OR carrier IN (SELECT carrier FROM st)), 0)
        / nullif(sum(value) FILTER (WHERE component IN ('Generator', 'Bus')), 0)
FROM ac
GROUP BY period`;

// ------------------------------------------------------------ Built-in queries

const TIMED = ["period", "snapshot", "bus", "carrier"];

/** TIMED with the carrier of the bus: AC, H2, heat, … */
const TIMED_BY_BUS_CARRIER = [...TIMED, "bus_carrier"];
const ACTIVE_RULE =
  "An asset counts in a period when build_year ≤ period < build_year + lifetime (and `active`).";
const PER_YEAR = "Each period's snapshot weights add up to a year, so energies are a year's.";
const BUS_CARRIER =
  "`bus_carrier` is the carrier of the bus the row is attached to (AC, H2, heat, …), as `carrier` is the entity's.";
const SHED_RULE =
  "Load shed is p_shed, where the dispatch sheds load, plus the output of generators of the project's shedding carrier (`load` by default, the PyPSA-Eur convention).";
const SHED_AS_SUPPLY = `All load shed counts as supply of the carrier '${LOAD_SHEDDING}'. ${SHED_RULE}`;
const SHED_COST = `p_shed adds marginal_cost_shed × power × snapshot_weighting_objective, as Opex of the component Bus. Its carrier is '${LOAD_SHEDDING}', as for the Opex of the shedding generators.`;
const NOT_SOLD = "Load shed is left out: it is not generated, so it sells nothing.";
const LOCATION = "`bus` is the location (site) of the bus, as the map and the bus filter name it.";

const builtIn = (query: Omit<BuiltInQuery, "builtIn" | "sql"> & { sql: string }): BuiltInQuery => ({
  builtIn: true,
  ...query,
  sql: query.sql.trim(),
});

/** Optimised power capacity in GW per period, bus, component and carrier, without the shedding generators: what `capacity` and the tables built on it read. */
const CAPACITY = `
SELECT a.period, l.bus, e.ctype AS component, e.carrier, n.capacity_mw / 1e3 AS value
FROM (${POWER_CAPACITY}) n
JOIN properties.entity e ON e.entity = n.entity
JOIN (
    ${ACTIVE}
) a ON a.entity = n.entity
JOIN (
    ${LOCATIONS}
) l ON l.entity = n.entity
WHERE NOT ${isShedding("e")}`;

/** One row per global constraint of a type, with its period (as text, empty for none) and its mu read as a positive price. */
const GLOBAL_CONSTRAINTS = (where: string, columns: string, value: string) => `
SELECT coalesce(CAST(CAST(gc.investment_period AS BIGINT) AS VARCHAR), '') AS period${columns}, ${value} AS value
FROM properties.global_constraint gc
LEFT JOIN attributes.mu m ON m.global_constraint = gc.global_constraint
LEFT JOIN attributes.constant k ON k.global_constraint = gc.global_constraint
LEFT JOIN manta.bus_location bl ON bl.bus = gc.bus
WHERE ${where}`;

const PRICE = "CASE gc.sense WHEN '>=' THEN coalesce(m.value, 0) ELSE 0 - coalesce(m.value, 0) END";
const CO2_PRICE = GLOBAL_CONSTRAINTS(
  "gc.type = 'primary_energy' AND gc.carrier_attribute = 'co2_emissions'",
  "",
  PRICE,
);
const LAND_USE = "gc.type = 'tech_capacity_expansion_limit'";
const PLACE = ", coalesce(bl.location, gc.bus) AS bus, gc.carrier_attribute AS carrier";
const LAND_USE_LIMIT = GLOBAL_CONSTRAINTS(LAND_USE, PLACE, "k.value / 1e3");
const LAND_USE_SHADOW_PRICE = GLOBAL_CONSTRAINTS(LAND_USE, PLACE, PRICE);

/**
 * Per period, snapshot, bus, bus carrier and carrier, the power (MW) the active generators that
 * `where` keeps could have produced by their hourly p_max_pu, what they curtailed, and the hours a
 * snapshot stands for. The two hourly tables meet on integer ids with one value each, as rows with
 * their labels outgrow the session's memory. The p_max_pu can cover more periods than the result
 * dispatched, so only the snapshots in `produced` are read.
 */
const availability = (where = "true") => `
WITH t AS (
    ${SNAPSHOTS}
), generators AS NOT MATERIALIZED (
    ${ENTITIES} WHERE ctype = 'Generator' AND ${where}
), produced AS MATERIALIZED (
    SELECT generators.id AS entity_id, t.id AS snapshot_id, t.period, ${injection("generators", "p.value")} AS mw
    FROM attributes.p p
    JOIN generators ON generators.connection = p.connection
    JOIN t ON t.snapshot = p.snapshot
    WHERE p.connection.port = 0
), series AS (
    SELECT generators.id AS entity_id, d.id AS snapshot_id, pu.value
    FROM attributes.p_max_pu pu
    JOIN generators ON generators.entity = pu.entity
    JOIN (SELECT id, snapshot FROM t WHERE id IN (SELECT snapshot_id FROM produced)) d ON d.snapshot = pu.snapshot
), sized AS (
    SELECT generators.id, generators.site, a.period, n.max_injection_mw
    FROM generators
    JOIN (${POWER_CAPACITY}) n ON n.entity = generators.entity
    JOIN (
        ${ACTIVE}
    ) a ON a.entity = generators.entity
), sums AS (
    SELECT n.site, p.snapshot_id, sum(n.max_injection_mw * pu.value) AS avail_mw,
        sum(greatest(n.max_injection_mw * pu.value - p.mw, 0)) AS curtailed_mw
    FROM produced p
    JOIN series pu ON pu.entity_id = p.entity_id AND pu.snapshot_id = p.snapshot_id
    JOIN sized n ON n.id = p.entity_id AND n.period = p.period
    GROUP BY ALL
)
SELECT t.id, t.period, t.snapshot, s.bus, s.bus_carrier, s.carrier, sums.avail_mw, sums.curtailed_mw, t.duration
FROM sums
JOIN t ON t.id = sums.snapshot_id
JOIN (SELECT DISTINCT site, bus, bus_carrier, carrier FROM generators) s ON s.site = sums.site`;

const VARIABLE_AVAILABILITY = availability("carrier IN @variable_carriers");

/** The CTEs t, l, v and b: per period, snapshot, bus and bus carrier, the load and what the variable carriers could have produced (GW), with the hours a snapshot stands for. */
const LOAD_AND_AVAILABLE = `t AS (
    ${SNAPSHOTS}
), l AS (
    SELECT t.period, g.snapshot, g.bus, g.bus_carrier, sum(-g.p) / 1e3 AS gw, any_value(t.duration) AS duration
    FROM (
        ${flows(["Load"])}
    ) g
    JOIN t ON t.snapshot = g.snapshot
    GROUP BY ALL
), v AS (
    SELECT period, snapshot, bus, bus_carrier, sum(avail_mw) / 1e3 AS gw, any_value(duration) AS duration
    FROM (
        ${VARIABLE_AVAILABILITY}
    )
    GROUP BY ALL
), b AS (
    SELECT coalesce(l.period, v.period) AS period, coalesce(l.snapshot, v.snapshot) AS snapshot,
        coalesce(l.bus, v.bus) AS bus, coalesce(l.bus_carrier, v.bus_carrier) AS bus_carrier,
        coalesce(l.gw, 0) AS load, coalesce(v.gw, 0) AS available, coalesce(l.duration, v.duration) AS duration
    FROM l FULL JOIN v ON v.period = l.period AND v.snapshot = l.snapshot AND v.bus = l.bus AND v.bus_carrier = l.bus_carrier
)`;

/** The capacity (MW) of each generator carrier in the periods of the CTE a, up to its GROUP BY. */
const GENERATOR_CAPACITY = `SELECT a.period, e.carrier, sum(n.capacity_mw) AS mw
    FROM (${POWER_CAPACITY}) n
    JOIN properties.entity e ON e.entity = n.entity
    JOIN a ON a.entity = n.entity
    JOIN (
        ${LOCATIONS}
    ) l ON l.entity = n.entity
    WHERE e.ctype = 'Generator'`;

/** The capacity (GW) per period, location and bus carrier of what can run whatever the weather, in the periods of the CTE a. */
const FIRM_CAPACITY = `SELECT a.period, l.bus, l.bus_carrier, sum(n.capacity_mw) / 1e3 AS gw
    FROM (${POWER_CAPACITY}) n
    JOIN properties.entity e ON e.entity = n.entity
    JOIN a ON a.entity = n.entity
    JOIN (
        SELECT pc.connection.entity AS entity, any_value(bl.location) AS bus, any_value(bl.carrier) AS bus_carrier
        FROM properties.connection pc
        JOIN manta.bus_location bl ON bl.bus = pc.bus
        WHERE pc.connection.port = 0 AND NOT bl.virtual
        GROUP BY 1
    ) l ON l.entity = n.entity
    WHERE e.ctype IN ('Generator', 'StorageUnit')
        AND e.carrier NOT IN @variable_carriers AND NOT ${isShedding("e")}
    GROUP BY ALL`;

/** The energy stored per carrier and bus carrier in % of the energy capacity: what `storage_level` reads. */
const STORAGE_LEVEL = `
WITH t AS (
    ${SNAPSHOTS}
), a AS (
    ${ACTIVE}
), cap AS (
    SELECT n.entity, n.value * h.value AS mwh
    FROM attributes.p_nom_opt n
    JOIN attributes.max_hours h ON h.entity = n.entity
    UNION ALL
    SELECT entity, value FROM attributes.e_nom_opt
), soc AS (
    SELECT entity, snapshot, value FROM attributes.state_of_charge
    UNION ALL
    SELECT entity, snapshot, value FROM attributes.e
)
SELECT t.period, t.snapshot, e.carrier, bl.carrier AS bus_carrier,
    100 * sum(abs(${oneportSign("e")}) * s.value) / nullif(sum(abs(${oneportSign("e")}) * c.mwh), 0) AS value, any_value(t.duration) AS duration
FROM soc s
JOIN cap c ON c.entity = s.entity
JOIN t ON t.snapshot = s.snapshot
JOIN a ON a.entity = s.entity AND a.period = t.period
JOIN properties.entity e ON e.entity = s.entity
JOIN properties.connection pc ON pc.connection.entity = s.entity AND pc.connection.port = 0
JOIN manta.bus_location bl ON bl.bus = pc.bus
GROUP BY ALL`;

/** The time steps of the record, on the ids the hourly series name them by: the table the browser reads their times from. */
export const TIME_STEPS = "SELECT id, snapshot, period, duration FROM manta.snapshot";

/**
 * Rows of `id`, a time step, and `value` as one list in time order per group: the values start at
 * `first_step` and follow each other, unless `steps` names the step of each.
 */
const asList = (type: "FLOAT" | "DOUBLE" = "FLOAT", value = "value") => `min(id) AS first_step,
    CASE WHEN max(id) - min(id) + 1 <> count(*) THEN list(id ORDER BY id) END AS steps,
    list(${value}::${type} ORDER BY id) AS hourly`;

/** The hourly series of `rows`, one per set of labels, as HOURLY describes them. */
const asSeries = (rows: string, type?: "FLOAT" | "DOUBLE") => `
SELECT measure, component, carrier, bus_carrier, virtual, ${asList(type)}
FROM (
    ${rows}
)
GROUP BY ALL`;

/**
 * Hourly series added up over their places, the tables the browser answers queries over time from:
 * one row per series, with its labels and its values as a list, as a row per value takes twice the
 * bytes. Each table is one pass over an hourly attribute, and names the carrier roles only where
 * its values depend on them, so that a changed role fills no other.
 */
const HOURLY = {
  /** `power`: the rows of `power_balance` (GW). */
  power: `
WITH t AS (
    ${SNAPSHOTS}
), ports AS (
    SELECT e.connection, e.ctype AS component, ${shownCarrier("e")} AS carrier, e.bus_carrier, e.virtual,
        ${injection("e", "1")} AS direction,
        dense_rank() OVER (ORDER BY e.ctype, ${shownCarrier("e")}, e.bus_carrier, e.virtual) AS series
    FROM manta.connection_site e
    WHERE e.ctype IN (${BALANCED_TYPES})
), added AS (
    SELECT ports.series, t.id, sum(ports.direction * p.value) / 1e3 AS value
    FROM attributes.p p
    JOIN ports ON ports.connection = p.connection
    JOIN t ON t.snapshot = p.snapshot
    GROUP BY ALL
), shed AS (
    SELECT bl.carrier AS bus_carrier, bl.virtual, t.id, sum(s.value) / 1e3 AS value
    FROM @p_shed s
    JOIN manta.bus_location bl ON bl.bus = s.bus
    JOIN t ON t.snapshot = s.snapshot
    GROUP BY ALL
)
SELECT 'power' AS measure, component, carrier, bus_carrier, virtual, lists.* EXCLUDE (series)
FROM (SELECT series, ${asList()} FROM added GROUP BY series) lists
JOIN (SELECT DISTINCT series, component, carrier, bus_carrier, virtual FROM ports) USING (series)
UNION ALL
SELECT 'power', 'Bus', '${LOAD_SHEDDING}', bus_carrier, virtual, ${asList()}
FROM shed
GROUP BY bus_carrier, virtual`,
  /**
   * What the generators with a p_max_pu could have produced (`available`) and did not
   * (`curtailed`), in GW, and the latter in % of all the carrier's capacity (`curtailed_share`). As
   * DOUBLE: an unbuilt capacity can be so small that a FLOAT of its power is 0.
   */
  weather: `
WITH weather AS MATERIALIZED (
    SELECT id, period, carrier, bus_carrier, sum(avail_mw) AS avail_mw, sum(curtailed_mw) AS curtailed_mw
    FROM (
        ${availability()}
    )
    GROUP BY ALL
), a AS (
    ${ACTIVE}
), cap AS (
    ${GENERATOR_CAPACITY}
    GROUP BY ALL
)
${asSeries(
  `SELECT 'available' AS measure, NULL AS component, carrier, bus_carrier, false AS virtual, id, avail_mw / 1e3 AS value
    FROM weather
    UNION ALL
    SELECT 'curtailed', NULL, carrier, bus_carrier, false, id, curtailed_mw / 1e3
    FROM weather
    UNION ALL
    SELECT 'curtailed_share', NULL, carrier, NULL, false, w.id, 100 * sum(w.curtailed_mw) / nullif(any_value(cap.mw), 0)
    FROM weather w
    JOIN cap USING (period, carrier)
    GROUP BY ALL`,
  "DOUBLE",
)}`,
  /**
   * Power in % of capacity: the output of each generator carrier over all its capacity
   * (`generated_share`), and the utilisation of a carrier's assets added up (`used`), with how many
   * they are (`assets`). As DOUBLE: over an unbuilt capacity a share can be too large for a FLOAT.
   */
  shares: `
WITH t AS (
    ${SNAPSHOTS}
), a AS (
    ${ACTIVE}
), cap AS (
    ${GENERATOR_CAPACITY}
    GROUP BY ALL
), asset AS (
    SELECT entity, value AS mw FROM attributes.p_nom_opt WHERE value > 0
    UNION ALL
    SELECT entity, value FROM attributes.s_nom_opt WHERE value > 0
), ports AS (
    SELECT e.connection, a.period, 'generated_share' AS measure, NULL AS component, e.carrier, NULL AS bus_carrier,
        100 * ${oneportSign("e")} / nullif(cap.mw, 0) AS per_mw, 0 AS per_absolute_mw
    FROM manta.entity_site e
    JOIN a ON a.entity = e.entity
    JOIN attributes.p_nom_opt n ON n.entity = e.entity
    JOIN cap ON cap.period = a.period AND cap.carrier = e.carrier
    WHERE e.ctype = 'Generator'
    UNION ALL
    SELECT e.connection, a.period, 'used', b.ctype, b.carrier, bl.carrier, 0, 100 / asset.mw
    FROM manta.branches b
    JOIN manta.connection_site e ON e.entity = b.entity AND e.port = 0
    JOIN manta.bus_location bl ON bl.bus = b.bus0
    JOIN asset ON asset.entity = b.entity
    JOIN a ON a.entity = b.entity
    WHERE b.ctype IN ('Line', 'Link')
    UNION ALL
    SELECT e.connection, a.period, 'used', 'StorageUnit', e.carrier || ' ' || d.direction, e.bus_carrier,
        d.sign * 50 / asset.mw, 50 / asset.mw
    FROM manta.entity_site e
    CROSS JOIN (VALUES ('charging', -1), ('discharging', 1)) AS d(direction, sign)
    JOIN asset ON asset.entity = e.entity
    JOIN a ON a.entity = e.entity
    WHERE e.ctype = 'StorageUnit'
), numbered AS (
    SELECT *, dense_rank() OVER (ORDER BY measure, component, carrier, bus_carrier) AS series FROM ports
), added AS (
    SELECT n.series, t.id, sum(n.per_mw * p.value + n.per_absolute_mw * abs(p.value)) AS value, count(*) AS assets
    FROM attributes.p p
    JOIN numbered n ON n.connection = p.connection
    JOIN t ON t.snapshot = p.snapshot AND t.period = n.period
    GROUP BY ALL
), named AS (
    SELECT DISTINCT series, measure, component, carrier, bus_carrier FROM numbered
)
SELECT measure, component, carrier, bus_carrier, false AS virtual, lists.* EXCLUDE (series)
FROM (SELECT series, ${asList("DOUBLE")} FROM added GROUP BY series) lists
JOIN named USING (series)
UNION ALL
SELECT 'assets', component, carrier, bus_carrier, false, lists.* EXCLUDE (series)
FROM (SELECT series, ${asList("DOUBLE", "assets")} FROM added GROUP BY series) lists
JOIN named USING (series)
WHERE measure = 'used'`,
  /** `stored`: the rows of `storage_level`. */
  storage:
    asSeries(`SELECT 'stored' AS measure, NULL AS component, s.carrier, s.bus_carrier, false AS virtual, t.id, s.value
    FROM (
        ${STORAGE_LEVEL}
    ) s
    JOIN manta.snapshot t ON t.snapshot = s.snapshot`),
  /**
   * The load shed (GW). At the locations with a load: all of it (`unserved`), and that of the
   * locations which draw power at the time (`unserved_of_demand`), with what they draw (`demand`).
   * At the rows of `shedding_balance`: the load `shed` and the `firm` capacity.
   */
  shedding: `
WITH t AS (
    ${SNAPSHOTS}
), a AS (
    ${ACTIVE}
), f AS (
    ${FIRM_CAPACITY}
), weather AS (
    SELECT DISTINCT e.connection, a.period
    FROM manta.entity_site e
    JOIN a ON a.entity = e.entity
    JOIN attributes.p_nom_opt n ON n.entity = e.entity
    WHERE e.ctype = 'Generator' AND e.carrier IN @variable_carriers
        AND e.entity IN (SELECT DISTINCT entity FROM attributes.p_max_pu)
), near AS MATERIALIZED (
    SELECT t.id, t.period, CASE WHEN ${isShedding("e")} THEN 'Shedding' ELSE e.ctype END AS kind,
        e.bus, e.bus_carrier, sum(${injection("e", "p.value")}) / 1e3 AS gw
    FROM attributes.p p
    JOIN manta.entity_site e ON e.connection = p.connection
    JOIN t ON t.snapshot = p.snapshot
    LEFT JOIN weather w ON w.connection = p.connection AND w.period = t.period
    WHERE e.ctype = 'Load' OR ${isShedding("e")}
        OR (e.ctype = 'Generator' AND e.carrier IN @variable_carriers AND w.period IS NOT NULL)
    GROUP BY ALL
), s AS (
    SELECT id, bus, bus_carrier, sum(gw) AS gw
    FROM (
        SELECT id, bus, bus_carrier, gw FROM near WHERE kind = 'Shedding'
        UNION ALL
        SELECT t.id, bl.location, bl.carrier, v.value / 1e3
        FROM @p_shed v
        JOIN manta.bus_location bl ON bl.bus = v.bus
        JOIN t ON t.snapshot = v.snapshot
        WHERE NOT bl.virtual
    )
    GROUP BY ALL
), d AS (
    SELECT l.id, sum(l.gw) AS demand, sum(coalesce(s.gw, 0)) AS unserved,
        sum(CASE WHEN l.gw = 0 THEN 0 ELSE coalesce(s.gw, 0) END) AS unserved_of_demand
    FROM (SELECT id, bus, -sum(gw) AS gw FROM near WHERE kind = 'Load' GROUP BY ALL) l
    LEFT JOIN (SELECT id, bus, sum(gw) AS gw FROM s GROUP BY ALL) s ON s.id = l.id AND s.bus = l.bus
    GROUP BY l.id
), b AS (
    SELECT DISTINCT id, period, bus, bus_carrier FROM near WHERE kind <> 'Shedding'
), balanced AS (
    SELECT b.id, b.bus_carrier, sum(coalesce(f.gw, 0)) AS firm, sum(coalesce(s.gw, 0)) AS shed
    FROM b
    LEFT JOIN f ON f.period = b.period AND f.bus = b.bus AND f.bus_carrier = b.bus_carrier
    LEFT JOIN s ON s.id = b.id AND s.bus = b.bus AND s.bus_carrier = b.bus_carrier
    GROUP BY ALL
)
${asSeries(`SELECT 'demand' AS measure, NULL AS component, NULL AS carrier, NULL AS bus_carrier, false AS virtual, id, demand AS value
    FROM d
    UNION ALL
    SELECT 'unserved', NULL, NULL, NULL, false, id, unserved FROM d
    UNION ALL
    SELECT 'unserved_of_demand', NULL, NULL, NULL, false, id, unserved_of_demand FROM d
    UNION ALL
    SELECT 'firm', NULL, NULL, bus_carrier, false, id, firm FROM balanced
    UNION ALL
    SELECT 'shed', NULL, NULL, bus_carrier, false, id, shed FROM balanced`)}`,
};

/** The series of the load and of what the variable carriers could have produced, with a WHERE that can go on. */
const LOAD_AND_AVAILABLE_SERIES = `SELECT * FROM series
    WHERE (measure = 'power' AND component = 'Load' AND NOT virtual)
        OR (measure = 'available' AND carrier IN @variable_carriers)`;

/** The `quantity` labels of the shedding_balance table; the chart draws the threshold and the shed marks by them. */
export const SHEDDING_QUANTITIES = {
  residual: "Residual load",
  firm: "Firm capacity",
  shed: "Load shed",
} as const;

export const BUILT_IN_QUERIES: BuiltInQuery[] = [
  builtIn({
    name: "supply",
    label: "Supply",
    description:
      "Energy generators supply, per carrier: power × the hours each snapshot stands for.",
    unit: "TWh",
    valueLabel: "Supply",
    kind: "energy",
    columns: TIMED,
    weighting: "duration",
    assumptions: [
      "Generators only; storage discharge and link output are not supply here.",
      SHED_AS_SUPPLY,
      PER_YEAR,
      LOCATION,
    ],
    sql: `
WITH g AS (
    ${supplied(["Generator"])}
), t AS (
    ${SNAPSHOTS}
)
SELECT t.period, t.snapshot, g.bus, g.carrier, g.p * t.duration / 1e6 AS value, t.duration
FROM g JOIN t ON t.snapshot = g.snapshot`,
    total: {
      table: "energy",
      sql: "SELECT period, bus, carrier, value FROM energy WHERE component IN ('Generator', 'Bus') AND NOT virtual",
    },
  }),
  builtIn({
    name: "withdrawal",
    label: "Withdrawal",
    description: "Energy loads draw, per carrier: power × the hours each snapshot stands for.",
    unit: "TWh",
    valueLabel: "Withdrawal",
    kind: "energy",
    columns: TIMED,
    weighting: "duration",
    assumptions: [
      "Loads only; storage charging and electrolysis are not withdrawal here.",
      PER_YEAR,
      LOCATION,
    ],
    sql: `
WITH g AS (
    ${flows(["Load"])}
), t AS (
    ${SNAPSHOTS}
)
SELECT t.period, t.snapshot, g.bus, g.carrier, -g.p * t.duration / 1e6 AS value, t.duration
FROM g JOIN t ON t.snapshot = g.snapshot`,
    total: {
      table: "energy",
      sql: "SELECT period, bus, carrier, -value AS value FROM energy WHERE component = 'Load' AND NOT virtual",
    },
  }),
  builtIn({
    name: "dispatch",
    label: "Dispatch",
    description: "Power output of generators and storage units per carrier, at each snapshot.",
    unit: "GW",
    valueLabel: "Power",
    kind: "power",
    columns: TIMED_BY_BUS_CARRIER,
    weighting: "duration",
    assumptions: [
      "Generators and storage units; storage charging is negative. Links and stores are left out.",
      SHED_AS_SUPPLY,
      BUS_CARRIER,
      LOCATION,
    ],
    sql: `
WITH g AS (
    ${supplied(["Generator", "StorageUnit"])}
), t AS (
    ${SNAPSHOTS}
)
SELECT t.period, t.snapshot, g.bus, g.carrier, g.bus_carrier, g.p / 1e3 AS value, t.duration
FROM g JOIN t ON t.snapshot = g.snapshot`,
    hourly: {
      tables: [HOURLY.power],
      labels: ["carrier", "bus_carrier"],
      terms:
        "SELECT carrier, bus_carrier, name, '1' AS factor FROM series WHERE component IN ('Generator', 'StorageUnit', 'Bus') AND NOT virtual",
    },
  }),
  builtIn({
    name: "load",
    label: "Load",
    description: "Power loads draw at each snapshot, per carrier: the demand dispatch has to meet.",
    unit: "GW",
    valueLabel: "Load",
    kind: "power",
    columns: TIMED_BY_BUS_CARRIER,
    weighting: "duration",
    assumptions: [
      "Loads only: storage charging and electrolysis are not load here.",
      BUS_CARRIER,
      LOCATION,
    ],
    sql: `
WITH g AS (
    ${flows(["Load"])}
), t AS (
    ${SNAPSHOTS}
)
SELECT t.period, t.snapshot, g.bus, g.carrier, g.bus_carrier, -g.p / 1e3 AS value, t.duration
FROM g JOIN t ON t.snapshot = g.snapshot`,
    hourly: {
      tables: [HOURLY.power],
      labels: ["carrier", "bus_carrier"],
      terms:
        "SELECT carrier, bus_carrier, name, '-1' AS factor FROM series WHERE component = 'Load' AND NOT virtual",
    },
  }),
  builtIn({
    name: "prices",
    label: "Bus prices",
    description: "Marginal price at each bus, per bus carrier (AC, H2, …).",
    unit: "€/MWh",
    valueLabel: "Price",
    kind: "price",
    columns: TIMED_BY_BUS_CARRIER,
    weighting: "duration",
    assumptions: [
      "Averages over buses are plain; over time they weight each snapshot by its hours.",
      "`carrier` and `bus_carrier` are both the bus's carrier here, so the sector filter and the carrier column agree.",
      LOCATION,
    ],
    sql: `
WITH t AS (
    ${SNAPSHOTS}
)
SELECT t.period, t.snapshot, bl.location AS bus, bl.carrier, bl.carrier AS bus_carrier, m.value, t.duration
FROM attributes.marginal_price m
JOIN manta.bus_location bl ON bl.bus = m.bus
JOIN t ON t.snapshot = m.snapshot
WHERE NOT bl.virtual`,
  }),
  builtIn({
    name: "demand_weighted_price",
    label: "Demand-weighted price",
    description:
      "The price loads pay at each bus over a period: each snapshot's price weighted by the load drawn then.",
    unit: "€/MWh",
    valueLabel: "Price",
    kind: "price",
    columns: ["period", "bus", "bus_carrier"],
    weighting: "weight",
    assumptions: [
      "Loads only, priced at the bus they are attached to.",
      "`weight` is the energy the loads draw (MWh), not hours: an average over buses weights each bus by its demand, so the system's price is its total payment over its total demand.",
      LOCATION,
    ],
    sql: `
WITH l AS (
    ${flows(["Load"])}
), t AS (
    ${SNAPSHOTS}
), pr AS (
    SELECT m.bus AS bus_id, m.snapshot, m.value
    FROM attributes.marginal_price m
)
SELECT t.period, l.bus, l.bus_carrier,
    sum(pr.value * -l.p * t.duration) / nullif(sum(-l.p * t.duration), 0) AS value,
    sum(-l.p * t.duration) AS weight
FROM l
JOIN t ON t.snapshot = l.snapshot
JOIN pr ON pr.snapshot = l.snapshot AND pr.bus_id = l.bus_id
GROUP BY t.period, l.bus, l.bus_carrier`,
  }),
  builtIn({
    name: "energy_balance",
    label: "Energy balance",
    description:
      "The energy that enters each bus, per component and carrier: positive for supply, negative for consumption.",
    unit: "TWh",
    valueLabel: "Energy",
    kind: "energy",
    columns: ["period", "snapshot", "bus", "country", "bus_carrier", "component", "carrier"],
    weighting: "duration",
    assumptions: [
      "One-port components (generators, storage units, stores, loads) enter the bus as sign × p, so generators are positive and loads negative.",
      "Every port of a link, line, transformer or process enters its bus as −p, as in PyPSA's energy_balance: a link's input is negative, its output positive.",
      "Virtual buses (such as a gas bus at EU) are kept, so their rows have no region on a map.",
      SHED_AS_SUPPLY,
      "p_shed has the component Bus.",
      PER_YEAR,
      LOCATION,
    ],
    sql: balance("t.duration / 1e6"),
    total: {
      table: "energy",
      sql: "SELECT period, bus, country, bus_carrier, component, carrier, value FROM energy",
    },
  }),
  builtIn({
    name: "branch_flow",
    label: "Branch flow",
    description:
      "The energy each line and link carries between two locations, from bus0 towards bus1: negative when it flows the other way.",
    unit: "TWh",
    valueLabel: "Energy",
    kind: "energy",
    columns: ["period", "snapshot", "bus0", "bus1", "component", "carrier"],
    weighting: "duration",
    assumptions: [
      "The flow at the branch's input (port 0) × the snapshot's hours, as PyPSA signs it: positive from bus0 to bus1.",
      "Branches between two locations only; links within one location (electrolysers, heat pumps) are left out.",
      PER_YEAR,
    ],
    sql: `
WITH t AS (
    ${SNAPSHOTS}
)
SELECT t.period, t.snapshot, b.location0 AS bus0, b.location1 AS bus1, b.ctype AS component, b.carrier,
    p.value * t.duration / 1e6 AS value, t.duration
FROM attributes.p p
JOIN manta.branches b ON b.entity = p.connection.entity
JOIN t ON t.snapshot = p.snapshot
WHERE p.connection.port = 0 AND b.scope = 'between'`,
    total: {
      table: "energy",
      sql: "SELECT period, bus AS bus0, unnest(far_buses) AS bus1, component, carrier, -value AS value FROM energy",
    },
  }),
  builtIn({
    name: "electricity_shares",
    label: "Electricity shares",
    description:
      "The renewable share of the electricity generated and the reliance on storage, per period.",
    unit: "%",
    valueLabel: "Share",
    kind: "static",
    columns: ["period", "measure"],
    weighting: null,
    assumptions: [
      "Read from the energy balance of the AC buses, positive flows only.",
      "The bus and country filters narrow both shares to what is generated and delivered at the locations they keep, so a country's share is of the electricity generated there, without imports. No carrier or time filter narrows them.",
      "Renewable share: generators, hydro reservoirs and conversion links, of which the variable carriers (a project setting: wind, solar and run of river by default), hydro and biomass are renewable. DC links and storage are left out.",
      "Storage reliance: electricity delivered by storage units (hydro reservoirs excepted) and by links with a port on a storage bus carrier, as a share of generator output.",
      "A storage bus carrier is one where only Stores are attached, such as battery or H2 in an electricity-only model; the rule looks at every Store of the whole system, before any filter.",
      `${SHED_AS_SUPPLY} It is generator output in both shares, and not renewable.`,
    ],
    sql: electricityShares(`SELECT period, bus, bus_carrier, component, carrier, sum(value) FILTER (WHERE value > 0) AS value
    FROM (
        ${balance("t.duration / 1e6")}
    )
    GROUP BY ALL`),
    total: {
      table: "energy",
      sql: electricityShares(
        "SELECT period, bus, bus_carrier, component, carrier, delivered AS value FROM energy",
      ),
    },
  }),
  builtIn({
    name: "capture_price",
    label: "Capture price",
    description:
      "The price each carrier earns per MWh it delivers to the AC buses: the bus price weighted by its own output.",
    unit: "€/MWh",
    valueLabel: "Capture price",
    kind: "price",
    columns: ["period", "bus", "carrier"],
    weighting: "weight",
    assumptions: [
      "Generators and storage units while they supply (p > 0), at AC buses, at that bus's marginal price; links that deliver electricity are not counted yet.",
      NOT_SOLD,
      "`weight` is the energy delivered (MWh), so an average over buses weights each by its output.",
      "No snapshot column, so the time filter does not narrow it.",
      LOCATION,
    ],
    sql: sales(`
    sum(pr.value * g.p * t.duration) / nullif(sum(g.p * t.duration), 0) AS value, sum(g.p * t.duration) AS weight`),
    total: {
      table: "sales",
      sql: "SELECT period, bus, carrier, payment / nullif(sold, 0) AS value, sold AS weight FROM sales",
    },
  }),
  builtIn({
    name: "revenue",
    label: "Revenue",
    description:
      "What each carrier earns a year selling at the bus price: output times price, before costs.",
    unit: "M€/a",
    valueLabel: "Revenue",
    kind: "static",
    columns: ["period", "bus", "carrier"],
    weighting: null,
    assumptions: [
      "Generators and storage units while they supply (p > 0), at AC buses, at that bus's marginal price.",
      NOT_SOLD,
      "Each snapshot counts by snapshot_weighting_objective, as its costs do.",
      PER_YEAR,
      LOCATION,
    ],
    sql: sales(" sum(pr.value * g.p * t.objective_weight) / 1e6 AS value"),
    total: {
      table: "sales",
      sql: "SELECT period, bus, carrier, revenue / 1e6 AS value FROM sales",
    },
  }),
  builtIn({
    name: "lcoe",
    label: "Levelised cost of electricity",
    description:
      "Each generator carrier's annualised capex and opex divided by the energy its generators delivered.",
    unit: "€/MWh",
    valueLabel: "Cost",
    kind: "price",
    columns: ["period", "carrier", "cost_type"],
    weighting: null,
    assumptions: [
      "Costs of generators as in carrier_costs, over the output of the carrier's generators, so it reflects the capacity factor the model chose.",
      "Storage and conversion are not included: only carriers with generators have a value here.",
      NOT_SOLD,
      ACTIVE_RULE,
    ],
    sql: `
WITH g AS (
    ${flows(["Generator"])}
), t AS (
    ${SNAPSHOTS}
), out AS (
    SELECT t.period, g.carrier, sum(g.p * t.duration) AS mwh
    FROM g JOIN t ON t.snapshot = g.snapshot
    WHERE NOT ${isShedding("g")}
    GROUP BY ALL
), c AS (
    SELECT period, carrier, cost_type, sum(value) AS eur
    FROM (
        ${COSTS}
    )
    WHERE component = 'Generator'
    GROUP BY ALL
)
SELECT c.period, c.carrier, c.cost_type, c.eur / nullif(out.mwh, 0) AS value
FROM c JOIN out ON out.period = c.period AND out.carrier = c.carrier`,
    total: {
      table: "costs",
      sql: `
WITH out AS (
    SELECT period, carrier, sum(value) AS mwh
    FROM costs
    WHERE quantity = 'Energy' AND component = 'Generator'
    GROUP BY ALL
), c AS (
    SELECT period, carrier, quantity AS cost_type, sum(value) AS eur
    FROM costs
    WHERE quantity IN ('Capex', 'Opex') AND component = 'Generator'
    GROUP BY ALL
)
SELECT c.period, c.carrier, c.cost_type, c.eur / nullif(out.mwh, 0) AS value
FROM c JOIN out ON out.period = c.period AND out.carrier = c.carrier`,
    },
  }),
  builtIn({
    name: "merit_order",
    label: "Merit order",
    description:
      "What each generator carrier offers and what each kind of demand bids, per bus and snapshot: the supply and demand curves of the market.",
    unit: "GW",
    valueLabel: "Power",
    kind: "power",
    columns: ["period", "snapshot", "bus", "bus_carrier", "carrier", "quantity"],
    weighting: "duration",
    assumptions: [
      "`quantity` is Available (p_nom_opt × p_max_pu, or p_nom_opt without a series), Generated (the dispatch) and Available × cost for the generators, in GW; Demand and Demand × price for the demand bids. The two products are in GW × €/MWh, so a sum over places and an average over time divided by the matching power gives the offer's or bid's cost in €/MWh.",
      "Offers are generators only, at the marginal_cost of that snapshot, else the constant. Storage is left out of the supply curve, and so are the shedding carrier's generators: their huge capacity and cost would set every price.",
      "Demand is loads, bid at the highest offer of that snapshot (the price cap, without the shedding carrier's), and links that turn the bus's energy into another sector's (electrolysis, heat pumps), bid at their output bus's price × efficiency. Links between buses of one sector are transmission and are not demand.",
      ACTIVE_RULE,
      LOCATION,
    ],
    sql: `
WITH t AS (
    ${SNAPSHOTS}
), generators AS NOT MATERIALIZED (
    ${ENTITIES} WHERE ctype = 'Generator' AND carrier IS DISTINCT FROM @shedding_carrier
), c AS (
    SELECT generators.id, generators.ctype, generators.sign, generators.site, a.period, n.max_injection_mw, coalesce(pk.value, 1) AS pu, coalesce(mk.value, 0) AS cost
    FROM generators
    JOIN (
        ${ACTIVE}
    ) a ON a.entity = generators.entity
    JOIN (${POWER_CAPACITY}) n ON n.entity = generators.entity
    LEFT JOIN (${CONSTANT("p_max_pu")}) pk ON pk.entity = generators.entity
    LEFT JOIN (${CONSTANT("marginal_cost")}) mk ON mk.entity = generators.entity
), dispatch AS (
    ${NUMBERED_DISPATCH}
), g AS (
    SELECT p.entity_id, p.snapshot_id, c.site, c.max_injection_mw, c.pu, c.cost, ${injection("c", "p.value")} AS mw
    FROM dispatch p
    JOIN c ON c.id = p.entity_id AND c.period = p.period
), pu_series AS (
    SELECT generators.id AS entity_id, t.id AS snapshot_id, pu.value
    FROM attributes.p_max_pu pu
    JOIN generators ON generators.entity = pu.entity
    JOIN t ON t.snapshot = pu.snapshot
), cost_series AS (
    SELECT generators.id AS entity_id, t.id AS snapshot_id, mc.value
    FROM attributes.marginal_cost mc
    JOIN generators ON generators.entity = mc.entity
    JOIN t ON t.snapshot = mc.snapshot
), priced AS (
    SELECT n.site, n.snapshot_id, n.max_injection_mw * coalesce(pu.value, n.pu) / 1e3 AS available,
        greatest(n.mw, 0) / 1e3 AS generated, coalesce(ms.value, n.cost) AS cost
    FROM g n
    LEFT JOIN pu_series pu ON pu.entity_id = n.entity_id AND pu.snapshot_id = n.snapshot_id
    LEFT JOIN cost_series ms ON ms.entity_id = n.entity_id AND ms.snapshot_id = n.snapshot_id
), sums AS (
    SELECT site, snapshot_id, sum(available) AS available, sum(generated) AS generated,
        sum(available * cost) AS available_cost, max(cost) AS price
    FROM priced
    GROUP BY ALL
), s AS (
    SELECT t.period, t.snapshot, l.bus, l.bus_carrier, l.carrier, sums.* EXCLUDE (site, snapshot_id), t.duration
    FROM sums
    JOIN t ON t.id = sums.snapshot_id
    JOIN (SELECT DISTINCT site, bus, bus_carrier, carrier FROM generators) l ON l.site = sums.site
), cap AS (
    SELECT period, snapshot, max(price) AS price FROM s GROUP BY ALL
), d AS (
    SELECT t.period, g.snapshot, g.bus, g.bus_carrier, coalesce(g.carrier, 'load') AS carrier,
        -g.p / 1e3 AS demand, cap.price AS price, t.duration
    FROM (
        ${flows(["Load"])}
    ) g
    JOIN t ON t.snapshot = g.snapshot
    JOIN cap ON cap.period = t.period AND cap.snapshot = g.snapshot
    UNION ALL
    SELECT t.period, g.snapshot, g.bus, g.bus_carrier, g.carrier,
        -g.p / 1e3, mp.value * coalesce(ef.value, 1), t.duration
    FROM (
        ${flows(["Link"])}
    ) g
    JOIN t ON t.snapshot = g.snapshot
    JOIN properties.connection oc ON oc.connection.entity = g.entity AND oc.connection.port = 1
    JOIN manta.bus_location ob ON ob.bus = oc.bus
    JOIN attributes.marginal_price mp ON mp.bus = oc.bus AND mp.snapshot = g.snapshot
    LEFT JOIN attributes.efficiency ef ON ef.connection = oc.connection AND ef.snapshot.timestep IS NULL
    WHERE g.p < 0 AND ob.carrier <> g.bus_carrier
)
SELECT period, snapshot, bus, bus_carrier, carrier, q.quantity,
    CASE q.quantity WHEN 'Available' THEN available WHEN 'Generated' THEN generated ELSE available_cost END AS value, duration
FROM s CROSS JOIN (VALUES ('Available'), ('Generated'), ('Available × cost')) AS q(quantity)
UNION ALL
SELECT period, snapshot, bus, bus_carrier, carrier, q.quantity,
    CASE q.quantity WHEN 'Demand' THEN demand ELSE demand * price END, duration
FROM d CROSS JOIN (VALUES ('Demand'), ('Demand × price')) AS q(quantity)`,
  }),
  builtIn({
    name: "unserved_energy",
    label: "Unserved energy",
    description:
      "The load shed at each load bus and snapshot, as energy. A row of 0 for every load bus when there is none.",
    unit: "GWh",
    valueLabel: "Unserved energy",
    kind: "energy",
    columns: ["period", "snapshot", "bus"],
    weighting: "duration",
    assumptions: [
      SHED_RULE,
      "Every bus with a load has a row, so a run that sheds nothing reads 0 and not 'no data'.",
      PER_YEAR,
      LOCATION,
    ],
    sql: `
WITH t AS (
    ${SNAPSHOTS}
), l AS (
    SELECT snapshot, bus FROM (
        ${flows(["Load"])}
    ) GROUP BY ALL
), s AS (
    SELECT snapshot, bus, sum(p) AS mw FROM (
        ${SHED}
    ) GROUP BY ALL
)
SELECT t.period, t.snapshot, l.bus, coalesce(s.mw, 0) * t.duration / 1e3 AS value, t.duration
FROM l
JOIN t ON t.snapshot = l.snapshot
LEFT JOIN s ON s.snapshot = l.snapshot AND s.bus = l.bus`,
    hourly: {
      tables: [HOURLY.shedding],
      labels: [],
      terms: "SELECT name, 'duration' AS factor FROM series WHERE measure = 'unserved'",
    },
  }),
  builtIn({
    name: "utilisation",
    label: "Utilisation",
    description:
      "How much of its capacity each line, link and storage unit uses at each snapshot: its flow over its optimised capacity.",
    unit: "%",
    valueLabel: "Utilisation",
    kind: "price",
    columns: [
      "period",
      "snapshot",
      "bus",
      "bus1",
      "bus_carrier",
      "component",
      "carrier",
      "scope",
      "connection",
    ],
    weighting: "duration",
    assumptions: [
      "Lines and links: |flow at the input| over s_nom_opt or p_nom_opt, against the capacity alone (not times p_max_pu).",
      "Storage units: charging and discharging are two rows, carrier 'X charging' and 'X discharging', each over p_nom_opt; a snapshot that does not charge counts 0.",
      "`scope` is between for a line or link between two locations, within for one inside a location (captive: electrolysers, heat pumps), and storage for a storage unit.",
      "Capacity of what is active in the period; assets with no capacity are left out.",
      ACTIVE_RULE,
    ],
    sql: `
WITH t AS (
    ${SNAPSHOTS}
), a AS (
    ${ACTIVE}
), cap AS (
    SELECT entity, value AS mw FROM attributes.p_nom_opt
    UNION ALL
    SELECT entity, value FROM attributes.s_nom_opt
), br AS (
    SELECT t.period, t.snapshot, b.location0 AS bus, b.location1 AS bus1, bl.carrier AS bus_carrier,
        b.ctype AS component, b.carrier, b.scope,
        b.location0 || ' – ' || b.location1 || ' · ' || coalesce(b.carrier, b.ctype) AS connection,
        100 * abs(p.value) / c.mw AS value, t.duration
    FROM attributes.p p
    JOIN manta.branches b ON b.entity = p.connection.entity
    JOIN manta.bus_location bl ON bl.bus = b.bus0
    JOIN cap c ON c.entity = b.entity AND c.mw > 0
    JOIN t ON t.snapshot = p.snapshot
    JOIN a ON a.entity = b.entity AND a.period = t.period
    WHERE p.connection.port = 0 AND b.ctype IN ('Line', 'Link')
), su AS (
    SELECT t.period, t.snapshot, g.bus, g.bus AS bus1, g.bus_carrier, 'StorageUnit' AS component,
        g.carrier || ' ' || d.direction AS carrier, 'storage' AS scope, g.entity AS connection,
        100 * greatest(d.sign * g.p_raw, 0) / c.mw AS value, t.duration
    FROM (
        ${flows(["StorageUnit"])}
    ) g
    CROSS JOIN (VALUES ('charging', -1), ('discharging', 1)) AS d(direction, sign)
    JOIN cap c ON c.entity = g.entity AND c.mw > 0
    JOIN t ON t.snapshot = g.snapshot
    JOIN a ON a.entity = g.entity AND a.period = t.period
)
SELECT * FROM br
UNION ALL
SELECT * FROM su`,
    hourly: {
      tables: [HOURLY.shares],
      labels: ["component", "carrier", "bus_carrier"],
      terms: `
SELECT u.component, u.carrier, u.bus_carrier, u.name, '1' AS factor, n.name AS weight
FROM series u JOIN series n ON n.component = u.component AND n.carrier IS NOT DISTINCT FROM u.carrier
    AND n.bus_carrier IS NOT DISTINCT FROM u.bus_carrier
WHERE u.measure = 'used' AND n.measure = 'assets'`,
    },
  }),
  builtIn({
    name: "power_balance",
    label: "Power balance",
    description:
      "The power that enters each bus at each snapshot, per component and carrier: positive for supply, negative for consumption.",
    unit: "GW",
    valueLabel: "Power",
    kind: "power",
    columns: ["period", "snapshot", "bus", "country", "bus_carrier", "component", "carrier"],
    weighting: "duration",
    assumptions: [
      "The rows of energy_balance as power, so its height does not depend on how many hours a snapshot stands for.",
      "Every port of a link, line, transformer or process enters its bus as −p, as in PyPSA: a link's input is negative, its output positive.",
      SHED_AS_SUPPLY,
      "p_shed has the component Bus.",
      LOCATION,
    ],
    sql: balance("1 / 1e3"),
    hourly: {
      tables: [HOURLY.power],
      labels: ["component", "carrier", "bus_carrier"],
      terms: "SELECT component, carrier, bus_carrier, name, '1' AS factor FROM series",
    },
  }),
  builtIn({
    name: "capacity_factor",
    label: "Capacity factor of generators",
    description:
      "Each generator carrier's output, and what it curtailed, as a share of its installed capacity at each snapshot.",
    unit: "%",
    valueLabel: "Capacity factor",
    kind: "price",
    columns: ["period", "snapshot", "carrier", "share"],
    weighting: "duration",
    assumptions: [
      "A carrier's output over the capacity of its generators active in the period (p_nom_opt), so a longer time averages by hours.",
      "`share` is Generated or Curtailed; curtailment is available power (p_nom_opt × p_max_pu) minus output, for generators with a p_max_pu series.",
      "One value per carrier for the whole system: there is no bus column, so the bus filter does not narrow it.",
      "The shedding carrier's generators are left out: their capacity is a modelling device, not installed power.",
      ACTIVE_RULE,
    ],
    sql: `
WITH t AS (
    ${SNAPSHOTS}
), generators AS NOT MATERIALIZED (
    ${ENTITIES} WHERE ctype = 'Generator'
), a AS (
    ${ACTIVE}
), cap AS (
    ${GENERATOR_CAPACITY} AND e.carrier IS DISTINCT FROM @shedding_carrier
    GROUP BY ALL
), curtailed AS (
    SELECT period, snapshot, carrier, sum(curtailed_mw) AS mw
    FROM (
        ${availability()}
    )
    GROUP BY ALL
), sized AS (
    SELECT generators.id, generators.ctype, generators.sign, generators.carrier, a.period
    FROM generators
    JOIN a ON a.entity = generators.entity
    JOIN (${POWER_CAPACITY}) n ON n.entity = generators.entity
), dispatch AS (
    ${NUMBERED_DISPATCH}
), sums AS (
    SELECT p.snapshot_id, z.carrier, sum(${injection("z", "p.value")}) AS mw
    FROM dispatch p
    JOIN sized z ON z.id = p.entity_id AND z.period = p.period
    GROUP BY ALL
), produced AS (
    SELECT t.period, t.snapshot, sums.carrier, sums.mw, t.duration
    FROM sums
    JOIN t ON t.id = sums.snapshot_id
), gen AS (
    SELECT p.period, p.snapshot, p.carrier, p.mw AS out_mw, coalesce(c.mw, 0) AS curtailed_mw, p.duration
    FROM produced p
    LEFT JOIN curtailed c ON c.period = p.period AND c.snapshot = p.snapshot AND c.carrier = p.carrier
)
SELECT gen.period, gen.snapshot, gen.carrier, 'Generated' AS share, 100 * gen.out_mw / nullif(cap.mw, 0) AS value, gen.duration
FROM gen JOIN cap ON cap.period = gen.period AND cap.carrier = gen.carrier
UNION ALL
SELECT gen.period, gen.snapshot, gen.carrier, 'Curtailed', 100 * gen.curtailed_mw / nullif(cap.mw, 0), gen.duration
FROM gen JOIN cap ON cap.period = gen.period AND cap.carrier = gen.carrier`,
    hourly: {
      tables: [HOURLY.shares, HOURLY.weather],
      labels: ["carrier", "share"],
      terms: `
SELECT carrier, share, name, factor, weight
FROM series
JOIN (VALUES ('generated_share', 'Generated', '1', '1'), ('generated_share', 'Curtailed', '0', '1'),
    ('curtailed_share', 'Curtailed', '1', '0')) q(measure, share, factor, weight) USING (measure)
WHERE carrier <> @shedding_carrier`,
    },
  }),
  builtIn({
    name: "storage_level",
    label: "Storage filling level",
    description:
      "The energy stored per carrier as a share of its energy capacity, at each snapshot.",
    unit: "%",
    valueLabel: "Filling level",
    kind: "price",
    columns: ["period", "snapshot", "carrier", "bus_carrier"],
    weighting: "duration",
    assumptions: [
      "Storage units (state_of_charge over p_nom_opt × max_hours) and stores (e over e_nom_opt) active in the period.",
      "Stored energy over energy capacity, summed over a carrier's storage at the snapshot; a longer time averages by hours.",
      "One value per carrier and bus carrier for the whole system: there is no bus column, so the bus filter does not narrow it.",
      "Stores at virtual buses count, so a gas or H2 store at EU is kept.",
      ACTIVE_RULE,
    ],
    sql: STORAGE_LEVEL,
    hourly: {
      tables: [HOURLY.storage],
      labels: ["carrier", "bus_carrier"],
      terms: "SELECT carrier, bus_carrier, name, '1' AS factor, '1' AS weight FROM series",
    },
  }),
  builtIn({
    name: "residual_load",
    label: "Residual load",
    description:
      "The load, and the load minus what the variable carriers (wind, solar and run of river by default) could have produced, per bus and snapshot.",
    unit: "GW",
    valueLabel: "Power",
    kind: "power",
    columns: ["period", "snapshot", "bus", "bus_carrier", "day", "hour", "quantity"],
    weighting: "duration",
    assumptions: [
      "`quantity` is Load, or Residual: load minus available power (p_nom_opt × p_max_pu) of the variable carriers' generators, before curtailment, so it does not depend on how the rest of the system was dispatched.",
      "A negative residual is a surplus that storage, flexible demand, exports or curtailment have to take.",
      "`day` (month-day) and `hour` give the cells of a heat map of the year.",
      ACTIVE_RULE,
      LOCATION,
    ],
    sql: `
WITH ${LOAD_AND_AVAILABLE}
SELECT period, snapshot, bus, bus_carrier,
    strftime(@timestep(b.snapshot), '%m-%d') AS day, strftime(@timestep(b.snapshot), '%H') AS hour,
    q.quantity, CASE q.quantity WHEN 'Load' THEN b.load ELSE b.load - b.available END AS value, b.duration
FROM b CROSS JOIN (VALUES ('Load'), ('Residual')) AS q(quantity)`,
    hourly: {
      tables: [HOURLY.power, HOURLY.weather],
      labels: ["bus_carrier", "quantity"],
      terms: `
SELECT bus_carrier, quantity, name, factor
FROM (${LOAD_AND_AVAILABLE_SERIES})
JOIN (VALUES ('power', 'Load', '-1'), ('available', 'Load', '0'),
    ('power', 'Residual', '-1'), ('available', 'Residual', '-1')) q(measure, quantity, factor) USING (measure)`,
    },
  }),
  builtIn({
    name: "capacity",
    label: "Installed capacity",
    description: "Optimised power capacity (p_nom_opt) of what is active in each period.",
    unit: "GW",
    valueLabel: "Capacity",
    kind: "static",
    columns: ["period", "bus", "component", "carrier"],
    weighting: null,
    assumptions: [
      ACTIVE_RULE,
      "Power capacity only: stores (energy, e_nom_opt) and lines (s_nom_opt) are left out.",
      "A link counts at its input.",
    ],
    sql: CAPACITY,
  }),
  builtIn({
    name: "energy_capacity",
    label: "Storage energy capacity",
    description: "Optimised energy capacity of stores (e_nom_opt) active in each period.",
    unit: "GWh",
    valueLabel: "Energy capacity",
    kind: "static",
    columns: ["period", "bus", "component", "carrier"],
    weighting: null,
    assumptions: [
      ACTIVE_RULE,
      "Stores only (e_nom_opt). A storage unit's energy is its power × max_hours, and is not counted here.",
    ],
    sql: `
SELECT a.period, l.bus, e.ctype AS component, e.carrier, abs(${oneportSign("e")}) * n.value / 1e3 AS value
FROM attributes.e_nom_opt n
JOIN properties.entity e ON e.entity = n.entity
JOIN (
    ${ACTIVE}
) a ON a.entity = n.entity
JOIN (
    ${LOCATIONS}
) l ON l.entity = n.entity`,
  }),
  builtIn({
    name: "curtailment",
    label: "Curtailment",
    description:
      "Available energy that was not used: optimised capacity × p_max_pu − power, × hours.",
    unit: "TWh",
    valueLabel: "Curtailment",
    kind: "energy",
    columns: TIMED,
    weighting: "duration",
    assumptions: [
      "Generators with a p_max_pu series only (wind, solar, run of river).",
      ACTIVE_RULE,
      PER_YEAR,
    ],
    sql: `
SELECT period, snapshot, bus, carrier, curtailed_mw * duration / 1e6 AS value, duration
FROM (
    ${availability()}
)`,
  }),
  builtIn({
    name: "component_costs",
    label: "Costs by component",
    description: "Annualised capital and operational expenditure per component type.",
    unit: "bn €/a",
    valueLabel: "Cost",
    kind: "static",
    columns: ["period", "bus", "component", "cost_type"],
    weighting: null,
    assumptions: [
      "Capex = capital_cost (annualised) × optimised capacity (p_nom_opt, s_nom_opt, e_nom_opt) of what is active in the period.",
      "Opex = marginal_cost × power × snapshot_weighting_objective (PyPSA's hours in the objective), for generators, stores and links (at their input), and for storage units over their discharge (p_dispatch) only.",
      SHED_COST,
      ACTIVE_RULE,
    ],
    sql: `
SELECT period, bus, component, cost_type, sum(value) / 1e9 AS value
FROM (
  ${COSTS}
)
GROUP BY ALL`,
    total: {
      table: "costs",
      sql: `
SELECT period, bus, component, quantity AS cost_type, sum(value) / 1e9 AS value
FROM costs
WHERE quantity IN ('Capex', 'Opex')
GROUP BY ALL`,
    },
  }),
  builtIn({
    name: "carrier_costs",
    label: "Costs by carrier",
    description: "Annualised capital and operational expenditure per carrier.",
    unit: "bn €/a",
    valueLabel: "Cost",
    kind: "static",
    columns: ["period", "bus", "carrier", "cost_type"],
    weighting: null,
    assumptions: [
      "Capex = capital_cost (annualised) × optimised capacity (p_nom_opt, s_nom_opt, e_nom_opt) of what is active in the period.",
      "Opex = marginal_cost × power × snapshot_weighting_objective (PyPSA's hours in the objective), for generators, stores and links (at their input), and for storage units over their discharge (p_dispatch) only.",
      SHED_COST,
      ACTIVE_RULE,
    ],
    sql: `
SELECT period, bus, carrier, cost_type, sum(value) / 1e9 AS value
FROM (
  ${COSTS}
)
GROUP BY ALL`,
    total: {
      table: "costs",
      sql: `
SELECT period, bus, carrier, quantity AS cost_type, sum(value) / 1e9 AS value
FROM costs
WHERE quantity IN ('Capex', 'Opex')
GROUP BY ALL`,
    },
  }),
  builtIn({
    name: "cost_per_mwh",
    label: "Cost per MWh of demand",
    description: "The system's annualised cost divided by the energy all loads draw, per period.",
    unit: "€/MWh",
    valueLabel: "Cost per MWh",
    kind: "price",
    columns: ["period"],
    weighting: null,
    assumptions: [
      "The whole system: costs as in carrier_costs, over the energy of all loads, across sectors.",
      SHED_COST,
      "No bus, carrier or sector column, so those filters do not narrow it.",
      ACTIVE_RULE,
    ],
    sql: `
WITH c AS (
    SELECT period, sum(value) AS cost
    FROM (
        ${COSTS}
    )
    GROUP BY period
), d AS (
    SELECT t.period, sum(-g.p * t.duration) AS mwh
    FROM (
        ${flows(["Load"])}
    ) g
    JOIN (
        ${SNAPSHOTS}
    ) t ON t.snapshot = g.snapshot
    GROUP BY t.period
)
SELECT c.period, c.cost / nullif(d.mwh, 0) AS value
FROM c JOIN d ON d.period = c.period`,
    total: {
      table: "costs",
      sql: `
SELECT period,
    sum(value) FILTER (WHERE quantity IN ('Capex', 'Opex'))
        / nullif(-sum(value) FILTER (WHERE quantity = 'Energy' AND component = 'Load'), 0) AS value
FROM costs
GROUP BY period
HAVING bool_or(quantity IN ('Capex', 'Opex')) AND bool_or(quantity = 'Energy' AND component = 'Load')`,
    },
  }),
  builtIn({
    name: "emissions",
    label: "Emissions",
    description:
      "CO2 from generators' fuel: power ÷ efficiency × the carrier's co2_emissions, × hours.",
    unit: "Mt CO2",
    valueLabel: "Emissions",
    kind: "energy",
    columns: TIMED,
    weighting: "duration",
    assumptions: [
      "Generators only, by their carrier's co2_emissions (t/MWh of fuel).",
      "Efficiency is the series at each snapshot, else the constant, else 1.",
      PER_YEAR,
    ],
    sql: EMISSIONS,
    total: {
      table: "co2",
      sql: "SELECT period, bus, carrier, value FROM co2",
    },
  }),
  builtIn({
    name: "cumulative_emissions",
    label: "Cumulative emissions",
    description:
      "CO2 emitted over all the periods: each period's emissions × the years the period stands for.",
    unit: "Mt CO2",
    valueLabel: "Cumulative emissions",
    kind: "static",
    columns: ["bus", "carrier"],
    weighting: null,
    assumptions: [
      "The same generators' CO2 as the emissions table.",
      "Years per period come from period_weighting_years, so a result without investment periods has none.",
      LOCATION,
    ],
    sql: `
SELECT e.bus, e.carrier, sum(e.value * y.value) AS value
FROM (
    ${EMISSIONS}
) e
JOIN attributes.period_weighting_years y ON CAST(y.period AS VARCHAR) = e.period
GROUP BY e.bus, e.carrier`,
    total: {
      table: "co2",
      sql: "SELECT bus, carrier, sum(value * years) AS value FROM co2 WHERE years IS NOT NULL GROUP BY ALL",
    },
  }),
  builtIn({
    name: "co2_price",
    label: "CO2 price",
    description:
      "The shadow price of the CO2 limit: what one more tonne of allowed CO2 saves, per period.",
    unit: "€/t",
    valueLabel: "CO2 price",
    kind: "price",
    columns: ["period"],
    weighting: null,
    assumptions: [
      "The global constraints of type primary_energy on co2_emissions, one row each.",
      "A limit (<=) has a negative mu and a minimum (>=) a positive one; the price is read as positive for either.",
      "A limit that does not bind has no mu and reads as 0.",
      "A limit applies to a period's total: its emissions × the years the period stands for.",
      "A constraint for the whole model, with no investment period, has the empty period.",
    ],
    sql: CO2_PRICE,
  }),
  builtIn({
    name: "land_use_limit",
    label: "Land use limit",
    description:
      "The capacity each technology may reach at a location, from its tech_capacity_expansion_limit constraint.",
    unit: "GW",
    valueLabel: "Land use limit",
    kind: "static",
    columns: ["period", "bus", "carrier"],
    weighting: null,
    assumptions: [
      "Land use is the global constraints of type tech_capacity_expansion_limit: one per technology (carrier) and location, in MW.",
      "Shown in GW, the unit of the capacity table, so the two can be compared.",
      LOCATION,
    ],
    sql: LAND_USE_LIMIT,
  }),
  builtIn({
    name: "land_use_shadow_price",
    label: "Land use shadow price",
    description:
      "What one more MW of room saves, per technology and location: not zero where the limit binds.",
    unit: "€/MW",
    valueLabel: "Land use shadow price",
    kind: "price",
    columns: ["period", "bus", "carrier"],
    weighting: null,
    assumptions: [
      "The same constraints as land_use_limit.",
      "Read as positive, like the CO2 price. A limit that does not bind has no mu and reads as 0.",
      LOCATION,
    ],
    sql: LAND_USE_SHADOW_PRICE,
  }),
  builtIn({
    name: "land_use_binding",
    label: "Land use limits reached",
    description: "1 where a technology reaches its land use limit at a location, else 0.",
    unit: "limits",
    valueLabel: "Limits reached",
    kind: "energy",
    columns: ["period", "bus", "carrier"],
    weighting: null,
    assumptions: [
      "A limit binds when the magnitude of its shadow price is over 1e-6.",
      "Sums count the limits reached: over a location for the technologies, over technologies for the locations.",
      LOCATION,
    ],
    sql: `
SELECT period, bus, carrier, CASE WHEN abs(value) > 1e-6 THEN 1 ELSE 0 END AS value
FROM (
    ${LAND_USE_SHADOW_PRICE}
)`,
  }),
  builtIn({
    name: "land_use_used",
    label: "Land use limit used",
    description:
      "Installed capacity as a share of the land use limit, per technology and location.",
    unit: "%",
    valueLabel: "Share of the limit",
    kind: "price",
    columns: ["period", "bus", "carrier"],
    weighting: null,
    assumptions: [
      "Installed capacity is the capacity table's, summed over components.",
      "A technology with no capacity at a location counts as 0%.",
      LOCATION,
    ],
    sql: `
WITH c AS (
    SELECT period, bus, carrier, sum(value) AS value
    FROM (
        ${CAPACITY}
    )
    GROUP BY period, bus, carrier
)
SELECT l.period, l.bus, l.carrier, 100 * coalesce(c.value, 0) / l.value AS value
FROM (
    ${LAND_USE_LIMIT}
) l
LEFT JOIN c ON c.period = l.period AND c.bus = l.bus AND c.carrier = l.carrier
WHERE l.value > 0`,
  }),
  builtIn({
    name: "shedding_balance",
    label: "Load shedding against firm capacity",
    description:
      "The residual load, the firm capacity that could meet it and the load that was shed, per bus and snapshot.",
    unit: "GW",
    valueLabel: "Power",
    kind: "power",
    columns: ["period", "snapshot", "bus", "bus_carrier", "quantity"],
    weighting: "duration",
    assumptions: [
      `\`quantity\` is ${SHEDDING_QUANTITIES.residual} (load minus what the variable carriers could have produced, as in residual_load), ${SHEDDING_QUANTITIES.firm} or ${SHEDDING_QUANTITIES.shed}.`,
      "Firm capacity is the optimised capacity (p_nom_opt) of generators and storage units that are neither variable nor shedding generators, at the same bus carrier, so it is the same at every snapshot.",
      SHED_RULE,
      "Both carrier sets are project settings: the variable carriers and the shedding carrier.",
      ACTIVE_RULE,
      LOCATION,
    ],
    sql: `
WITH ${LOAD_AND_AVAILABLE}, a AS (
    ${ACTIVE}
), f AS (
    ${FIRM_CAPACITY}
), s AS (
    SELECT t.period, g.snapshot, g.bus, g.bus_carrier, sum(g.p) / 1e3 AS gw
    FROM (
        ${SHED}
    ) g
    JOIN t ON t.snapshot = g.snapshot
    GROUP BY ALL
)
SELECT b.period, b.snapshot, b.bus, b.bus_carrier, q.quantity,
    CASE q.quantity
        WHEN '${SHEDDING_QUANTITIES.residual}' THEN b.load - b.available
        WHEN '${SHEDDING_QUANTITIES.firm}' THEN coalesce(f.gw, 0)
        ELSE coalesce(s.gw, 0)
    END AS value, b.duration
FROM b
CROSS JOIN (VALUES ('${SHEDDING_QUANTITIES.residual}'), ('${SHEDDING_QUANTITIES.firm}'), ('${SHEDDING_QUANTITIES.shed}')) AS q(quantity)
LEFT JOIN f ON f.period = b.period AND f.bus = b.bus AND f.bus_carrier = b.bus_carrier
LEFT JOIN s ON s.period = b.period AND s.snapshot = b.snapshot AND s.bus = b.bus AND s.bus_carrier = b.bus_carrier`,
    hourly: {
      tables: [HOURLY.power, HOURLY.weather, HOURLY.shedding],
      labels: ["bus_carrier", "quantity"],
      terms: `
SELECT bus_carrier, quantity, name, factor
FROM (${LOAD_AND_AVAILABLE_SERIES} OR measure IN ('firm', 'shed'))
JOIN (VALUES ('power', '${SHEDDING_QUANTITIES.residual}', '-1'), ('available', '${SHEDDING_QUANTITIES.residual}', '-1'),
    ('firm', '${SHEDDING_QUANTITIES.firm}', '1'), ('shed', '${SHEDDING_QUANTITIES.shed}', '1')) q(measure, quantity, factor) USING (measure)`,
    },
  }),
  builtIn({
    name: "unserved_share",
    label: "Unserved share of demand",
    description: "The share of each load bus's demand that was shed, at each snapshot.",
    unit: "%",
    valueLabel: "Share of demand",
    kind: "static",
    columns: ["period", "snapshot", "bus"],
    weighting: "weight",
    assumptions: [
      "Unserved energy as in unserved_energy, over the energy the loads draw.",
      "`weight` is the energy demanded (MWh) and an average weights by it, so an average over buses and snapshots is total unserved energy over total demand.",
      PER_YEAR,
      LOCATION,
    ],
    sql: `
WITH t AS (
    ${SNAPSHOTS}
), l AS (
    SELECT snapshot, bus, sum(-p) AS mw FROM (
        ${flows(["Load"])}
    ) GROUP BY ALL
), s AS (
    SELECT snapshot, bus, sum(p) AS mw FROM (
        ${SHED}
    ) GROUP BY ALL
)
SELECT t.period, t.snapshot, l.bus, 100 * coalesce(s.mw, 0) / nullif(l.mw, 0) AS value, l.mw * t.duration AS weight
FROM l
JOIN t ON t.snapshot = l.snapshot
LEFT JOIN s ON s.snapshot = l.snapshot AND s.bus = l.bus`,
    hourly: {
      tables: [HOURLY.shedding],
      labels: [],
      terms: `
SELECT s.name, '100' AS factor, d.name AS weight
FROM series s JOIN series d ON d.measure = 'demand'
WHERE s.measure = 'unserved_of_demand'`,
    },
  }),
  builtIn({
    name: "variable_curtailment",
    label: "Curtailment of variable carriers",
    description:
      "What the variable carriers could have produced and did not: the energy, and its share of what was available.",
    unit: "TWh",
    valueLabel: "Curtailment",
    kind: "energy",
    columns: ["period", "snapshot", "bus", "carrier"],
    weighting: "duration",
    assumptions: [
      "Curtailment as in curtailment, for the variable carriers only: a project setting, wind, solar and run of river by default.",
      ACTIVE_RULE,
      PER_YEAR,
    ],
    sql: `
SELECT period, snapshot, bus, carrier, curtailed_mw * duration / 1e6 AS value, duration
FROM (
    ${VARIABLE_AVAILABILITY}
)`,
    hourly: {
      tables: [HOURLY.weather],
      labels: ["carrier"],
      terms:
        "SELECT carrier, name, 'duration / 1e3' AS factor FROM series WHERE measure = 'curtailed' AND carrier IN @variable_carriers",
    },
  }),
  builtIn({
    name: "variable_curtailment_share",
    label: "Curtailed share of available energy",
    description:
      "The share of what the variable carriers could have produced that was curtailed, per bus, carrier and snapshot.",
    unit: "%",
    valueLabel: "Share of available energy",
    kind: "static",
    columns: ["period", "snapshot", "bus", "carrier"],
    weighting: "weight",
    assumptions: [
      "Curtailment over available energy (optimised capacity × p_max_pu × hours), for the variable carriers: a project setting, wind, solar and run of river by default.",
      "`weight` is the available energy (MWh) and an average weights by it, so an average is total curtailed energy over total available energy.",
      ACTIVE_RULE,
      PER_YEAR,
    ],
    sql: `
SELECT period, snapshot, bus, carrier, 100 * sum(curtailed_mw) / nullif(sum(avail_mw), 0) AS value,
    sum(avail_mw) * any_value(duration) AS weight
FROM (
    ${VARIABLE_AVAILABILITY}
)
GROUP BY ALL`,
    hourly: {
      tables: [HOURLY.weather],
      labels: ["carrier"],
      terms: `
SELECT c.carrier, c.name, '100' AS factor, a.name AS weight
FROM series c JOIN series a ON a.carrier = c.carrier AND a.bus_carrier IS NOT DISTINCT FROM c.bus_carrier
WHERE c.measure = 'curtailed' AND a.measure = 'available' AND c.carrier IN @variable_carriers`,
    },
  }),
  builtIn({
    name: "energy_flow",
    label: "Energy flows",
    description:
      "Where energy comes from and goes, as edges between carriers and technologies: one row per source and target, for a year.",
    unit: "TWh",
    valueLabel: "Energy",
    kind: "energy",
    columns: ["period", "bus", "carrier", "source", "target"],
    weighting: null,
    assumptions: [
      "A technology's flows at a bus add up over the year, so storage charging and discharging net out to one edge. Supply runs technology → bus carrier, consumption bus carrier → technology.",
      "Lines, transformers and every link between locations are left out: they move energy between places, not between carriers.",
      "A bus carrier with only stores attached (a storage bus, such as a battery) is left out with every technology that has a port on it.",
      "A technology named like its bus carrier becomes `<carrier> supply` or `<carrier> demand`, so it does not point at itself.",
      SHED_AS_SUPPLY,
      "One-ports (generators, storage units, stores, loads) count at sign × p, every port of other components at −p, as in PyPSA's energy balance.",
      PER_YEAR,
      LOCATION,
    ],
    sql: `
WITH t AS (
    ${SNAPSHOTS}
), ports AS (
    SELECT pc.connection, pc.connection.entity AS entity, e.ctype, ${shownCarrier("e")} AS carrier,
        e.sign, bl.location, bl.carrier AS bus_carrier
    FROM properties.connection pc
    JOIN properties.entity e ON e.entity = pc.connection.entity
    JOIN manta.bus_location bl ON bl.bus = pc.bus
), storage_bus AS (
    SELECT bus_carrier FROM ports
    WHERE ctype <> 'Link'
    GROUP BY bus_carrier
    HAVING bool_and(ctype = 'Store')
), left_out AS (
    SELECT entity FROM ports
    WHERE bus_carrier IN (SELECT bus_carrier FROM storage_bus)
       OR ctype IN ('Line', 'Transformer')
    GROUP BY entity
    UNION
    SELECT entity FROM manta.branches WHERE scope = 'between'
), net AS (
    SELECT t.period, x.location AS bus, x.bus_carrier, x.ctype,
        coalesce(x.carrier, CASE x.ctype WHEN 'Load' THEN 'demand' ELSE lower(x.ctype) END) AS carrier,
        sum(${injection("x", "p.value")} * t.duration) / 1e6 AS value
    FROM attributes.p p
    JOIN ports x ON x.connection = p.connection
    JOIN t ON t.snapshot = p.snapshot
    WHERE x.entity NOT IN (SELECT entity FROM left_out)
    GROUP BY ALL
    UNION ALL
    SELECT t.period, bl.location, bl.carrier, 'Bus', '${LOAD_SHEDDING}', sum(s.value * t.duration) / 1e6
    FROM @p_shed s
    JOIN manta.bus_location bl ON bl.bus = s.bus
    JOIN t ON t.snapshot = s.snapshot
    GROUP BY ALL
)
SELECT period, bus, carrier,
    CASE WHEN value > 0 THEN CASE WHEN carrier = bus_carrier THEN carrier || ' supply' ELSE carrier END ELSE bus_carrier END AS source,
    CASE WHEN value > 0 THEN bus_carrier ELSE CASE WHEN carrier = bus_carrier THEN carrier || ' demand' ELSE carrier END END AS target,
    abs(value) AS value
FROM net
WHERE abs(value) > 1e-9`,
  }),
];

const PLACE_FILTER = "@place_filter";

/** Whether the bus and country filters narrow the rows that `query` adds up, rather than its own. */
export const followsPlacesInside = (query: ResultQuery): boolean =>
  query.sql.includes(PLACE_FILTER);

/** `sql` with the rows it adds up narrowed by `conditions` on their `bus`, or all of them kept. */
export const withPlaceFilter = (sql: string, conditions: string[]): string =>
  sql.replaceAll(PLACE_FILTER, () => (conditions.length > 0 ? conditions.join(" AND ") : "true"));

export function builtInQuery(name: string): BuiltInQuery | undefined {
  return BUILT_IN_QUERIES.find((query) => query.name === name);
}

// ------------------------------------------------------------ Running a query's SQL

/** The record's schemas a query reads; each name is qualified with the result's prefix. */
const SCHEMAS = ["attributes", "dimensions", "properties", "manta"];
const SCHEMA_REFERENCE = new RegExp(`(?<![\\w."'])(${SCHEMAS.join("|")})\\.(\\w*)`, "g");

/** The SQL with every record view in `prefix`, a registration's: `attributes.p` → `<prefix>.attributes.p`, `manta.locations` → `<prefix>."pypsa-eur".locations`. Strings and comments are left alone. */
export function qualify(sql: string, prefix: string): string {
  return splitCode(sql)
    .map((part) =>
      part.code
        ? part.text.replace(SCHEMA_REFERENCE, (_, schema: string, view: string) =>
            schema === "manta" ? viewName(`manta.${view}`, prefix) : `${prefix}.${schema}.${view}`,
          )
        : part.text,
    )
    .join("");
}

/** The SQL in code and non-code (string literals, comments) parts. */
function splitCode(sql: string): { text: string; code: boolean }[] {
  const parts: { text: string; code: boolean }[] = [];
  let index = 0;
  let start = 0;
  const push = (end: number, code: boolean) =>
    end > start && parts.push({ text: sql.slice(start, end), code });
  while (index < sql.length) {
    const rest = sql.slice(index);
    const quote = rest[0] === "'" || rest[0] === '"';
    const dollar = rest.startsWith("$$");
    const lineComment = rest.startsWith("--");
    const blockComment = rest.startsWith("/*");
    if (!quote && !dollar && !lineComment && !blockComment) {
      index++;
      continue;
    }
    push(index, true);
    start = index;
    if (dollar)
      index = sql.indexOf("$$", index + 2) === -1 ? sql.length : sql.indexOf("$$", index + 2) + 2;
    else if (quote) {
      const mark = rest[0];
      let end = index + 1;
      while (end < sql.length && !(sql[end] === mark && sql[end + 1] !== mark))
        end += sql[end] === mark ? 2 : 1;
      index = end + 1;
    } else if (lineComment)
      index = sql.indexOf("\n", index) === -1 ? sql.length : sql.indexOf("\n", index);
    else index = sql.indexOf("*/", index) === -1 ? sql.length : sql.indexOf("*/", index) + 2;
    push(index, false);
    start = index;
  }
  push(sql.length, true);
  return parts;
}

/** The computed tables `sql` reads by name (FROM supply, JOIN prices). */
function referencedQueries(sql: string, queries: ResultQuery[]): ResultQuery[] {
  const code = splitCode(sql)
    .filter((part) => part.code)
    .map((part) => part.text)
    .join(" ");
  // Names the SQL defines itself (WITH g AS (…)) are its own CTEs, not tables.
  const local = new Set(
    [
      ...code.matchAll(
        /\b([a-z_][a-z0-9_]*)\s+as\s*(?:not\s+materialized\s*|materialized\s*)?\(/gi,
      ),
    ].map((match) => match[1].toLowerCase()),
  );
  return queries.filter(
    (query) =>
      !local.has(query.name) && new RegExp(`\\b(from|join)\\s+${query.name}\\b`, "i").test(code),
  );
}

/**
 * The SQL ready to run for one result: computed tables it reads by name
 * become CTEs before it, and every record view is qualified with the
 * result's prefix. `declared` names the attributes the result has; an optional
 * one it lacks reads no rows. (Computed tables read only the record, never each other.)
 */
export function compileQuerySql(
  sql: string,
  prefix: string,
  declared: ReadonlySet<string>,
  hasPeriods = true,
  roles: CarrierRoles = DEFAULT_CARRIER_ROLES,
): string {
  const resolve = (text: string) => {
    const record = resolveOptionalAttributes(withPlaceFilter(text, []), declared);
    return resolveCarrierRoles(resolveSnapshotParts(qualify(record, prefix), hasPeriods), roles);
  };
  const body = sql.trim().replace(/;\s*$/, "");
  const used = referencedQueries(body, BUILT_IN_QUERIES);
  if (used.length === 0) return resolve(body);
  // Inlined, not materialised, so an element's filters reach into each table.
  const ctes = used.map(
    (query) => `${query.name} AS NOT MATERIALIZED (\n${query.sql.trim().replace(/;\s*$/, "")}\n)`,
  );
  return resolve(`WITH ${ctes.join(",\n")}\n${body}`);
}

// ------------------------------------------------------------ The output contract

export interface OutputColumn {
  name: string;
  type: string;
}

export interface OutputCheck {
  /** Dimension columns (not value or the weighting), in order. */
  columns: string[];
  weighting: Weighting | null;
  problems: string[];
  /** What the special columns switch on. */
  notes: string[];
}

/** Whether a query's output fits the contract, and what it enables. */
export function checkOutput(output: OutputColumn[], kind: ValueKind): OutputCheck {
  const problems: string[] = [];
  const notes: string[] = [];
  const byName = new Map(output.map((column) => [column.name, column.type.toUpperCase()]));
  const numeric = (type: string | undefined) =>
    !!type &&
    /^(DOUBLE|FLOAT|REAL|DECIMAL|HUGEINT|BIGINT|INTEGER|SMALLINT|TINYINT|UBIGINT|UINTEGER|USMALLINT|UTINYINT)/.test(
      type,
    );
  if (!byName.has("value"))
    problems.push("No `value` column: select the number to chart AS value.");
  else if (!numeric(byName.get("value")))
    problems.push(`\`value\` is ${byName.get("value")}; it must be a number.`);
  const weightings = (["duration", "weight"] as const).filter((name) => byName.has(name));
  for (const name of weightings)
    if (!numeric(byName.get(name)))
      problems.push(`\`${name}\` is ${byName.get(name)}; it must be a number.`);
  if (weightings.length > 1)
    problems.push("Select `duration` or `weight`, not both: averages weight by one column.");
  const weighting = weightings[0] ?? null;
  const snapshot = byName.get("snapshot");
  if (snapshot && !/^STRUCT\((PERIOD [^,]+, )?TIMESTEP [^,]+\)$/.test(snapshot.replaceAll('"', "")))
    problems.push(
      "`snapshot` must be the record's snapshot (dimensions.snapshot), a STRUCT(period, timestep) or a STRUCT(timestep).",
    );
  if (kind === "static" && snapshot)
    problems.push(
      "A per-period query has no `snapshot`: aggregate over the snapshots first, or pick another value kind.",
    );
  if (kind !== "static" && !snapshot)
    notes.push("No `snapshot`: the values are treated as one per row, with no time axis.");
  const duplicates = output
    .map((column) => column.name)
    .filter((name, index, names) => names.indexOf(name) !== index);
  if (duplicates.length > 0)
    problems.push(`Column names must be unique: ${[...new Set(duplicates)].join(", ")}.`);
  if (byName.has("period"))
    notes.push('`period`: follows the period filter, and "All periods" shows an average year.');
  if (byName.has("bus")) notes.push("`bus`: follows the bus filter, and can be drawn on the map.");
  if (byName.has("carrier")) notes.push("`carrier`: follows the carrier filter.");
  if (snapshot)
    notes.push(
      weighting
        ? `\`snapshot\` and \`${weighting}\`: a time axis, with averages weighted by \`${weighting}\`.`
        : "`snapshot` without `duration` or `weight`: averages over time count every snapshot the same.",
    );
  const columns = output
    .map((column) => column.name)
    .filter((name) => name !== "value" && name !== "duration" && name !== "weight");
  return { columns, weighting, problems, notes };
}
