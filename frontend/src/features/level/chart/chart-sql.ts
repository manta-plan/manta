// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { LOAD_SHEDDING } from "../../analyse/lib/carrier-roles";
import { sqlName, sqlString } from "../../project/lib/record-server/client";
import type { RecordHandle } from "../../project/lib/record-server/handle";
import { NEGLIGIBLE } from "../../project/lib/negligible";
import { injection } from "../../project/lib/record-server/power-sql";
import {
  isPlant,
  levelCtes,
  narrowingFilters,
  spanCondition,
  type QueryContext,
  type LevelQueryScope,
} from "../level-sql";

// The chart drawer's reads. Every time series comes back as one list per
// key (a carrier, an entity, a quantile), aligned to the window's snapshots
// in order, so a chart needs no joining in the browser: `loadAxis` gives the
// snapshots' times and the hours each stands for (snapshot_weighting_generators).
//
// Constants count at every snapshot of the window (a row without a snapshot
// holds for all of them), as baby-manta's demand() does.

export interface Axis {
  /** Epoch ms per snapshot of the window, in order. */
  times: number[];
  /** Hours each snapshot stands for. */
  weights: number[];
}

const toNumbers = (values: unknown): (number | null)[] =>
  Array.from((values ?? []) as ArrayLike<unknown>, (value) =>
    value === null || value === undefined ? null : Number(value),
  );

export async function loadAxis({ handle, scope }: QueryContext): Promise<Axis> {
  const rows = await handle.serverQuery<{ t: number; w: number }>(`
    WITH span AS (SELECT snapshot FROM ${handle.name("dimensions.snapshot")} WHERE ${spanCondition("snapshot", scope.period, scope.timeWindow)})
    SELECT epoch_ms(t.snapshot.timestep)::DOUBLE AS t, coalesce(w.value, 1)::DOUBLE AS w
    FROM span t LEFT JOIN ${handle.name("attributes.snapshot_weighting_generators")} w ON w.snapshot = t.snapshot
    ORDER BY t.snapshot`);
  return { times: rows.map((row) => Number(row.t)), weights: rows.map((row) => Number(row.w)) };
}

/**
 * Runs `source` (rows of key, snapshot, v; one per key and snapshot) after
 * the level's CTEs and `ctes`, and returns each key's values over the
 * window, in snapshot order: missing snapshots are null (or 0 with `zero`).
 */
async function loadLists(
  context: QueryContext,
  ctes: string[],
  source: string,
  zero = false,
): Promise<Map<string, (number | null)[]>> {
  const rows = await context.handle.serverQuery<{ key: string | null; vals: unknown }>(`
    WITH ${[levelCtes(context), ...ctes, `src AS (${source})`, "keys AS (SELECT DISTINCT key FROM src)"].join(",\n")}
    SELECT k.key, list(${zero ? "coalesce(s.v, 0)" : "s.v"} ORDER BY t.snapshot) AS vals
    FROM span t CROSS JOIN keys k
    LEFT JOIN src s ON s.key IS NOT DISTINCT FROM k.key AND s.snapshot = t.snapshot
    GROUP BY k.key`);
  return new Map(rows.map((row) => [row.key ?? "", toNumbers(row.vals)]));
}

async function loadRows<T>(context: QueryContext, body: string): Promise<T[]> {
  return context.handle.serverQuery<T>(`WITH ${levelCtes(context)}${body}`);
}

// ------------------------------------------------------------ Attribute values

/** Where an attribute's values sit: per entity, per connection (entity and bus) or per bus. */
export type AttributeDim = "entity" | "connection" | "bus";

export function attributeDim(dims: readonly string[] | undefined): AttributeDim {
  if (dims?.includes("connection")) return "connection";
  if (dims?.includes("bus") && !dims.includes("entity")) return "bus";
  return "entity";
}

