// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { sqlName } from "../../project/lib/record-server/client";
import { viewName } from "../../project/lib/record-server/view-names";

// The Analyse page's computed tables: our SQL that prepares a solved
// result's raw tables (attributes.p, marginal_price, p_nom_opt, …) into tables
// elements can chart. Each is plain SQL over the record's views, written
// without a prefix (`attributes.p`, `dimensions.snapshot`); it runs against
// whichever result the page shows. They're listed, with their SQL and
// assumptions, under Computed in the table registry.
//
// Every table has a numeric `value`, plus dimension columns. Some names mean
// more:
// - the snapshot fields (`period`, `planning_horizon`, `weather_year`, …:
//   the snapshot struct's fields but timestep), one text column each, in
//   struct order; each has its own filter. A record whose snapshot is a plain
//   timestamp has none.
// - `bus`: a location (site), as the map and the bus filter name them.
// - `carrier`: the carrier filter follows it.
// - `snapshot`: the record's snapshot (a STRUCT of the fields and timestep,
//   or a plain timestamp); a time axis.
// - `w`: the hours a snapshot stands for, to weight averages over time.
//
// An element shows one value of each snapshot field (by default the first), or
// the sum or average over all of them that its filter picks. Over `period`,
// that sum and average weight each period by its years
// (attributes.period_weighting_years), or for costs, by its discounted years
// (attributes.period_weighting_objective), and not at all for capacities;
// other fields weigh each value the same.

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

/** Which period weightings a query's values add up over periods by: years, for costs discounted years (the objective's), for capacities none. */
export type PeriodWeighting = "years" | "objective" | "none";

/** The table of each period's weight, per weighting that has one. */
export const PERIOD_WEIGHTS: Record<Exclude<PeriodWeighting, "none">, string> = {
  years: "attributes.period_weighting_years",
  objective: "attributes.period_weighting_objective",
};

/** How a sum or average over periods weights them, in words. */
export const PERIOD_WEIGHTING_LABELS: Record<PeriodWeighting, string> = {
  years: "weighted by years",
  objective: "discounted",
  none: "unweighted",
};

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
  /** Output columns besides `value` and `w`, in order; SNAPSHOT_FIELDS stands for the record's snapshot fields (see queryColumns). */
  columns: string[];
  /** Whether the output has `w` (hours per snapshot). */
  weighted: boolean;
  periodWeighting: PeriodWeighting;
}

export interface BuiltInQuery extends ResultQuery {
  builtIn: true;
  /** Choices baked into the definition that change its numbers. */
  assumptions: string[];
}

// ------------------------------------------------------------ Shared SQL

// A record's snapshot is a STRUCT of its fields (period, weather_year, …) and
// timestep, or a plain timestamp without fields. SQL reads its parts through
// these markers, which compileQuerySql expands for the record's fields (a
// record without fields has one empty combination, and every active entity is
// in it):
//   @field_selects(x)    each field of snapshot x as a text column named after
//                        it, each followed by a comma: `CAST(x."f" AS VARCHAR) AS "f",`
//   @field_columns(t)    each field column of t, each followed by a comma: `t."f",`
//   @fields_equal(a, b)  whether a and b have the same field values (true without fields)
//   @fields_label(x)     snapshot x's field values and a separator, to put before a time label
//   @period_num(x)       the investment period as a number: NULL without a `period` field
//   @timestep(x)         the timestep
const SNAPSHOT_MARKER =
  /@(field_selects|field_columns|fields_equal|fields_label|period_num|timestep)\(([^()]+)\)/g;

/** Where a query's columns hold the record's snapshot fields. */
export const SNAPSHOT_FIELDS = "@fields";

/** A query's columns for a record with these snapshot fields. */
export function queryColumns(query: Pick<ResultQuery, "columns">, fields: string[]): string[] {
  return query.columns.flatMap((column) => (column === SNAPSHOT_FIELDS ? fields : [column]));
}

