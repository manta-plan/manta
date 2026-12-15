// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

// The browser's DuckDB sends the session one request at a time, so a read that is queued behind
// others only waits. A queued read whose every reader has gone (the tab it was for was left) is
// dropped when its turn comes, instead of running for nobody.

/** A queued read that was dropped: nothing wanted its answer any more by its turn. Not a failure. */
export class Dropped extends Error {
  constructor() {
    super("The read was dropped before it started: nothing wanted it any more");
  }
}

interface Job {
  key: string;
  run: () => Promise<unknown>;
  promise: Promise<unknown>;
  resolve: (value: unknown) => void;
  reject: (error: unknown) => void;
}

const wanting = new Map<string, number>();
const released = new Set<string>();
const waiting: Job[] = [];
let running = 0;

/** At most this many queued reads run at once: the session answers one at a time anyway. */
const LIMIT = 1;

/**
 * Says a reader wants the answer of the read named `key`; the returned function says it no longer
 * does. A read is dropped only after it was wanted and every reader let go, so one whose reader
 * has not said so yet (still mounting) is never dropped.
 */
export function want(key: string): () => void {
  wanting.set(key, (wanting.get(key) ?? 0) + 1);
  released.delete(key);
  let isReleased = false;
  return () => {
    if (isReleased) return;
    isReleased = true;
    const left = (wanting.get(key) ?? 1) - 1;
    if (left > 0) {
      wanting.set(key, left);
      return;
    }
    wanting.delete(key);
    if (waiting.some((job) => job.key === key)) released.add(key);
  };
}

function pump() {
  while (running < LIMIT && waiting.length > 0) {
    const job = waiting.shift()!;
    const abandoned = released.has(job.key) && !wanting.has(job.key);
    if (abandoned) {
      if (!waiting.some((other) => other.key === job.key)) released.delete(job.key);
      job.reject(new Dropped());
      continue;
    }
    released.delete(job.key);
    running += 1;
    Promise.resolve()
      .then(job.run)
      .then(job.resolve, job.reject)
      .finally(() => {
        running -= 1;
        pump();
      });
  }
}

/**
 * `run`, once its turn comes, or rejected with Dropped if no reader wants `key` by then. A read
 * of `key` that is already waiting answers this call too, so asking again (a reader that comes
 * back after SWR forgot the first ask) does not read the same data twice.
 */
export function queued<T>(key: string, run: () => Promise<T>): Promise<T> {
  const same = waiting.find((job) => job.key === key);
  if (same) return same.promise as Promise<T>;
  let resolve!: (value: unknown) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((done, fail) => {
    resolve = done as (value: unknown) => void;
    reject = fail;
  });
  waiting.push({ key, run, promise, resolve, reject });
  pump();
  return promise;
}
