// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

// The browser's DuckDB sends the session one request at a time, so each query costs a round trip of
// its own. Queries asked in the same turn of the event loop go as one request instead (see
// batch.ts), a few at most, because a request answers when its slowest query does. If that request
// fails, each query is asked on its own, so that one bad query does not fail the ones asked with it.

interface Asked {
  sql: string;
  resolve: (rows: unknown[]) => void;
  reject: (error: unknown) => void;
}

export interface Coalescer {
  /** The rows of `sql`, in a request shared with the queries asked in this turn. */
  ask(sql: string): Promise<unknown[]>;
}

/**
 * Answers each `ask` through `many` together with the others asked in the same turn, up to `limit`
 * in one request, or through `one` alone. `onIdle` is called when the requests are done and nothing
 * else is waiting.
 */
export function coalescer(
  many: (sqls: string[]) => Promise<unknown[][]>,
  one: (sql: string) => Promise<unknown[]>,
  onIdle: () => void = () => {},
  limit = Infinity,
): Coalescer {
  let asked: Asked[] = [];

  /** `one`'s answer for the ask; a throw before it returns a promise (the client refuses some SQL at once) rejects the ask too. */
  const askedAlone = (item: Asked) =>
    Promise.resolve()
      .then(() => one(item.sql))
      .then(item.resolve, item.reject);

  /** One request for the asks of `batch`, or one for each if the combined request fails. */
  async function send(batch: Asked[]) {
    if (batch.length === 1) return askedAlone(batch[0]);
    try {
      const answers = await many(batch.map((item) => item.sql));
      batch.forEach((item, index) => item.resolve(answers[index]));
    } catch {
      await Promise.all(batch.map(askedAlone));
    }
  }

  async function flush() {
    const turn = asked;
    asked = [];
    const batches = [];
    for (let start = 0; start < turn.length; start += limit)
      batches.push(turn.slice(start, start + limit));
    await Promise.all(batches.map(send));
    if (asked.length === 0) onIdle();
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
