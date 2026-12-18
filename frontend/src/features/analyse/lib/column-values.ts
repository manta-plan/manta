// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { compileResultSql, runResultSql } from "./result-sql";
import { seriesCte } from "./hourly-answer";
import { column, isTime } from "./element-sql";
import { readHourlyTable } from "./hourly-tables";
import { carrierRoles, resolveCarrierRoles, type CarrierRoles } from "./carrier-roles";
import { browserQuery } from "../../project/lib/record-server/client";
import type { RecordHandle } from "../../project/lib/record-server/handle";
import { hasBrowserTable, readingTables } from "../../project/lib/record-server/browser-tables";
import { builtInQuery, POWER_LABELS, type ResultQuery } from "./result-queries";

// The values that the chart editor and the filters offer to choose from.

/**
 * The SQL of rows with the labels that `column` has in a query that only adds power up, which the
 * session has without reading the power; undefined for other queries and for a column of time.
 */
function powerLabelsSql({ kind, total, hourly }: ResultQuery, column: string): string | undefined {
  if (isTime(column)) return undefined;
  if (kind === "energy" && total?.table === "energy")
    return `WITH energy AS (${POWER_LABELS}) ${total.sql}`;
  return kind === "power" && hourly?.tables.length === 1 && hourly.labels.includes(column)
    ? `WITH series AS (${POWER_LABELS}) ${hourly.terms}`
    : undefined;
}

/**
 * The SQL of rows with the labels that `column` has in a query, from tables that the browser has or
 * is loading; undefined without them. Its caller reads it inside `readingTables`. A list starts no
 * load, as filling a table takes the session longer than its own answer.
 */
async function browserLabelsSql(
  handle: RecordHandle,
  { hourly }: ResultQuery,
  column: string,
  roles: CarrierRoles,
): Promise<string | undefined> {
  if (!hourly?.labels.includes(column)) return undefined;
  const sqls = await Promise.all(hourly.tables.map((sql) => compileResultSql(handle, sql, roles)));
  if (!sqls.every((sql) => hasBrowserTable(handle, sql))) return undefined;
  const tables = await Promise.all(sqls.map((sql) => readHourlyTable(handle, sql)));
  return `WITH ${seriesCte(tables.map(({ series }) => series))} ${hourly.terms}`;
}

/** A column's labels in one query, for the builder's value pickers (at most 500). */
export async function loadColumnValues(
  handle: RecordHandle,
  queryName: string,
  name: string,
  roles: CarrierRoles = carrierRoles(handle.project),
): Promise<string[]> {
  const source = builtInQuery(queryName);
  if (!source)
    throw new Error(`There's no query named "${queryName}". Pick another in the editor.`);
  const listSql = (from: string) =>
    `SELECT DISTINCT CAST(${column(name)} AS VARCHAR) AS v FROM ${from} WHERE ${column(name)} IS NOT NULL ORDER BY 1 LIMIT 500`;
  const inSession = (from: string) => runResultSql<{ v: string }>(handle, listSql(from), roles);
  const powerSql = powerLabelsSql(source, name);
  const rows = powerSql
    ? await inSession(`(${powerSql})`)
    : await readingTables(handle, async () => {
        const sql = await browserLabelsSql(handle, source, name, roles);
        return sql
          ? browserQuery<{ v: string }>(resolveCarrierRoles(listSql(`(${sql})`), roles))
          : inSession(source.name);
      });
  return rows.map((row) => row.v);
}

/** The countries the record's buses are in, for the country filter's values. */
export async function loadCountries(handle: RecordHandle): Promise<string[]> {
  const rows = await runResultSql<{ country: string }>(
    handle,
    "SELECT DISTINCT country FROM properties.bus WHERE country IS NOT NULL AND country <> '' ORDER BY 1",
  );
  return rows.map((row) => row.country);
}

/** The carriers of the record's buses (AC, H2, heat, …), for the sector filter's values. */
export async function loadBusCarriers(handle: RecordHandle): Promise<string[]> {
  const rows = await runResultSql<{ carrier: string }>(
    handle,
    "SELECT DISTINCT carrier FROM manta.bus_location WHERE carrier IS NOT NULL AND carrier <> '' ORDER BY 1",
  );
  return rows.map((row) => row.carrier);
}
