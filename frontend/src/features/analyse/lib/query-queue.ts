// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

/** How many element queries run at once: a tab opens with about twenty, and the browser's DuckDB holds their memory together. */
export const MAX_CONCURRENT_QUERIES = 3;

/**
 * Runs tasks at most `limit` at a time, in the order they were asked for. A task that
 * fails frees its slot like one that succeeds, and its caller gets the error.
 */
export function createQueue(limit: number) {
  let active = 0;
  const waiting: (() => void)[] = [];

  const release = () => {
    active -= 1;
    waiting.shift()?.();
  };

  return async function queued<T>(task: () => Promise<T>): Promise<T> {
    if (active >= limit) await new Promise<void>((resume) => waiting.push(resume));
    active += 1;
    try {
      return await task();
    } finally {
      release();
    }
  };
}

/** The queue every element query of the Analyse page goes through. */
export const queuedQuery = createQueue(MAX_CONCURRENT_QUERIES);