/**
 * A connection attribute's end: power (p) at port 0, the entity's own bus or
 * a branch's input (p0); anything else (efficiency) at a branch's outputs
 * (ports 1, 2, …), or port 0 of a one-port entity.
 */
function connectionEnd(handle: RecordHandle, attribute: string): string {
  return attribute === "p"
    ? "c.connection.port = 0"
    : `(c.connection.port > 0 OR c.connection.entity NOT IN (SELECT connection.entity FROM ${handle.name("properties.connection")} WHERE connection.port > 0))`;
}

/**
 * Rows of (key, snapshot, value) for an attribute over the window, for the
 * subjects `subjects` names (a query with columns key, subject, and bus for
 * a connection attribute at a given bus, else NULL). A constant counts at
 * every snapshot.
 */
function attributeValuesSql(
  { handle, scope }: QueryContext,
  attribute: string,
  dim: AttributeDim,
  subjects: string,
): string {
  const view = handle.name(`attributes.${sqlName(attribute)}`);
  const span = spanCondition("a.snapshot", scope.period, scope.timeWindow);
  let from: string;
  if (dim === "entity") from = `${view} a JOIN (${subjects}) x ON x.subject = a.entity`;
  else if (dim === "bus") from = `${view} a JOIN (${subjects}) x ON x.subject = a.bus`;
  else
    from = `${view} a JOIN ${handle.name("properties.connection")} c ON c.connection = a.connection
      JOIN (${subjects}) x ON x.subject = c.connection.entity AND (x.bus = c.bus OR (x.bus IS NULL AND ${connectionEnd(handle, attribute)}))`;
  return `
    SELECT x.key, a.snapshot, a.value FROM ${from} WHERE ${span}
    UNION ALL
    SELECT x.key, t.snapshot, a.value FROM ${from} CROSS JOIN span t WHERE a.snapshot.timestep IS NULL`;
}

/**
 * The location or bus the scope is at: its level's, else its cross-tree filter's
 * (Generators at a location). A selection (locations or lines) replaces a
 * location, as in narrowingFilters, so a location counts only without one.
 */
function placeOf(scope: LevelQueryScope) {
  const selecting = (scope.locations?.length ?? 0) > 0 || (scope.lines?.length ?? 0) > 0;
  for (const level of [scope.level, scope.filter])
    if (level?.kind === "bus" || (level?.kind === "location" && !selecting)) return level;
  return null;
}

/**
 * The selection as a condition on bus rows `b`: at a selected location; no
 * bus when only lines are selected, since a line's end buses are not in the
 * selection; null for no selection.
 */
function selectedBusesCondition(scope: LevelQueryScope): string | null {
  const locations = scope.locations ?? [];
  if (locations.length > 0) return `b.location IN (${locations.map(sqlString).join(", ")})`;
  return (scope.lines?.length ?? 0) > 0 ? "false" : null;
}

/** The level's buses: every real one, those at the location (or in the selection), or the bus itself. */
export function levelBusesSql({ handle, scope }: QueryContext, acOnly: boolean): string {
  const conditions = ["NOT b.virtual"];
  if (acOnly) conditions.push("b.carrier = 'AC'");
  const place = placeOf(scope);
  if (place?.kind === "location") conditions.push(`b.location = ${sqlString(place.location)}`);
  if (place?.kind === "bus") return `SELECT ${sqlString(place.bus)} AS bus`;
  const selected = selectedBusesCondition(scope);
  if (selected) conditions.push(selected);
  return `SELECT b.bus FROM ${handle.name("manta.bus_location")} b WHERE ${conditions.join(" AND ")}`;
}

// ------------------------------------------------------------ Attributes mode

export interface AttributeOptionRow {
  ctype: string;
  attribute: string;
  /** Subjects storing it (constant or series). */
  n: number;
}

