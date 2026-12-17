// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import type * as duckdb from "@duckdb/duckdb-wasm";

/** What a query of DuckDB-Wasm returns: an Arrow table. */
export type QueryTable = Awaited<ReturnType<duckdb.AsyncDuckDBConnection["query"]>>;

/** The columns of `table` by name, as arrays of numbers where no value is missing. */
export function columnsOf(table: QueryTable): Map<string, ArrayLike<unknown>> {
  return new Map(
    table.schema.fields.map(({ name }) => {
      const column = table.getChild(name)!;
      return [name, column.nullCount > 0 ? Array.from(column) : column.toArray()];
    }),
  );
}
