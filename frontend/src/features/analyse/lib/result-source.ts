// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import type { Aggregate, CustomQuery, QueryResult } from "./custom-query";
import type { PeriodWeighting, ValueKind } from "./result-queries";
import type { InspectFilters } from "./inspect-filters";
import type { RecordHandle } from "../../project/lib/record-server/handle";
import type { InspectResult } from "../../project/lib/record-results";
import type { SnapshotSpans } from "../../level/snapshots";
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
  /** The columns that hold the record's snapshot fields (period, weather_year, …), in struct order. */
  fields: string[];
  kind: ValueKind;
  /** What a sum or average over periods weights each period by. */
  periodWeighting: PeriodWeighting;
  /** One of ours, rather than the project's. */
  builtIn: boolean;
  /** How a new element of this query aggregates `value`: amounts add up, prices and rates average. */
  defaultAggregate: Aggregate;
}

/** What there is to analyse: the record's results, its snapshot fields and their values, and the queries elements read. */
export interface ResultCatalogue {
  results: InspectResult[];
  snapshots: SnapshotSpans;
  tables: ResultTableInfo[];
}

export interface QueryRequest {
  query: CustomQuery;
  /** The page filters the query's placeholders fill in. */
  filters: InspectFilters;
}

export interface ResultSource {
  /** The record's snapshot fields and their combinations, from the handle of one of its results (every result shares them). */
  loadSnapshots(handle: RecordHandle): Promise<SnapshotSpans>;
  /** The request's answer in a result's handle; rejects with an Error whose message the element shows. */
  runQuery(handle: RecordHandle, request: QueryRequest): Promise<QueryResult>;
}

export const resultSource: ResultSource = recordResultSource;
