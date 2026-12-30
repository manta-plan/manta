// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useState,
  useSyncExternalStore,
} from "react";
import { isPlaceholderCondition, type CustomQuery, type QueryResult } from "./custom-query";
import { useCarrierRoles } from "./carrier-roles";
import { createFilterBatch, useInspectFilters, type InspectFilters } from "./inspect-filters";
import { resultSource, type QueryRequest, type ResultCatalogue } from "./result-source";
import type { InspectResult } from "../../project/lib/record-results";
import { loadColumnValues, loadBusCarriers, loadCountries } from "./column-values";
import { queryTableInfo, queryWeight, reproducingSql } from "./record-result-source";
import { BUILT_IN_QUERIES } from "./result-queries";
import { useRecordData } from "../../project/lib/record-data";
import type { RecordHandle } from "../../project/lib/record-server/handle";
import { recordResults } from "../../project/lib/record-results";
import { useProjectStore } from "../../project/store/project-store";
import { useIsElementNear } from "./element-visibility";

// How the Analyse tab reads result data: through SWR, in the app's one record
// cache (recordData.ts), like Build and Inspect. A solved result never
// changes, so whatever is read from its registration is cached for good, keyed
// by its revision: a duplicate element, a built-in and its copy, going back to a
// page or flipping back to an earlier filter ask the server nothing.

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Something read from one result's registration, cached for good under the
 * result's revision of the loaded record. `args` says which; null for either
 * skips. With `keepPrevious`, the last key's data stays while the next loads. The answer is also
 * kept in the browser for the next visit (see persisted-results.ts) unless `isPersisted` is false:
 * for what is not just the result's data, such as a read that reports how long it took.
 */
export function useResultRead<T>(
  name: string,
  result: InspectResult | null,
  args: readonly unknown[] | null,
  read: (handle: RecordHandle) => Promise<T>,
  keepPrevious = false,
  queueWeight: number | null = null,
  isPersisted = true,
) {
  const recordHandle = useProjectStore((s) => s.record?.handle ?? null);
  const handle = recordHandle && result ? recordHandle.withRevision(result.revision) : null;
  return useRecordData(
    `analyse-${name}`,
    handle,
    args,
    read,
    { revalidateIfStale: false, keepPreviousData: keepPrevious },
    queueWeight,
    isPersisted,
  );
}

// ------------------------------------------------------------ Catalogue

export type CatalogueState =
  | { status: "loading" }
  | { status: "error"; error: string; retry: () => void }
  | { status: "ready"; catalogue: ResultCatalogue };

const NO_PERIODS: string[] = [];
const TABLES = BUILT_IN_QUERIES.map(queryTableInfo);

/**
 * The catalogue: the results of the project's record (loaded for the whole
 * project, see recordSlice), its investment periods, and the computed tables
 * elements read. The page calls this once and provides it below.
 */
export function useLoadResultCatalogue(): CatalogueState {
  const recordInfo = useProjectStore((s) => s.record?.info ?? null);
  const recordStatus = useProjectStore((s) => s.recordStatus);
  const recordError = useProjectStore((s) => s.recordError);
  const reconnect = useProjectStore((s) => s.reconnect);
  const results = useMemo(() => (recordInfo ? recordResults(recordInfo) : null), [recordInfo]);
  // Every result has the same periods; the first one's are read.
  const first = results?.[0] ?? null;
  const periodsRead = useResultRead("periods", first, [], resultSource.loadPeriods);
  // A record without results has nothing to read periods from, and nothing to show.
  const periods = first ? periodsRead.data : NO_PERIODS;
  const catalogue = useMemo(
    () => (results && periods ? { results, periods, tables: TABLES } : null),
    [results, periods],
  );
  if (periodsRead.error !== undefined && !periodsRead.data)
    return {
      status: "error",
      error: errorMessage(periodsRead.error),
      retry: () => void periodsRead.mutate(),
    };
  if (recordStatus === "error")
    return {
      status: "error",
      error: recordError ?? "Can't reach the datarecord session.",
      retry: reconnect,
    };
  if (catalogue) return { status: "ready", catalogue };
  return { status: "loading" };
}

export const ResultCatalogueContext = createContext<ResultCatalogue | null>(null);
const ungrouped = createFilterBatch();