/** `sql` with its snapshot markers written out for a snapshot with these fields (none: a plain timestamp). */
export function resolveSnapshotParts(sql: string, fields: string[]): string {
  const names = fields.map(sqlName);
  return sql.replace(SNAPSHOT_MARKER, (_match, part: string, argument: string) => {
    switch (part) {
      case "field_selects":
        return names.map((name) => `CAST(${argument}.${name} AS VARCHAR) AS ${name},`).join(" ");
      case "field_columns":
        return names.map((name) => `${argument}.${name},`).join(" ");
      case "fields_equal": {
        const [a, b] = argument.split(",").map((alias) => alias.trim());
        return names.length === 0
          ? "true"
          : names.map((name) => `${a}.${name} = ${b}.${name}`).join(" AND ");
      }
      case "fields_label":
        return names.length === 0
          ? "''"
          : `${names.map((name) => `CAST(${argument}.${name} AS VARCHAR)`).join(" || ' · ' || ")} || ' · '`;
      case "period_num":
        return fields.includes("period") ? `${argument}.period` : "NULL::DOUBLE";
      default:
        return fields.length > 0 ? `${argument}.timestep` : argument;
    }
  });
}

/** Each snapshot, its fields (as text) and the hours it stands for. */
const SNAPSHOTS = `SELECT s.snapshot, @field_selects(s.snapshot) coalesce(w.value, 1) AS w
    FROM dimensions.snapshot s
    LEFT JOIN attributes.snapshot_weighting_generators w ON w.snapshot = s.snapshot`;

/** Power (MW) at an entity's own bus, or at a link's (or line's) input, with its type, carrier and location. */
const flows = (
  ctypes: string[],
) => `SELECT p.connection, p.connection.entity AS entity, e.ctype, e.carrier, bl.location AS bus, p.snapshot, p.value AS p
    FROM attributes.p p
    JOIN properties.connection pc ON pc.connection = p.connection
    JOIN properties.entity e ON e.entity = p.connection.entity
    JOIN manta.bus_location bl ON bl.bus = pc.bus
    WHERE e.ctype IN (${ctypes.map((ctype) => `'${ctype}'`).join(", ")})
      AND p.connection.port = 0
      AND NOT bl.virtual`;

/** An entity's location: where it's attached, or a link's input. */
const LOCATIONS = `SELECT pc.connection.entity AS entity, any_value(bl.location) AS bus
    FROM properties.connection pc
    JOIN manta.bus_location bl ON bl.bus = pc.bus
    WHERE pc.connection.port = 0 AND NOT bl.virtual
    GROUP BY 1`;

/**
 * The field combinations each entity is active in: those of its investment
 * period (build_year ≤ period < build_year + lifetime) when there is a
 * `period` field, else all of them; and only while `active`.
 */
const ACTIVE = `SELECT @field_columns(y) e.entity
    FROM properties.entity e
    CROSS JOIN (SELECT DISTINCT @field_selects(snapshot) @period_num(snapshot) AS period_num FROM dimensions.snapshot) y
    LEFT JOIN attributes.build_year b ON b.entity = e.entity
    LEFT JOIN attributes.lifetime l ON l.entity = e.entity
    LEFT JOIN attributes.active a ON a.entity = e.entity
    WHERE (y.period_num IS NULL
        OR (coalesce(b.value, 0) <= y.period_num
            AND y.period_num < coalesce(b.value, 0) + coalesce(l.value, 'inf'::DOUBLE)))
      AND coalesce(a.value, true)`;

/** Optimised capacity: p_nom_opt, s_nom_opt for lines, e_nom_opt for stores. */
const NOMINAL = `SELECT entity, value FROM attributes.p_nom_opt
    UNION ALL SELECT entity, value FROM attributes.s_nom_opt
    UNION ALL SELECT entity, value FROM attributes.e_nom_opt`;

/** Annualised costs (€/a) per field combination, entity type, carrier and location. */
const COSTS = `WITH t AS (
    ${SNAPSHOTS}
  ), x AS (
    ${flows(["Generator", "StorageUnit", "Store", "Link"])}
  )
  -- Capex: capital_cost × optimised capacity, for what's active in the period.
  SELECT @field_columns(a) l.bus, e.ctype AS component, e.carrier, 'Capex' AS cost_type, cc.value * n.value AS value
  FROM attributes.capital_cost cc
  JOIN (${NOMINAL}) n ON n.entity = cc.entity
  JOIN properties.entity e ON e.entity = cc.entity
  JOIN (${ACTIVE}) a ON a.entity = cc.entity
  JOIN (${LOCATIONS}) l ON l.entity = cc.entity
  UNION ALL
  -- Opex: marginal_cost × power × hours (a series, or a constant for every snapshot).
  SELECT @field_columns(t) x.bus, x.ctype, x.carrier, 'Opex', sum(coalesce(ms.value, mk.value, 0) * x.p * t.w)
  FROM x
  JOIN t ON t.snapshot = x.snapshot
  LEFT JOIN attributes.marginal_cost ms ON ms.entity = x.entity AND ms.snapshot = x.snapshot
  LEFT JOIN attributes.marginal_cost mk ON mk.entity = x.entity AND mk.snapshot IS NULL
  GROUP BY ALL`;