/** The series attributes of the level's members (and of its buses at a location level), and the types present. */
export async function loadAttributeOptions(
  context: QueryContext,
  withBuses: boolean,
): Promise<{ options: AttributeOptionRow[]; ctypes: string[] }> {
  const summary = context.handle.name("manta.attribute_summary");
  const [entityRows, busRows, ctypes] = await Promise.all([
    loadRows<AttributeOptionRow>(
      context,
      `
      SELECT m.ctype, s.attribute, count(DISTINCT m.entity)::INTEGER AS n
      FROM members m JOIN ${summary} s ON s.dim = 'entity' AND s.label = m.entity
      GROUP BY ALL
      HAVING bool_or(s.is_series)
      ORDER BY 1, 2`,
    ),
    withBuses
      ? loadRows<AttributeOptionRow>(
          context,
          `
          SELECT 'Bus' AS ctype, s.attribute, count(DISTINCT s.label)::INTEGER AS n
          FROM ${summary} s WHERE s.dim = 'bus' AND s.label IN (${levelBusesSql(context, false)})
          GROUP BY ALL
          HAVING bool_or(s.is_series)
          ORDER BY 2`,
        )
      : Promise.resolve([]),
    loadRows<{ ctype: string }>(context, ` SELECT DISTINCT ctype FROM members ORDER BY 1`),
  ]);
  return {
    options: [...entityRows, ...busRows].map((row) => ({ ...row, n: Number(row.n) })),
    ctypes: ctypes.map((row) => row.ctype),
  };
}

export interface AttributeQuery {
  ctype: string;
  attribute: string;
  dim: AttributeDim;
  /** Weight for a capacity-weighted mean and the ranking of Each: optimised capacity in Inspect. */
  optimised: boolean;
}

/** The subjects of an attribute at the level, each with a weight: capacity, or for loads and buses null (ranked by size instead). */
function subjectsSql(context: QueryContext, query: AttributeQuery): string {
  if (query.ctype === "Bus")
    return `SELECT bus AS key, bus AS subject, NULL::VARCHAR AS bus, NULL::DOUBLE AS weight FROM (${levelBusesSql(context, false)})`;
  const weight = query.optimised ? "coalesce(capacity_opt, capacity)" : "capacity";
  return `SELECT entity AS key, entity AS subject, NULL::VARCHAR AS bus, ${weight} AS weight FROM members WHERE ctype = ${sqlString(query.ctype)}`;
}

/** Sum, plain mean or capacity-weighted mean of the attribute over the level, per snapshot. */
export function loadAttributeAggregate(
  context: QueryContext,
  query: AttributeQuery,
  how: "sum" | "mean" | "weighted",
): Promise<Map<string, (number | null)[]>> {
  const value =
    how === "sum"
      ? "sum(v.value)"
      : how === "mean"
        ? "avg(v.value)"
        : "coalesce(sum(v.value * w.weight) / nullif(sum(w.weight), 0), avg(v.value))";
  return loadLists(
    context,
    [
      `subj AS (${subjectsSql(context, query)})`,
      `vals AS (${attributeValuesSql(context, query.attribute, query.dim, "SELECT * FROM subj")})`,
    ],
    `SELECT 'value' AS key, v.snapshot, ${value} AS v FROM vals v JOIN subj w ON w.key = v.key GROUP BY v.snapshot`,
  );
}

/** The largest `limit` subjects' series, largest first: by capacity, else by their largest absolute value in the window. */
export async function loadAttributeEach(
  context: QueryContext,
  query: AttributeQuery,
  limit: number,
): Promise<{ key: string; values: (number | null)[] }[]> {
  const ctes = [
    `subj AS (${subjectsSql(context, query)})`,
    `vals AS (${attributeValuesSql(context, query.attribute, query.dim, "SELECT * FROM subj")})`,
  ];
  const ranked = await context.handle.serverQuery<{ key: string }>(`
    WITH ${[levelCtes(context), ...ctes].join(",\n")}
    SELECT v.key FROM vals v JOIN subj w ON w.key = v.key GROUP BY v.key
    ORDER BY coalesce(any_value(w.weight), max(abs(v.value))) DESC NULLS LAST, v.key LIMIT ${limit}`);
  if (ranked.length === 0) return [];
  const keys = ranked.map((row) => row.key);
  const lists = await loadLists(
    context,
    ctes,
    `SELECT key, snapshot, max(value) AS v FROM vals WHERE key IN (${keys.map(sqlString).join(", ")}) GROUP BY ALL`,
  );
  return keys.filter((key) => lists.has(key)).map((key) => ({ key, values: lists.get(key)! }));
}

