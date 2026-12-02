// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { createContext, useContext, useMemo } from "react";
import { isPlaceholderCondition, type CustomQuery, type QueryResult } from "./custom-query";
import { useInspectFilters, type InspectFilters } from "./inspect-filters";
import { resultSource, type QueryRequest, type ResultCatalogue } from "./result-source";
import type { InspectResult } from "../../project/lib/record-results";
import { loadColumnValues, queryTableInfo, resultHandle } from "./record-result-source";
import { BUILT_IN_QUERIES } from "./result-queries";
import { useRecordData } from "../../project/lib/record-data";
import type { RecordHandle } from "../../project/lib/record-server/handle";
import { recordResults } from "../../project/lib/record-results";
import { useProjectStore } from "../../project/store/project-store";

// How the Analyse tab reads result data: through SWR, in the app's one record
// cache (recordData.ts), like Build and Inspect. A solved result never
// changes, so whatever is read from its registration is cached for good, keyed
// by its revision: a duplicate widget, a built-in and its copy, going back to a
// page or flipping back to an earlier filter ask the server nothing.

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

/** The loaded record's handle on a result; null without either. */
export function useResultHandle(result: InspectResult | null): RecordHandle | null {
  const recordHandle = useProjectStore((s) => s.record?.handle ?? null);
  return useMemo(
    () => (recordHandle && result ? resultHandle(recordHandle, result) : null),
    [recordHandle, result],
  );
}

/**
 * Something read from one result's registration, cached for good under the
 * result's handle (see useResultHandle). `args` says which; null for either
 * skips. With `keepPrevious`, the last key's data stays while the next loads.
 */
export function useResultRead<T>(
  name: string,
  handle: RecordHandle | null,
  args: readonly unknown[] | null,
  load: (handle: RecordHandle) => Promise<T>,
  keepPrevious = false,
) {
  return useRecordData(`analyse-${name}`, handle, args, load, {
    revalidateIfStale: false,
    keepPreviousData: keepPrevious,
  });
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
 * widgets read. The page calls this once and provides it below.
 */
export function useLoadResultCatalogue(): CatalogueState {
  const recordInfo = useProjectStore((s) => s.record?.info ?? null);
  const recordStatus = useProjectStore((s) => s.recordStatus);
  const recordError = useProjectStore((s) => s.recordError);
  const reconnect = useProjectStore((s) => s.reconnect);
  const results = useMemo(() => (recordInfo ? recordResults(recordInfo) : null), [recordInfo]);
  // Every result has the same periods; the first one's are read.
  const first = results?.[0] ?? null;
  const periodsRead = useResultRead(
    "periods",
    useResultHandle(first),
    [],
    resultSource.loadPeriods,
  );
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

// ------------------------------------------------------------ Widget queries

/** How far a widget's data has got; a QueryState is one. */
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
    ...(placeholders.has("buses") ? { buses: request.filters.buses } : {}),
    // Snapshot labels carry their period only while no single period is picked.
    ...(placeholders.has("period") || request.query.groupBy.includes("snapshot")
      ? { period: request.filters.period }
      : {}),
    ...(placeholders.has("carriers") ? { carriers: request.filters.carriers } : {}),
  };
}

/**
 * The answer to one query of one result, under the page's filters. Pass null
 * for either to skip it, e.g. when nothing is being compared. The previous
 * answer stays on screen while a changed query loads.
 */
export function useResultQuery(query: CustomQuery | null, resultId: string | null): QueryState {
  const { filters } = useInspectFilters();
  const result = useCatalogueResult(resultId);
  const request: QueryRequest | null = query ? { query, filters } : null;
  const args = request
    ? [JSON.stringify(request.query), JSON.stringify(followedFilters(request))]
    : null;
  const { data, error, isLoading, mutate } = useResultRead(
    "query",
    useResultHandle(result),
    args,
    (handle) => resultSource.runQuery(handle, request!),
    true,
  );
  return useMemo((): QueryState => {
    // This request's failure comes first: `data` may be the previous query's, kept while this one loaded.
    if (error !== undefined)
      return { status: "error", error: errorMessage(error), retry: () => void mutate() };
    if (data) return { status: "ready", data, isRefreshing: isLoading };
    return { status: "loading" };
  }, [data, error, isLoading, mutate]);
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
  const { data } = useResultRead(
    "values",
    useResultHandle(result),
    column ? [queryName, column] : null,
    (handle) => loadColumnValues(handle, queryName, column!),
  );
  return data ?? null;
}