// ------------------------------------------------------------ Built-in queries

const TIMED = [SNAPSHOT_FIELDS, "snapshot", "bus", "carrier"];
const ACTIVE_RULE =
  "An asset counts in an investment period when build_year ≤ period < build_year + lifetime (and `active`); without a `period` field, in every snapshot field combination while `active`.";
const PER_YEAR =
  "The snapshot weights of each snapshot field combination add up to a year, so energies are a year's.";
const LOCATION = "`bus` is the location (site) of the bus, as the map and the bus filter name it.";

const builtIn = (
  query: Omit<BuiltInQuery, "builtIn" | "sql" | "periodWeighting"> &
    Partial<Pick<BuiltInQuery, "periodWeighting">> & { sql: string },
): BuiltInQuery => ({
  builtIn: true,
  periodWeighting: "years",
  ...query,
  sql: query.sql.trim(),
});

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
    weighted: true,
    assumptions: [
      "Generators only; storage discharge and link output are not supply here.",
      PER_YEAR,
      LOCATION,
    ],
    sql: `
WITH g AS (
    ${flows(["Generator"])}
), t AS (
    ${SNAPSHOTS}
)
SELECT @field_columns(t) t.snapshot, g.bus, g.carrier, g.p * t.w / 1e6 AS value, t.w
FROM g JOIN t ON t.snapshot = g.snapshot`,
  }),
  builtIn({
    name: "withdrawal",
    label: "Withdrawal",
    description: "Energy loads draw, per carrier: power × the hours each snapshot stands for.",
    unit: "TWh",
    valueLabel: "Withdrawal",
    kind: "energy",
    columns: TIMED,
    weighted: true,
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
SELECT @field_columns(t) t.snapshot, g.bus, g.carrier, g.p * t.w / 1e6 AS value, t.w
FROM g JOIN t ON t.snapshot = g.snapshot`,
  }),
  builtIn({
    name: "dispatch",
    label: "Dispatch",
    description: "Power output of generators and storage units per carrier, at each snapshot.",
    unit: "GW",
    valueLabel: "Power",
    kind: "power",
    columns: TIMED,
    weighted: true,
    assumptions: [
      "Generators and storage units; storage charging is negative. Links and stores are left out.",
      LOCATION,
    ],
    sql: `
WITH g AS (
    ${flows(["Generator", "StorageUnit"])}
), t AS (
    ${SNAPSHOTS}
)
SELECT @field_columns(t) t.snapshot, g.bus, g.carrier, g.p / 1e3 AS value, t.w
FROM g JOIN t ON t.snapshot = g.snapshot`,
  }),
  builtIn({
    name: "load",
    label: "Load",
    description: "Power loads draw at each snapshot, per carrier: the demand dispatch has to meet.",
    unit: "GW",
    valueLabel: "Load",
    kind: "power",
    columns: TIMED,
    weighted: true,
    assumptions: ["Loads only: storage charging and electrolysis are not load here.", LOCATION],
    sql: `
WITH g AS (
    ${flows(["Load"])}
), t AS (
    ${SNAPSHOTS}
)
SELECT @field_columns(t) t.snapshot, g.bus, g.carrier, g.p / 1e3 AS value, t.w
FROM g JOIN t ON t.snapshot = g.snapshot`,
  }),
  builtIn({
    name: "prices",
    label: "Bus prices",
    description: "Marginal price at each bus, per bus carrier (AC, H2, …).",
    unit: "€/MWh",
    valueLabel: "Price",
    kind: "price",
    columns: TIMED,
    weighted: true,
    assumptions: [
      "Averages over buses are plain; over time they weight each snapshot by its hours.",
      LOCATION,
    ],
    sql: `
WITH t AS (
    ${SNAPSHOTS}
)
SELECT @field_columns(t) t.snapshot, bl.location AS bus, bl.carrier, m.value, t.w
FROM attributes.marginal_price m
JOIN manta.bus_location bl ON bl.bus = m.bus
JOIN t ON t.snapshot = m.snapshot
WHERE NOT bl.virtual`,
  }),
  builtIn({
    name: "capacity",
    periodWeighting: "none",
    label: "Installed capacity",
    description: "Optimised power capacity (p_nom_opt) of what is active in each period.",
    unit: "GW",
    valueLabel: "Capacity",
    kind: "static",
    columns: [SNAPSHOT_FIELDS, "bus", "component", "carrier"],
    weighted: false,
    assumptions: [
      ACTIVE_RULE,
      "Power capacity only: stores (energy, e_nom_opt) and lines (s_nom_opt) are left out.",
      "A link counts at its input.",
    ],
    sql: `
SELECT @field_columns(a) l.bus, e.ctype AS component, e.carrier, n.value / 1e3 AS value
FROM attributes.p_nom_opt n
JOIN properties.entity e ON e.entity = n.entity
JOIN (
    ${ACTIVE}
) a ON a.entity = n.entity
JOIN (
    ${LOCATIONS}
) l ON l.entity = n.entity`,
  }),
  builtIn({
    name: "energy_capacity",
    periodWeighting: "none",
    label: "Storage energy capacity",
    description: "Optimised energy capacity of stores (e_nom_opt) active in each period.",
    unit: "GWh",
    valueLabel: "Energy capacity",
    kind: "static",
    columns: [SNAPSHOT_FIELDS, "bus", "component", "carrier"],
    weighted: false,
    assumptions: [
      ACTIVE_RULE,
      "Stores only (e_nom_opt). A storage unit's energy is its power × max_hours, and is not counted here.",
    ],
    sql: `
SELECT @field_columns(a) l.bus, e.ctype AS component, e.carrier, n.value / 1e3 AS value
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
    weighted: true,
    assumptions: [
      "Generators with a p_max_pu series only (wind, solar, run of river).",
      ACTIVE_RULE,
      PER_YEAR,
    ],
    sql: `
WITH g AS (
    ${flows(["Generator"])}
), t AS (
    ${SNAPSHOTS}
)
SELECT @field_columns(t) t.snapshot, g.bus, g.carrier, greatest(n.value * pu.value - g.p, 0) * t.w / 1e6 AS value, t.w
FROM g
JOIN attributes.p_max_pu pu ON pu.entity = g.entity AND pu.snapshot = g.snapshot
JOIN attributes.p_nom_opt n ON n.entity = g.entity
JOIN t ON t.snapshot = g.snapshot
JOIN (
    ${ACTIVE}
) a ON a.entity = g.entity AND @fields_equal(a, t)`,
  }),
  builtIn({
    name: "component_costs",
    periodWeighting: "objective",
    label: "Costs by component",
    description: "Annualised capital and operational expenditure per component type.",
    unit: "bn €/a",
    valueLabel: "Cost",
    kind: "static",
    columns: [SNAPSHOT_FIELDS, "bus", "component", "cost_type"],
    weighted: false,
    assumptions: [
      "Capex = capital_cost (annualised) × optimised capacity (p_nom_opt, s_nom_opt, e_nom_opt) of what is active in the period.",
      "Opex = marginal_cost × power × hours, for generators, storage units, stores and links (at their input).",
      ACTIVE_RULE,
    ],
    sql: `
SELECT @field_columns(c) bus, component, cost_type, sum(value) / 1e9 AS value
FROM (
  ${COSTS}
) c
GROUP BY ALL`,
  }),
  builtIn({
    name: "carrier_costs",
    periodWeighting: "objective",
    label: "Costs by carrier",
    description: "Annualised capital and operational expenditure per carrier.",
    unit: "bn €/a",
    valueLabel: "Cost",
    kind: "static",
    columns: [SNAPSHOT_FIELDS, "bus", "carrier", "cost_type"],
    weighted: false,
    assumptions: [
      "Capex = capital_cost (annualised) × optimised capacity (p_nom_opt, s_nom_opt, e_nom_opt) of what is active in the period.",
      "Opex = marginal_cost × power × hours, for generators, storage units, stores and links (at their input).",
      ACTIVE_RULE,
    ],
    sql: `
SELECT @field_columns(c) bus, carrier, cost_type, sum(value) / 1e9 AS value
FROM (
  ${COSTS}
) c
GROUP BY ALL`,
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
    weighted: true,
    assumptions: [
      "Generators only, by their carrier's co2_emissions (t/MWh of fuel).",
      "Efficiency is the series at each snapshot, else the constant, else 1.",
      PER_YEAR,
    ],
    sql: `
WITH g AS (
    ${flows(["Generator"])}
), t AS (
    ${SNAPSHOTS}
)
SELECT @field_columns(t) t.snapshot, g.bus, g.carrier, g.p / coalesce(es.value, ek.value, 1) * co.value * t.w / 1e6 AS value, t.w
FROM g
JOIN attributes.co2_emissions co ON co.carrier = g.carrier AND co.value <> 0
JOIN t ON t.snapshot = g.snapshot
LEFT JOIN attributes.efficiency es ON es.connection = g.connection AND es.snapshot = g.snapshot
LEFT JOIN attributes.efficiency ek ON ek.connection = g.connection AND ek.snapshot IS NULL`,
  }),
];