/** Min, P25, median, P75 and max of the attribute over the level at each snapshot. */
export async function loadAttributeDistribution(
  context: QueryContext,
  query: AttributeQuery,
): Promise<Map<string, (number | null)[]>> {
  const quantiles: [string, number][] = [
    ["min", 0],
    ["p25", 0.25],
    ["median", 0.5],
    ["p75", 0.75],
    ["max", 1],
  ];
  return loadLists(
    context,
    [
      `subj AS (${subjectsSql(context, query)})`,
      `vals AS (${attributeValuesSql(context, query.attribute, query.dim, "SELECT * FROM subj")})`,
      `q AS (SELECT snapshot, quantile_cont(value, [${quantiles.map(([, q]) => q).join(", ")}]) AS q FROM vals GROUP BY snapshot)`,
    ],
    quantiles
      .map(
        ([name], index) =>
          `SELECT ${sqlString(name)} AS key, snapshot, q[${index + 1}] AS v FROM q`,
      )
      .join(" UNION ALL "),
  );
}

// ------------------------------------------------------------ Picked series

export interface PickQuery {
  attribute: string;
  dim: AttributeDim;
  /** The entity, or the bus for a bus attribute. */
  subject: string;
  /** A connection attribute's bus; null takes the entity's own end. */
  bus: string | null;
}

/**
 * Each picked series over the window, in pick order. One whose attribute the
 * revision doesn't declare has no values, so it can't fail the others' read.
 */
export async function loadPicked(
  context: QueryContext,
  picks: PickQuery[],
): Promise<(number | null)[][]> {
  if (picks.length === 0) return [];
  const declared = await context.handle.declaredAttributes();
  const groups = new Map<string, { attribute: string; dim: AttributeDim; rows: string[] }>();
  picks.forEach((pick, index) => {
    if (!declared.has(pick.attribute)) return;
    const id = `${pick.attribute}\n${pick.dim}`;
    const group = groups.get(id) ?? { attribute: pick.attribute, dim: pick.dim, rows: [] };
    group.rows.push(
      `(${sqlString(String(index))}, ${sqlString(pick.subject)}, ${pick.bus === null ? "NULL::VARCHAR" : sqlString(pick.bus)})`,
    );
    groups.set(id, group);
  });
  const sources = [...groups.values()].map(
    (group) =>
      `SELECT key, snapshot, max(value) AS v FROM (${attributeValuesSql(context, group.attribute, group.dim, `SELECT * FROM (VALUES ${group.rows.join(", ")}) p(key, subject, bus)`)}) GROUP BY ALL`,
  );
  const lists =
    sources.length === 0
      ? new Map<string, (number | null)[]>()
      : await loadLists(context, [], sources.join(" UNION ALL "));
  const empty = (await loadAxis(context)).times.map(() => null);
  return picks.map((_, index) => lists.get(String(index)) ?? empty);
}

// ------------------------------------------------------------ Statistics: time series

/** p_set summed over the level's loads (MW per snapshot). */
export async function loadTotalLoad(context: QueryContext): Promise<(number | null)[] | null> {
  const lists = await loadLists(
    context,
    [
      `vals AS (${attributeValuesSql(context, "p_set", "entity", "SELECT entity AS key, entity AS subject FROM members WHERE ctype = 'Load'")})`,
    ],
    `SELECT 'load' AS key, snapshot, sum(value) AS v FROM vals GROUP BY snapshot`,
  );
  return lists.get("load") ?? null;
}

