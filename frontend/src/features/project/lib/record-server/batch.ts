// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { serverQuery } from "./client";

// The browser's DuckDB sends the session one request at a time, so each query costs a round trip
// of its own. Several queries can go as one statement instead: one row, with each query's rows as a
// list in a column of its own. The list keeps each value's own type, so a query's rows read the
// same as when it goes alone.

/** What a combined statement calls each query's rows, and their number: names no query returns. */
const ROW = "manta_row";
const ORDER = "manta_order";

/**
 * Column `q<index>` of a combined statement: the rows of `sql` as one list, in the order the query
 * returns them. Each row is numbered before `list` collects it, because DuckDB running on several
 * threads collects the rows of a subquery in any order. A row is named by an alias that no query
 * returns, because DuckDB reads a name as the query's own column before the alias of its table.
 */
function listOf(sql: string, index: number): string {
  const query = sql.trim().replace(/;\s*$/, "");
  return `(SELECT list(${ROW} ORDER BY ${ORDER}) FROM (SELECT row_number() OVER () AS ${ORDER}, ${ROW} FROM (\n${query}\n) ${ROW})) AS q${index}`;
}

/** The statement that answers every query of `sqls` in one row: column `q<i>` holds the rows of the i-th. */
export function combinedSql(sqls: string[]): string {
  return `SELECT ${sqls.map(listOf).join(",\n")}`;
}

/** Each query's rows, in order, from the result of combinedSql: a query with no rows has none. */
export function splitRows(result: Record<string, unknown>[], count: number): unknown[][] {
  const [row] = result;
  return Array.from({ length: count }, (_, index) => {
    const key = `q${index}`;
    if (!row || !(key in row)) throw new Error(`The combined statement answered no query ${index}`);
    return (row[key] ?? []) as unknown[];
  });
}

/** The rows of each of `sqls`, in order, in one request to `project`'s session. */
export async function serverQueries(
  project: string,
  sqls: string[],
  signal?: AbortSignal,
  prepare?: () => Promise<unknown>,
): Promise<unknown[][]> {
  const result = await serverQuery<Record<string, unknown>>(
    project,
    combinedSql(sqls),
    signal,
    prepare,
  );
  return splitRows(result, sqls.length);
}
