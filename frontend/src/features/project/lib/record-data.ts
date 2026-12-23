// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { useEffect } from "react";
import useSWR, {
  unstable_serialize,
  type Cache,
  type State,
  type SWRConfiguration,
  type SWRResponse,
} from "swr";
import type { RecordHandle } from "./record-server/handle";
import { isRunResult } from "./record-scenarios";
import { useProjectStore } from "../store/project-store";
import { Dropped, queued, want } from "./read-queue";
import { persistedRead } from "./persisted-results";

// Reads from the datarecord session, cached through SWR, for every tab: one cache
// (`<SWRConfig value={recordSWRConfig}>` at the app's root) of the most
// recently used entries.
// - A result never changes once solved, so what's read from its registration
//   is cached for good: going back to a page or an item asks the server nothing.
// - Inputs come from a scenario, which may be edited one day: the cached
//   copy shows at once and is quietly refreshed when asked for again.
// Every read goes through a RecordHandle and is keyed by its project and
// revision (useRecordData, recordKey), so nothing is shared by mistake.
//
// The Build tab's queries read the shown scenario: useShownData and readShown
// drop a read whose handle stopped being shown (a scenario switch starting,
// another record loading), rather than file it under the wrong one.

export type Loaded<T> =
  | { status: "loading" }
  | { status: "error"; error: string }
  | { status: "ready"; data: T };

const CACHE_SIZE = 200;
// Time series can run to tens of thousands of points each (a year, hourly,
// per period): fewer of them are kept.
const SERIES_SIZE = 12;
const isSeries = (key: string) => key.includes('"series"');

/** SWR's cache, dropping the least recently used entry past `size` (and series past `seriesSize`). */
class RecentCache implements Cache {
  private entries = new Map<string, State>();
  private size: number;
  private seriesSize: number;
  constructor(size: number, seriesSize: number) {
    this.size = size;
    this.seriesSize = seriesSize;
  }

  keys() {
    return this.entries.keys();
  }

  get(key: string) {
    const value = this.entries.get(key);
    if (value !== undefined) {
      // Most recent last.
      this.entries.delete(key);
      this.entries.set(key, value);
    }
    return value;
  }

  set(key: string, value: State) {
    this.entries.delete(key);
    this.entries.set(key, value);
    while (this.entries.size > this.size) {
      const oldest = this.entries.keys().next().value;
      if (oldest === undefined) break;
      this.entries.delete(oldest);
    }
    if (!isSeries(key)) return;
    const series = [...this.entries.keys()].filter(isSeries);
    for (const oldest of series.slice(0, Math.max(0, series.length - this.seriesSize)))
      this.entries.delete(oldest);
  }

  delete(key: string) {
    this.entries.delete(key);
  }
}

const cache = new RecentCache(CACHE_SIZE, SERIES_SIZE);

/** For `<SWRConfig value={recordSWRConfig}>` around the app. */
export const recordSWRConfig = { provider: () => cache };

/** An SWR read as Loaded. */
export function toLoaded<T>({ data, error }: { data?: T; error?: unknown }): Loaded<T> {
  if (data !== undefined) return { status: "ready", data };
  if (error !== undefined && !(error instanceof Dropped))
    return { status: "error", error: error instanceof Error ? error.message : String(error) };
  return { status: "loading" };
}

/** The cache key of `name` read for `args` in `handle`; null skips. */
export function recordKey(
  name: string,
  handle: RecordHandle | null,
  args: readonly unknown[] | null,
): unknown[] | null {
  return handle === null || args === null
    ? null
    : ["record", name, handle.project, handle.revision, ...args];
}

/**
 * Runs `read` in `handle`, and once more under the current load if `handle`'s
 * load was aborted and the same project and store were loaded again: SWR
 * hands a read to every later reader of its key, including one of that
 * later load.
 */
async function rereadIfReloaded<T>(
  handle: RecordHandle,
  read: (handle: RecordHandle) => Promise<T>,
): Promise<T> {
  try {
    return await read(handle);
  } catch (error) {
    const live = useProjectStore.getState().record?.handle;
    const resumable =
      handle.signal?.aborted &&
      live !== undefined &&
      live.project === handle.project &&
      live.store === handle.store &&
      !live.signal?.aborted;
    if (!resumable) throw error;
    return read(handle.withSignal(live.signal));
  }
}

/**
 * Something read in `handle`, cached under its project and revision. `args`
 * says which; null for either skips. Not refreshed on focus or reconnect,
 * and not retried on error, unless `options` says otherwise.
 *
 * A `queued` read waits its turn behind the other queued reads (the session
 * answers one at a time), and is dropped if no mounted reader wants it by then
 * (see read-queue.ts): `error` is then left undefined, and the read starts
 * again if a reader comes back to it.
 *
 * A `persisted` read is also kept in the browser, under the project, store and revision of `handle`
 * and the read's name and `args`, and answered from there before it is queued (see
 * persisted-results.ts). Only for what a solved result's registration answers.
 */