/** Generators with a p_max_pu series: wind and solar (and run of river), whose output the weather sets. */
const vre = (handle: RecordHandle) =>
  `entity IN (SELECT label FROM ${handle.name("manta.attribute_summary")} WHERE dim = 'entity' AND attribute = 'p_max_pu' AND is_series)`;

/**
 * Available generation (MW per snapshot): sign × capacity × p_max_pu (1 where
 * none is stored), per carrier or in all, without the shedding generators.
 * Optimised capacity in Inspect.
 */
export function loadAvailable(
  context: QueryContext,
  options: { optimised: boolean; vreOnly: boolean; byCarrier: boolean },
): Promise<Map<string, (number | null)[]>> {
  const cap = options.optimised ? "coalesce(capacity_opt, capacity)" : "capacity";
  return loadLists(
    context,
    [
      `g AS (SELECT entity, carrier, sign * ${cap} AS cap FROM members WHERE ctype = 'Generator' AND ${isPlant(context, "members")}${options.vreOnly ? ` AND ${vre(context.handle)}` : ""})`,
      `pu AS (${attributeValuesSql(context, "p_max_pu", "entity", "SELECT entity AS key, entity AS subject FROM g")})`,
    ],
    `SELECT ${options.byCarrier ? "g.carrier" : "'all'"} AS key, t.snapshot, sum(g.cap * coalesce(pu.value, 1)) AS v
     FROM span t CROSS JOIN g LEFT JOIN pu ON pu.key = g.entity AND pu.snapshot = t.snapshot
     GROUP BY ALL`,
    true,
  );
}

/** The bus series of load shed, which a result declares only where its dispatch sheds load. */
const P_SHED = "p_shed";

/** Rows of (entity, carrier, ctype, bus, snapshot, p) for the level's members of `ctypes` in the window: a run result's p, times `sign` for one-ports. The generators of the carrier `shedding` have the carrier LOAD_SHEDDING. */
function powerSql(context: QueryContext, ctypes: string[], extra = ""): string {
  const { handle, scope } = context;
  return `
    SELECT m.entity, ${shownAs(context, "m.carrier")} AS carrier, m.ctype, m.bus, p.snapshot,
           CASE WHEN m.ctype IN ('Line', 'Transformer') THEN abs(p.value)
                WHEN m.ctype IN ('Generator', 'StorageUnit', 'Store', 'Load') THEN m.sign * p.value
                ELSE p.value END AS p
    FROM ${handle.name("attributes.p")} p
    JOIN members m ON m.entity = p.connection.entity
    WHERE m.ctype IN (${ctypes.map(sqlString).join(", ")}) AND p.connection.port = 0 AND ${spanCondition("p.snapshot", scope.period, scope.timeWindow)}${extra}`;
}

/** `column` of the member `m`, or LOAD_SHEDDING where it is a shedding generator. */
const shownAs = (context: QueryContext, column: string) =>
  `CASE WHEN ${isPlant(context, "m")} THEN ${column} ELSE ${sqlString(LOAD_SHEDDING)} END`;

/** Rows of (bus, snapshot, p), the p_shed of the level's buses (AC ones for `acOnly`) in the window, after UNION ALL and `labels`; empty where the result declares none. */
async function unionShed(context: QueryContext, labels: string, acOnly = false): Promise<string> {
  const { handle, scope } = context;
  if (!(await handle.declaredAttributes()).has(P_SHED)) return "";
  return `
    UNION ALL
    SELECT ${labels}, s.snapshot, s.value
    FROM ${handle.name(`attributes.${sqlName(P_SHED)}`)} s
    WHERE s.bus IN (${levelBusesSql(context, acOnly)}) AND ${spanCondition("s.snapshot", scope.period, scope.timeWindow)}`;
}