export function builtInQuery(name: string): BuiltInQuery | undefined {
  return BUILT_IN_QUERIES.find((query) => query.name === name);
}

/**
 * Whether a unit is one per something other than a year (€/MWh, t/MWh): its
 * values don't add up over a snapshot field's values, only average. One per
 * year (bn €/a) adds up over periods as an energy does.
 */
export const normalisedUnit = (unit: string): boolean => unit.includes("/") && !unit.endsWith("/a");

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
 * result's prefix. (Computed tables read only the record, never each other.)
 */
export function compileQuerySql(
  sql: string,
  prefix: string,
  fields: string[],
  queries: ResultQuery[] = BUILT_IN_QUERIES,
): string {
  const body = sql.trim().replace(/;\s*$/, "");
  const used = referencedQueries(body, queries);
  if (used.length === 0) return resolveSnapshotParts(qualify(body, prefix), fields);
  // Inlined, not materialised, so an element's filters reach into each table.
  const ctes = used.map(
    (query) => `${query.name} AS NOT MATERIALIZED (\n${query.sql.trim().replace(/;\s*$/, "")}\n)`,
  );
  return resolveSnapshotParts(qualify(`WITH ${ctes.join(",\n")}\n${body}`, prefix), fields);
}

// ------------------------------------------------------------ The output contract

