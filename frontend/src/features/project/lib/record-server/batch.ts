// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { serverQuery } from "./client";

// The browser's DuckDB sends the session one request at a time, so each query costs a round trip
// of its own. A few small reads that are always asked together go as one statement instead: each
// query's rows come back as one JSON text, in a row of its own. Only for plain selects: a
// statement that joins large tables can trip an internal error of the server, which invalidates
// the whole session.

/** The statement that answers every query of `sqls` in one result: row `q` holds the rows of the q-th, as JSON. */
export function combinedSql(sqls: string[]): string {
  return sqls
    .map(
      (sql, index) =>
        `SELECT ${index} AS q, coalesce(to_json(list(t)), '[]') AS rows FROM (\n${sql.trim().replace(/;\s*$/, "")}\n) t`,
    )
    .join("\nUNION ALL\n");
}

/** Each query's rows, in order, from the result of combinedSql. */
export function splitRows(result: { q: number; rows: string }[], count: number): unknown[][] {
  return Array.from({ length: count }, (_, index) => {
    const row = result.find((item) => Number(item.q) === index);
    if (!row) throw new Error(`The combined statement answered no query ${index}`);
    return JSON.parse(row.rows) as unknown[];
  });
}

/** The rows of each of `sqls`, in order, in one request to `project`'s session. */
export async function serverQueries(
  project: string,
  sqls: string[],
  signal?: AbortSignal,
  prepare?: () => Promise<unknown>,
): Promise<unknown[][]> {
  const result = await serverQuery<{ q: number; rows: string }>(
    project,
    combinedSql(sqls),
    signal,
    prepare,
  );
  return splitRows(result, sqls.length);
}