/** The loaded catalogue; only for components inside the Analyse page. */
export function useResultCatalogue(): ResultCatalogue {
  const catalogue = useContext(ResultCatalogueContext);
  if (!catalogue) throw new Error("useResultCatalogue needs a ResultCatalogueContext provider");
  return catalogue;
}

/** A result of the catalogue by id, if there is one. */
function useCatalogueResult(resultId: string | null): InspectResult | null {
  const catalogue = useContext(ResultCatalogueContext);
  return catalogue?.results.find((item) => item.id === resultId) ?? null;
}

/** The periods a result of the catalogue solved; null while they load (or if reading them failed). */
export function useSolvedPeriods(resultId: string | null): string[] | null {
  const result = useCatalogueResult(resultId);
  return useResultRead("solved-periods", result, [], resultSource.loadSolvedPeriods).data ?? null;
}

// ------------------------------------------------------------ Element queries

/** How far an element's data has got; a QueryState is one. */
export type LoadState =
  | { status: "loading" }
  | { status: "error"; error: string; retry: () => void }
  | { status: "ready"; isRefreshing: boolean };

export type QueryState =
  | { status: "loading" }
  | { status: "error"; error: string; retry: () => void }
  /** `isRefreshing`: these are the previous answer's values while a new one loads. */
  | { status: "ready"; data: QueryResult; isRefreshing: boolean };

/** Only the filters the query's placeholders read, so other filter changes don't re-ask. */
function followedFilters(request: QueryRequest): Partial<InspectFilters> {
  const placeholders = new Set(
    request.query.where.filter(isPlaceholderCondition).map((condition) => condition.placeholder),
  );
  return {
    ...(placeholders.has("buses")
      ? { buses: request.filters.buses, countries: request.filters.countries }
      : placeholders.has("countries")
        ? { countries: request.filters.countries }
        : {}),
    // Snapshot labels carry their period only while no single period is picked.
    ...(placeholders.has("period") || request.query.groupBy.includes("snapshot")
      ? { period: request.filters.period }
      : {}),
    ...(placeholders.has("carriers") ? { carriers: request.filters.carriers } : {}),
    ...(placeholders.has("time_range") ? { timeRange: request.filters.timeRange } : {}),
    ...(placeholders.has("week") ? { week: request.filters.week } : {}),
    ...(placeholders.has("month") ? { month: request.filters.month } : {}),
    ...(placeholders.has("bus_carriers") ? { busCarriers: request.filters.busCarriers } : {}),
  };
}

/**
 * The answer to one query of one result, under the page's filters. Pass null
 * for either to skip it, e.g. when nothing is being compared. The previous
 * answer stays on screen while a changed query loads. An element that is not
 * near the screen yet (see element-visibility.ts) waits, and shows as loading. `thinnedFor` asks for
 * fewer hours (see QueryRequest).
 */
export function useResultQuery(
  query: CustomQuery | null,
  resultId: string | null,
  thinnedFor?: QueryRequest["thinnedFor"],
): QueryState {
  const { filters, batch } = useInspectFilters();
  const result = useCatalogueResult(resultId);
  const roles = useCarrierRoles(useProjectStore((s) => s.record?.handle.project ?? null));
  const isNear = useIsElementNear();
  const request: QueryRequest | null =
    query && isNear ? { query, filters, roles, thinnedFor } : null;
  const args = request
    ? [
        JSON.stringify(request.query),
        JSON.stringify(followedFilters(request)),
        JSON.stringify(roles),
        ...(thinnedFor ? [`thinned ${thinnedFor}`] : []),
      ]
    : null;
  const { data, error, isLoading, mutate } = useResultRead(
    "query",
    result,
    args,
    (handle) => resultSource.runQuery(handle, request!),
    false,
    request ? queryWeight(request) : null,
  );
  const group = batch ?? ungrouped;
  const busy = useSyncExternalStore(group.subscribe, group.busy, group.busy);
  const loading = isLoading && error === undefined && args !== null && result !== null;
  const revision = result?.revision;
  const [published, setPublished] = useState({ batch, resultId, revision, data });
  const sameResult = published.resultId === resultId && published.revision === revision;
  const previous = sameResult && args && result ? published.data : undefined;
  useLayoutEffect(() => {
    if (batch && loading) return batch.start();
  }, [batch, loading]);
  useEffect(() => {
    if (loading || (previous && batch && (busy || batch.busy()))) return;
    const answer = error === undefined ? data : undefined;
    if (sameResult && published.batch === batch && published.data === answer) return;
    setPublished({ batch, resultId, revision, data: answer });
  }, [batch, busy, loading, resultId, revision, data, error, previous, sameResult, published]);
  const held =
    previous !== undefined && (loading || (batch !== undefined && published.batch !== batch));
  const shown = held ? previous : data;
  const isRefreshing = isLoading || shown !== data;
  return useMemo((): QueryState => {
    if (error !== undefined)
      return { status: "error", error: errorMessage(error), retry: () => void mutate() };
    if (shown) return { status: "ready", data: shown, isRefreshing };
    return { status: "loading" };
  }, [shown, error, isRefreshing, mutate]);
}

