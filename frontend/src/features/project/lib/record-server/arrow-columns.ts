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

// Arrow values as plain JSON-ish values: BIGINT counts become numbers, lists
// and structs become arrays and objects.
function toPlain(value: unknown): unknown {
  if (typeof value === "bigint") return Number(value);
  if (
    value === null ||
    typeof value !== "object" ||
    value instanceof Date ||
    ArrayBuffer.isView(value)
  )
    return value;
  if (Array.isArray(value)) return value.map(toPlain);
  if (typeof (value as { toJSON?: unknown }).toJSON === "function")
    return toPlain((value as { toJSON: () => unknown }).toJSON());
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, toPlain(item)]));
}

export const plainRows = <T>(table: QueryTable): T[] =>
  table.toArray().map((row) => toPlain(row.toJSON()) as T);
