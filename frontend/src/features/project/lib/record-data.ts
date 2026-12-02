// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import useSWR, { unstable_serialize, type Cache, type State } from "swr";
import useSWRImmutable from "swr/immutable";
import type { RecordScope } from "./record-server/scope";
import { isRunResult } from "./record-scenarios";
import { useProjectStore } from "../store/project-store";

// Reads from the datarecord session, cached through SWR, for every tab: one cache
// (`<SWRConfig value={recordSWRConfig}>` at the app's root) of the most
// recently used entries.
// - A result never changes once solved, so what's read from its registration
//   is cached for good: going back to a page or an item asks the server nothing.
// - Inputs come from a scenario, which may be edited one day: the cached
//   copy shows at once and is quietly refreshed when asked for again.
// Every key names its project and prefix (or record and scenario), so nothing
// is shared by mistake.
//
// The Inspect tab names prefixes itself (useResultData, useInputData). The
// Build tab's queries read the shown scenario through the record's scope:
// useShownData and readShown hand it to the read, key by its project and
// prefix, and drop a read whose scope stopped being shown (a scenario switch
// starting, another record loading), rather than file it under the wrong one.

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

function loaded<T>(data: T | undefined, error: unknown): Loaded<T> {
  if (data !== undefined) return { status: "ready", data };
  if (error !== undefined)
    return { status: "error", error: error instanceof Error ? error.message : String(error) };
  return { status: "loading" };
}

/**
 * Something read from a result's registration: cached for good. `name` says
 * what it is and `key` which (its prefix first); null skips.
 */
export function useResultData<T>(
  name: string,
  key: string | null,
  load: () => Promise<T>,
): Loaded<T> {
  const { data, error } = useSWRImmutable(
    key === null ? null : ["result", name, key],
    () => load(),
    { shouldRetryOnError: false },
  );
  return loaded(data, error);
}

/**
 * Something read from the shown scenario's inputs: the cached copy at once,
 * refreshed in the background when a page asks again. `key` names the record
 * and scenario; null skips.
 */
export function useInputData<T>(
  name: string,
  key: string | null,
  load: () => Promise<T>,
): Loaded<T> {
  const { data, error } = useSWR(key === null ? null : ["input", name, key], () => load(), {
    revalidateOnFocus: false,
    revalidateOnReconnect: false,
    shouldRetryOnError: false,
  });
  return loaded(data, error);
}

// The Build tab: reads of the shown revision.

/** The scope a read ran in stopped being shown: not an error, the read is dropped. */
class ScopeMoved extends Error {
  constructor() {
    super("The shown scenario changed");
  }
}

/** Whether `scope` is the shown record's, with no switch to another scenario under way. */
function isShown(scope: RecordScope): boolean {
  const { record, switchingScenario } = useProjectStore.getState();
  return !switchingScenario && record?.scope === scope;
}

/** `load`, run in `scope`, or ScopeMoved if the scope isn't (or stops being) shown. */
async function inScope<T>(
  scope: RecordScope,
  load: (scope: RecordScope) => Promise<T>,
): Promise<T> {
  if (!isShown(scope)) throw new ScopeMoved();
  const value = await load(scope).catch((error: unknown) => {
    throw isShown(scope) ? error : new ScopeMoved();
  });
  if (!isShown(scope)) throw new ScopeMoved();
  return value;
}

/**
 * The shown revision's scope, and whether it's a result (cached for good).
 * No scope while a switch is under way.
 */
export function useShownScope(): { scope: RecordScope | null; isResult: boolean } {
  const scope = useProjectStore((s) => (s.switchingScenario || !s.record ? null : s.record.scope));
  const isResult = useProjectStore((s) =>
    isRunResult(s.record?.info.revisions.find((r) => r.name === s.record?.scenario)),
  );
  return { scope, isResult };
}

export type ShownData<T> = Loaded<T> & {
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
  load: (scope: RecordScope) => Promise<T>,
): ShownData<T> {
  const { scope, isResult } = useShownScope();
  const which = args === null ? null : unstable_serialize([name, ...args]);
  const key =
    which === null || scope === null
      ? null
      : ["shown", name, scope.project, scope.prefix, ...args!];
  const { data, error, isValidating, isLoading } = useSWR(
    key,
    async () => ({ which, value: await inScope(scope!, load) }),
    {
      keepPreviousData: true,
      revalidateIfStale: !isResult,
      revalidateOnFocus: false,
      revalidateOnReconnect: false,
      shouldRetryOnError: false,
    },
  );
  if (which === null) return { status: "loading", refreshing: false };
  // Kept from an earlier key: only the same `args` in another scenario.
  const kept = data !== undefined && data.which === which ? data : undefined;
  // A switch, or a read dropped by one, isn't the reader's error.
  if (kept === undefined && error !== undefined && !(error instanceof ScopeMoved)) {
    return {
      status: "error",
      error: error instanceof Error ? error.message : String(error),
      refreshing: false,
    };
  }
  if (kept === undefined) return { status: "loading", refreshing: false };
  return {
    status: "ready",
    data: kept.value,
    refreshing: key === null || isLoading || isValidating,
  };
}

/**
 * For code that loads imperatively (the tree's folders): what's cached for
 * `args` in `scope`, if anything, and a read that caches what it finds.
 * The read rejects with `isDropped` true when the scope stopped being shown.
 */
export function readShown<T>(
  name: string,
  scope: RecordScope,
  args: readonly unknown[],
  load: (scope: RecordScope) => Promise<T>,
): { cached: T | undefined; read: () => Promise<T> } {
  const key = unstable_serialize(["shown-read", name, scope.project, scope.prefix, ...args]);
  const cached = cache.get(key)?.data as T | undefined;
  return {
    cached,
    read: () =>
      inScope(scope, load).then((value) => {
        cache.set(key, { data: value });
        return value;
      }),
  };
}

export function isDropped(error: unknown): boolean {
  return error instanceof ScopeMoved;
}