/** The full SQL one result's query runs under the page's filters; undefined while it loads. */
export function useReproducingSql(query: CustomQuery, resultId: string | null) {
  const { filters } = useInspectFilters();
  const result = useCatalogueResult(resultId);
  const roles = useCarrierRoles(useProjectStore((s) => s.record?.handle.project ?? null));
  const request: QueryRequest = { query, filters, roles };
  const { data, error } = useResultRead(
    "sql",
    result,
    [JSON.stringify(query), JSON.stringify(followedFilters(request)), JSON.stringify(roles)],
    (handle) => reproducingSql(handle, request),
  );
  return { sql: data, error: error === undefined ? null : errorMessage(error) };
}

// ------------------------------------------------------------ Column values

/**
 * A computed table column's labels in a result, for the builder's value
 * pickers, read when first asked; null while loading (or if it failed).
 */
export function useColumnValues(
  queryName: string,
  column: string | null,
  resultId: string | null,
): string[] | null {
  const catalogue = useContext(ResultCatalogueContext);
  const result =
    catalogue?.results.find((item) => item.id === resultId) ?? catalogue?.results[0] ?? null;
  const roles = useCarrierRoles(useProjectStore((s) => s.record?.handle.project ?? null));
  const isPeriod = column === "period";
  const { data } = useResultRead(
    "values",
    result,
    column && !isPeriod ? [queryName, column, JSON.stringify(roles)] : null,
    (handle) => loadColumnValues(handle, queryName, column!, roles),
  );
  return (isPeriod ? catalogue?.periods : data) ?? null;
}

// Both results' queries as one state: loading until both answer, failing if either does.
export function combineStates(primary: QueryState, compared: QueryState | null): LoadState {
  const states = compared ? [primary, compared] : [primary];
  const failed = states.find((state) => state.status === "error");
  if (failed)
    return {
      status: "error",
      error: failed.error,
      retry: () => states.forEach((state) => state.status === "error" && state.retry()),
    };
  if (states.some((state) => state.status === "loading")) return { status: "loading" };
  return {
    status: "ready",
    isRefreshing: states.some((state) => state.status === "ready" && state.isRefreshing),
  };
}

/** A list read from the record for a picker: loading, failed with a way to retry, or ready. */
export type ListState =
  | { status: "loading" }
  | { status: "error"; error: string; retry: () => void }
  | { status: "ready"; values: string[] };

function listState(read: {
  data: string[] | undefined;
  error: unknown;
  mutate: () => unknown;
}): ListState {
  if (read.data) return { status: "ready", values: read.data };
  if (read.error !== undefined)
    return {
      status: "error",
      error: errorMessage(read.error),
      retry: () => void read.mutate(),
    };
  return { status: "loading" };
}

/** The carriers of the record's buses in a result, read when first asked. */
export function useBusCarriers(resultId: string | null, enabled = true): ListState {
  const catalogue = useContext(ResultCatalogueContext);
  const result =
    catalogue?.results.find((item) => item.id === resultId) ?? catalogue?.results[0] ?? null;
  return listState(useResultRead("busCarriers", result, enabled ? [] : null, loadBusCarriers));
}

/** The countries of the record's buses in a result, read when first asked. */
export function useCountries(resultId: string | null, enabled = true): ListState {
  const catalogue = useContext(ResultCatalogueContext);
  const result =
    catalogue?.results.find((item) => item.id === resultId) ?? catalogue?.results[0] ?? null;
  return listState(useResultRead("countries", result, enabled ? [] : null, loadCountries));
}