/**
 * Whether the level and its cross-tree filter leave p_shed in. It has no entity of its own, so it
 * counts as a generator of the shedding carrier does: a type or carrier that is not that
 * generator's, or a single entity, leaves it out.
 */
function keepsShed({ scope, roles }: QueryContext): boolean {
  return narrowingFilters(scope.level, scope.locations, scope.filter ?? null, scope.lines).every(
    (filter) =>
      (filter.ctype === null || filter.ctype === "Generator") &&
      (filter.carrier === null || filter.carrier === roles.shedding) &&
      filter.entity === null,
  );
}

/** Power per snapshot (MW), per carrier or in all: a run result's p of the level's `ctypes`, without the shedding generators for `vreOnly`. */
export function loadPower(
  context: QueryContext,
  ctypes: string[],
  options: { byCarrier: boolean; vreOnly?: boolean },
): Promise<Map<string, (number | null)[]>> {
  const extra = options.vreOnly ? ` AND m.${vre(context.handle)} AND ${isPlant(context, "m")}` : "";
  return loadLists(
    context,
    [`pw AS (${powerSql(context, ctypes, extra)})`],
    `SELECT ${options.byCarrier ? "carrier" : "'all'"} AS key, snapshot, sum(p) AS v FROM pw GROUP BY ALL`,
    true,
  );
}

/** Generators' power per snapshot (MW) per carrier, with all load shed as LOAD_SHEDDING: p_shed of the level's buses and the shedding generators. `shedOnly` reads that carrier alone. */
export async function loadSupply(
  context: QueryContext,
  shedOnly = false,
): Promise<Map<string, (number | null)[]>> {
  const shed = sqlString(LOAD_SHEDDING);
  return loadLists(
    context,
    [
      `pw AS (SELECT carrier, snapshot, p FROM (${powerSql(context, ["Generator"])})${await unionShed(context, shed)})`,
    ],
    `SELECT carrier AS key, snapshot, sum(p) AS v FROM pw ${shedOnly ? `WHERE carrier = ${shed}` : ""} GROUP BY ALL`,
    true,
  );
}

/**
 * The power that enters the level's AC buses (the bus itself on a bus level) per snapshot
 * (MW), per carrier: every port of the level's members on one of those buses, as PyPSA counts
 * it (a one-port as sign × p, so a load and a charging store are negative; each port of a link
 * or line as −p), with the load shed as LOAD_SHEDDING: p_shed too, where `keepsShed`. A member
 * without a carrier counts under its type. A branch with one end on those buses adds what it
 * brings in; with both, its losses.
 */
export async function loadBalance(context: QueryContext): Promise<Map<string, (number | null)[]>> {
  const { handle, scope } = context;
  const shed = keepsShed(context) ? await unionShed(context, sqlString(LOAD_SHEDDING), true) : "";
  return loadLists(
    context,
    [
      `pw AS (
        SELECT ${shownAs(context, "coalesce(nullif(m.carrier, ''), m.ctype)")} AS carrier, p.snapshot,
               ${injection("m", "p.value")} AS p
        FROM ${handle.name("attributes.p")} p
        JOIN ${handle.name("properties.connection")} c ON c.connection = p.connection
        JOIN members m ON m.entity = c.connection.entity
        WHERE c.bus IN (${levelBusesSql(context, true)}) AND ${spanCondition("p.snapshot", scope.period, scope.timeWindow)}${shed})`,
    ],
    `SELECT carrier AS key, snapshot, sum(p) AS v FROM pw GROUP BY ALL`,
    true,
  );
}