export function useRecordData<T>(
  name: string,
  handle: RecordHandle | null,
  args: readonly unknown[] | null,
  read: (handle: RecordHandle) => Promise<T>,
  options?: SWRConfiguration,
  queueWeight: number | null = null,
  persisted = false,
): SWRResponse<T> {
  const key = recordKey(name, handle, args);
  const serialized = queueWeight !== null && key !== null ? unstable_serialize(key) : null;
  const response = useSWR(
    key,
    () => {
      const run = () =>
        serialized === null
          ? rereadIfReloaded(handle!, read)
          : queued(serialized, () => rereadIfReloaded(handle!, read), queueWeight!);
      return persisted ? persistedRead(`${handle!.store}\n${unstable_serialize(key)}`, run) : run();
    },
    {
      revalidateOnFocus: false,
      revalidateOnReconnect: false,
      shouldRetryOnError: false,
      ...options,
    },
  );
  useEffect(() => (serialized === null ? undefined : want(serialized)), [serialized]);
  const isDropped = response.error instanceof Dropped;
  const { mutate } = response;
  useEffect(() => {
    if (isDropped) void mutate();
  }, [isDropped, mutate]);
  return isDropped ? { ...response, error: undefined } : response;
}

// The Build tab: reads of the shown revision.

/** The handle a read ran in stopped being shown: not an error, the read is dropped. */
class ShownMoved extends Error {
  constructor() {
    super("The shown scenario changed");
  }
}

/**
 * Whether `handle` reads the shown revision, with no switch to another
 * scenario under way. Compared by value as the cache key is: SWR hands a
 * read that is still running to a later handle object of the same revision.
 */
function isShown(handle: RecordHandle): boolean {
  const { record, switchingScenario } = useProjectStore.getState();
  return !switchingScenario && record !== null && record.handle.sameRevision(handle);
}

/** `read`, run in `handle`, or ShownMoved if the handle isn't (or stops being) shown. */
async function inShown<T>(
  handle: RecordHandle,
  read: (handle: RecordHandle) => Promise<T>,
): Promise<T> {
  if (!isShown(handle)) throw new ShownMoved();
  const value = await read(handle).catch((error: unknown) => {
    throw isShown(handle) ? error : new ShownMoved();
  });
  if (!isShown(handle)) throw new ShownMoved();
  return value;
}

/**
 * The shown revision's handle, and whether it's a result (cached for good).
 * No handle while a switch is under way.
 */
export function useShownHandle(): { handle: RecordHandle | null; isResult: boolean } {
  const handle = useProjectStore((s) =>
    s.switchingScenario || !s.record ? null : s.record.handle,
  );
  const isResult = useProjectStore((s) =>
    isRunResult(s.record?.info.revisions.find((r) => r.name === s.record?.scenario)),
  );
  return { handle, isResult };
}

export type ShownData<T> = (
  | { status: "loading" }
  | { status: "ready"; data: T }
  | { status: "error"; error: string; retry: () => void }
) & {
  /** The data shown is another scenario's, or being refreshed: newer is on its way. */
  refreshing: boolean;
};

/**
 * Something read from the shown scenario or result. `args` says which
 * (an entity, an attribute, …); null skips. While another scenario loads,
 * the last one's data for the same `args` stays, marked `refreshing`, rather
 * than a placeholder; data for other `args` never stands in.
 */
export function useShownData<T>(
  name: string,
  args: readonly unknown[] | null,
  read: (handle: RecordHandle) => Promise<T>,
  options?: { keepPreviousData: boolean },
): ShownData<T> {
  const { handle, isResult } = useShownHandle();
  const which = args === null ? null : unstable_serialize([name, ...args]);
  const { data, error, isValidating, isLoading, mutate } = useRecordData(
    `shown-${name}`,
    handle,
    args,
    async (shown) => ({ which, value: await inShown(shown, read) }),
    { keepPreviousData: options?.keepPreviousData ?? true, revalidateIfStale: !isResult },
  );
  if (which === null) return { status: "loading", refreshing: false };
  // Kept from an earlier key: only the same `args` in another scenario.
  const kept = data !== undefined && data.which === which ? data : undefined;
  // A switch, or a read dropped by one, isn't the reader's error.
  if (kept === undefined || options?.keepPreviousData === false) {
    const failure = toLoaded<T>({ error: error instanceof ShownMoved ? undefined : error });
    if (failure.status === "error")
      return { ...failure, refreshing: false, retry: () => void mutate() };
  }
  if (kept === undefined) return { status: "loading", refreshing: false };
  return {
    status: "ready",
    data: kept.value,
    refreshing: handle === null || isLoading || isValidating,
  };
}

/**
 * For code that loads imperatively (the tree's folders): what's cached for
 * `args` in `handle`, if anything, and a read that caches what it finds.
 * The read rejects with `isDropped` true when the handle stopped being shown.
 */
export function readShown<T>(
  name: string,
  handle: RecordHandle,
  args: readonly unknown[],
  read: (handle: RecordHandle) => Promise<T>,
): { cached: T | undefined; read: () => Promise<T> } {
  const key = unstable_serialize(recordKey(`read-${name}`, handle, args));
  const cached = cache.get(key)?.data as T | undefined;
  return {
    cached,
    read: () =>
      inShown(handle, (shown) => rereadIfReloaded(shown, read)).then((value) => {
        cache.set(key, { data: value });
        return value;
      }),
  };
}

export function isDropped(error: unknown): boolean {
  return error instanceof ShownMoved;
}
