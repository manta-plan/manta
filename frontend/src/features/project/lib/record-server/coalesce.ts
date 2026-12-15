// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

// The browser's DuckDB sends the session one request at a time, so each query costs a round trip of
// its own. Queries asked in the same turn of the event loop go as one request instead (see
// batch.ts). If that request fails, each query is asked on its own, so that one bad query does not
// fail the ones asked with it.

interface Asked {
  sql: string;
  resolve: (rows: unknown[]) => void;
  reject: (error: unknown) => void;
}

export interface Coalescer {
  /** The rows of `sql`, in a request shared with the queries asked in this turn. */
  ask(sql: string): Promise<unknown[]>;
}

/** Answers each `ask` through `many` together with the others asked in the same turn, or through `one` alone. */
export function coalescer(
  many: (sqls: string[]) => Promise<unknown[][]>,
  one: (sql: string) => Promise<unknown[]>,
): Coalescer {
  let asked: Asked[] = [];

  async function flush() {
    const batch = asked;
    asked = [];
    if (batch.length === 1) {
      await one(batch[0].sql).then(batch[0].resolve, batch[0].reject);
      return;
    }
    try {
      const answers = await many(batch.map((item) => item.sql));
      batch.forEach((item, index) => item.resolve(answers[index]));
    } catch {
      await Promise.all(batch.map((item) => one(item.sql).then(item.resolve, item.reject)));
    }
  }

  return {
    ask(sql) {
      return new Promise<unknown[]>((resolve, reject) => {
        asked.push({ sql, resolve, reject });
        if (asked.length === 1) setTimeout(() => void flush(), 0);
      });
    },
  };
}