/** Stored energy per snapshot (MWh), per carrier: Store e, StorageUnit state_of_charge. */
export function loadStateOfCharge(
  context: QueryContext,
  ctype: "Store" | "StorageUnit",
  carrierLike: string | null,
): Promise<Map<string, (number | null)[]>> {
  const attribute = ctype === "Store" ? "e" : "state_of_charge";
  const filter = carrierLike === null ? "" : ` AND carrier ILIKE ${sqlString(carrierLike)}`;
  return loadLists(
    context,
    [
      `s AS (SELECT entity, carrier FROM members WHERE ctype = ${sqlString(ctype)}${filter})`,
      `vals AS (${attributeValuesSql(context, attribute, "entity", "SELECT entity AS key, entity AS subject FROM s")})`,
    ],
    `SELECT s.carrier AS key, v.snapshot, sum(v.value) AS v FROM vals v JOIN s ON s.entity = v.key GROUP BY ALL`,
    true,
  );
}

/** The mean marginal price over the level's buses (AC ones, unless the level is one bus) per snapshot. */
export async function loadMeanPrice(context: QueryContext): Promise<(number | null)[] | null> {
  const lists = await loadLists(
    context,
    [
      `vals AS (${attributeValuesSql(context, "marginal_price", "bus", `SELECT bus AS key, bus AS subject FROM (${levelBusesSql(context, placeOf(context.scope)?.kind !== "bus")})`)})`,
    ],
    `SELECT 'price' AS key, snapshot, avg(value) AS v FROM vals GROUP BY snapshot`,
  );
  return lists.get("price") ?? null;
}

// ------------------------------------------------------------ Statistics: bars

export interface CategoryValue {
  category: string | null;
  carrier: string | null;
  value: number;
}

/** Capacity (MW, MWh for stores) per carrier or per location (largest 12) of the level's members of `ctypes` (all when null), without the shedding generators. */
export async function loadCapacity(
  context: QueryContext,
  options: { ctypes: string[] | null; by: "carrier" | "location"; optimised: boolean },
): Promise<CategoryValue[]> {
  const cap = options.optimised ? "coalesce(capacity_opt, capacity)" : "capacity";
  const ctypes = options.ctypes ? `AND ctype IN (${options.ctypes.map(sqlString).join(", ")})` : "";
  const rows = await loadRows<CategoryValue>(
    context,
    `
    SELECT ${options.by} AS category, ${options.by === "carrier" ? "carrier" : "NULL::VARCHAR"} AS carrier, sum(${cap})::DOUBLE AS value
    FROM members WHERE capacity IS NOT NULL AND ${isPlant(context, "members")} ${ctypes}
    GROUP BY ALL HAVING sum(${cap}) > ${NEGLIGIBLE}
    ORDER BY value DESC
    ${options.by === "location" ? "LIMIT 12" : ""}`,
  );
  return rows.map((row) => ({ ...row, value: Number(row.value) }));
}

/** The 12 locations with the highest summed load (MW) in the window. */
export async function loadPeakByLocation(context: QueryContext): Promise<CategoryValue[]> {
  const rows = await loadRows<CategoryValue>(
    context,
    `,
    l AS (SELECT entity, coalesce(location, '(no location)') AS location FROM members WHERE ctype = 'Load'),
    vals AS (${attributeValuesSql(context, "p_set", "entity", "SELECT entity AS key, entity AS subject FROM l")}),
    per AS (SELECT l.location, v.snapshot, sum(v.value) AS load FROM vals v JOIN l ON l.entity = v.key GROUP BY ALL)
    SELECT location AS category, NULL::VARCHAR AS carrier, max(load)::DOUBLE AS value FROM per GROUP BY location
    ORDER BY value DESC LIMIT 12`,
  );
  return rows.map((row) => ({ ...row, value: Number(row.value) }));
}

export interface LineRow {
  entity: string;
  capacity: number | null;
  length: number | null;
  /** Mean |p0| over the window ÷ capacity, in a run result. */
  loading: number | null;
}

