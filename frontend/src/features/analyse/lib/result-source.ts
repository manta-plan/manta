// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import type { Aggregate, CustomQuery, QueryResult } from "./custom-query";
import type { ValueKind } from "./result-queries";
import type { CarrierRoles } from "./carrier-roles";
import type { InspectFilters } from "./inspect-filters";
import type { RecordHandle } from "../../project/lib/record-server/handle";
import type { InspectResult } from "../../project/lib/record-results";
import { recordResultSource } from "./record-result-source";

// Where the Analyse page gets result data: the contract between the elements
// and what answers their queries, which is the record's solved revisions
// (recordResultSource.ts).

/** A query as the element builder sees it (see resultQueries.ts). */
export interface ResultTableInfo {
  /** The SQL name: FROM supply. */
  name: string;
  label: string;
  description: string;
  /** Unit of `value`. */
  unit: string;
  /** What `value` measures, for axis names: "Supply", "Price". */
  valueLabel: string;
  /** Dimension columns, in the order a query lists them; every query also has `value`. */
  columns: string[];
  kind: ValueKind;
  /** One of ours, rather than the project's. */
  builtIn: boolean;
  /** How a new element of this query aggregates `value`: amounts add up, prices and rates average. */
  defaultAggregate: Aggregate;
  /** The bus and country filters narrow its values, though it has no `bus` column. */
  followsPlacesInside?: boolean;
}

/** What there is to analyse: the record's results and periods, and the queries elements read. */
export interface ResultCatalogue {
  results: InspectResult[];
  periods: string[];
  tables: ResultTableInfo[];
}

export interface QueryRequest {
  query: CustomQuery;
  /** The page filters the query's placeholders fill in. */
  filters: InspectFilters;
  /** The carrier roles the request was keyed and is compiled under; absent, the project's current ones. */
  roles?: CarrierRoles;
  /** The chart to keep only the hours for that keep its shape. Read only where `canThin` says the query can be thinned. */
  thinnedFor?: "area" | "line";
}

export interface ResultSource {
  /** The record's investment periods, from the handle of one of its results (every result shares them). */
  loadPeriods(handle: RecordHandle): Promise<string[]>;
  /** The periods that one result solved, which can be fewer than the record's. */
  loadSolvedPeriods(handle: RecordHandle): Promise<string[]>;
  /** The request's answer in a result's handle; rejects with an Error whose message the element shows. */
  runQuery(handle: RecordHandle, request: QueryRequest): Promise<QueryResult>;
}

export const resultSource: ResultSource = recordResultSource;