export interface OutputColumn {
  name: string;
  type: string;
}

export interface OutputCheck {
  /** Dimension columns (not value or w), in order. */
  columns: string[];
  weighted: boolean;
  problems: string[];
  /** What the special columns switch on. */
  notes: string[];
}

/** Whether a query's output fits the contract, and what it enables, for a record with these snapshot fields. */
export function checkOutput(
  output: OutputColumn[],
  kind: ValueKind,
  fields: string[],
  periodWeighting: PeriodWeighting,
): OutputCheck {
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
  if (byName.has("w") && !numeric(byName.get("w")))
    problems.push(`\`w\` is ${byName.get("w")}; it must be a number of hours.`);
  const snapshot = byName.get("snapshot");
  if (snapshot && !/^(STRUCT\(.*\btimestep\b|TIMESTAMP)/i.test(snapshot.replaceAll('"', "")))
    problems.push(
      "`snapshot` must be the record's snapshot (dimensions.snapshot), a STRUCT with a timestep or a TIMESTAMP.",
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
  const fieldColumns = fields.filter((field) => byName.has(field));
  const weighting = fieldColumns.includes("period")
    ? ` (periods ${PERIOD_WEIGHTING_LABELS[periodWeighting]})`
    : "";
  if (fieldColumns.length > 0)
    notes.push(
      `${fieldColumns.map((field) => `\`${field}\``).join(", ")}: snapshot fields, each follows its own filter: one value, or the sum or average over all of them${weighting}.`,
    );
  if (byName.has("bus")) notes.push("`bus`: follows the bus filter, and can be drawn on the map.");
  if (byName.has("carrier")) notes.push("`carrier`: follows the carrier filter.");
  if (snapshot)
    notes.push(
      byName.has("w")
        ? "`snapshot` and `w`: a time axis, with averages weighted by hours."
        : "`snapshot` without `w`: averages over time count every snapshot the same.",
    );
  const columns = output
    .map((column) => column.name)
    .filter((name) => name !== "value" && name !== "w");
  return { columns, weighted: byName.has("w"), problems, notes };
}