/** The level's lines: capacity, length and, in a run result, mean loading over the window. */
export async function loadLines(
  context: QueryContext,
  options: { optimised: boolean },
): Promise<LineRow[]> {
  const cap = options.optimised ? "coalesce(e.capacity_opt, e.capacity)" : "e.capacity";
  const loading = options.optimised
    ? `(SELECT avg(abs(p.value)) FROM ${context.handle.name("attributes.p")} p
        WHERE p.connection.entity = e.entity AND p.connection.port = 0 AND ${spanCondition("p.snapshot", context.scope.period, context.scope.timeWindow)}) / nullif(${cap}, 0)`
    : "NULL::DOUBLE";
  const rows = await loadRows<LineRow>(
    context,
    `
    SELECT e.entity, ${cap}::DOUBLE AS capacity, TRY_CAST(len.constant AS DOUBLE) AS length, ${loading} AS loading
    FROM members e
    LEFT JOIN ${context.handle.name("manta.attribute_summary")} len ON len.dim = 'entity' AND len.label = e.entity AND len.attribute = 'length' AND len.bus IS NULL
    WHERE e.ctype = 'Line'`,
  );
  const number = (value: unknown) => (value === null || value === undefined ? null : Number(value));
  return rows.map((row) => ({
    entity: row.entity,
    capacity: number(row.capacity),
    length: number(row.length),
    loading: number(row.loading),
  }));
}

/**
 * Optimised capacity, or output summed over the window (energy: each
 * snapshot weighted by the hours it stands for), per category and carrier.
 * Categories: the component type, the bus, or the bus and type. Lines are
 * left out per bus; loads always; stores and lines from output. A link
 * counts at bus0, with what it delivers at its output. Output counts p_shed and
 * the shedding generators as LOAD_SHEDDING; capacity leaves those generators out.
 */
export async function loadOptimisedMix(
  context: QueryContext,
  what: "capacity" | "output",
  by: "ctype" | "bus" | "bus-ctype",
): Promise<CategoryValue[]> {
  const category = { ctype: "m.ctype", bus: "m.bus", "bus-ctype": "m.bus || ' · ' || m.ctype" }[by];
  const busFilter = by === "ctype" ? "" : ` AND m.bus IN (${levelBusesSql(context, false)})`;
  const shed = sqlString(LOAD_SHEDDING);
  const body =
    what === "capacity"
      ? `
        SELECT ${category} AS category, m.carrier, sum(coalesce(m.capacity_opt, m.capacity))::DOUBLE AS value
        FROM members m
        WHERE m.ctype <> 'Load' AND m.capacity IS NOT NULL AND ${isPlant(context, "m")} ${by === "ctype" ? "" : "AND m.ctype NOT IN ('Line', 'Transformer')"}${busFilter}
        GROUP BY ALL HAVING sum(coalesce(m.capacity_opt, m.capacity)) > ${NEGLIGIBLE}`
      : `,
        produced AS (
          SELECT m.bus, ${shownAs(context, "m.ctype")} AS ctype, ${shownAs(context, "m.carrier")} AS carrier, p.snapshot,
                 greatest(CASE WHEN m.ctype = 'Link' THEN -p.value ELSE m.sign * p.value END, 0) AS p
          FROM ${context.handle.name("attributes.p")} p
          JOIN members m ON m.entity = p.connection.entity
          WHERE ((m.ctype IN ('Generator', 'StorageUnit') AND p.connection.port = 0) OR (m.ctype = 'Link' AND p.connection.port > 0))
            AND ${spanCondition("p.snapshot", context.scope.period, context.scope.timeWindow)}${busFilter}${await unionShed(context, `s.bus, ${shed}, ${shed}`)}
        )
        SELECT ${category} AS category, m.carrier, sum(m.p * coalesce(w.value, 1))::DOUBLE AS value
        FROM produced m
        LEFT JOIN ${context.handle.name("attributes.snapshot_weighting_generators")} w ON w.snapshot = m.snapshot
        GROUP BY ALL HAVING sum(m.p * coalesce(w.value, 1)) > ${NEGLIGIBLE}`;
  const rows = await loadRows<CategoryValue>(context, body);
  return rows.map((row) => ({ ...row, value: Number(row.value) }));
}
