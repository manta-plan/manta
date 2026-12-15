// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

// What an element read from a solved result, kept in the browser (IndexedDB) so that reopening a
// dashboard, or coming back to it in another visit, asks the session nothing. A solved result never
// changes, so an answer is good for as long as the app that computed it: every entry is filed under
// the build of the app, and a new build starts from an empty cache. A failure of the browser's
// storage (no IndexedDB, a full disk, a private window) only means a miss.

/** Where entries are kept: one value per key, each with the time it was last written. */
export interface PersistedBackend {
  get(key: string): Promise<unknown>;
  put(key: string, value: unknown, at: number): Promise<void>;
  /** Removes the oldest entries until `keep` are left. */
  trim(keep: number): Promise<void>;
  clear(): Promise<void>;
}

/** How many answers are kept; the oldest written go first. */
export const MAX_PERSISTED = 400;

/** The cache over `backend`, its entries filed under `build`. */
export function createPersistedResults(backend: PersistedBackend, build: string) {
  const filed = (key: string) => `${build}\n${key}`;
  let writes = 0;
  let epoch = 0;
  return {
    /** Counts the times the cache was cleared: an answer asked for before a clear is not kept after it. */
    epoch: () => epoch,
    /** The answer kept under `key`, or undefined. */
    async get<T>(key: string): Promise<T | undefined> {
      try {
        return (await backend.get(filed(key))) as T | undefined;
      } catch {
        return undefined;
      }
    },
    async put(key: string, value: unknown, askedAtEpoch = epoch): Promise<void> {
      if (askedAtEpoch !== epoch) return;
      try {
        await backend.put(filed(key), value, Date.now());
        writes += 1;
        if (writes % 50 === 1) await backend.trim(MAX_PERSISTED);
      } catch {
        return;
      }
    },
    async clear(): Promise<void> {
      epoch += 1;
      try {
        await backend.clear();
      } catch {
        return;
      }
    },
  };
}

const DATABASE = "manta-results";
const STORE = "answers";

function request<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function opened(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open(DATABASE, 1);
    open.onupgradeneeded = () => {
      const store = open.result.createObjectStore(STORE, { keyPath: "key" });
      store.createIndex("at", "at");
    };
    open.onsuccess = () => resolve(open.result);
    open.onerror = () => reject(open.error);
  });
}

/** IndexedDB as a backend; every call rejects where the browser has none. */
export function indexedDbBackend(): PersistedBackend {
  let database: Promise<IDBDatabase> | null = null;
  const store = async (mode: IDBTransactionMode) => {
    database ??= opened();
    return (await database).transaction(STORE, mode).objectStore(STORE);
  };
  return {
    async get(key) {
      const row = (await request((await store("readonly")).get(key))) as
        | { value: unknown }
        | undefined;
      return row?.value;
    },
    async put(key, value, at) {
      await request((await store("readwrite")).put({ key, value, at }));
    },
    async trim(keep) {
      const objects = await store("readwrite");
      const extra = (await request(objects.count())) - keep;
      if (extra <= 0) return;
      let removed = 0;
      await new Promise<void>((resolve, reject) => {
        const cursor = objects.index("at").openCursor();
        cursor.onsuccess = () => {
          const at = cursor.result;
          if (!at || removed >= extra) return resolve();
          at.delete();
          removed += 1;
          at.continue();
        };
        cursor.onerror = () => reject(cursor.error);
      });
    },
    async clear() {
      await request((await store("readwrite")).clear());
    },
  };
}

let shared: ReturnType<typeof createPersistedResults> | null = null;

/** The app's cache of answers, in the browser's IndexedDB. */
export function persistedResults() {
  shared ??= createPersistedResults(indexedDbBackend(), __APP_VERSION__);
  return shared;
}

/** Forgets every kept answer: they belong to the user who is leaving. */
export function clearPersistedResults(): Promise<void> {
  return typeof indexedDB === "undefined" ? Promise.resolve() : persistedResults().clear();
}

/**
 * `run`'s answer, or the one kept under `key` without running it. A new answer is kept for the next
 * time, unless the cache was cleared while the read ran (a logout): the answer then belongs to a
 * user who is gone. The kept answer is looked up first, so a read that has it never waits in a queue.
 */
export async function persistedRead<T>(
  key: string,
  run: () => Promise<T>,
  results: Pick<
    ReturnType<typeof createPersistedResults>,
    "get" | "put" | "epoch"
  > = persistedResults(),
): Promise<T> {
  const askedAtEpoch = results.epoch();
  const kept = await results.get<T>(key);
  if (kept !== undefined) return kept;
  const value = await run();
  void results.put(key, value, askedAtEpoch);
  return value;
}
