// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { expect } from "vitest";
import type { RecordHandle } from "../../project/lib/record-server/handle";
import type { QueryResult } from "./custom-query";
import { duckdb } from "./fake-record";
import { recordResultSource, reproducingSql } from "./record-result-source";
import type { QueryRequest } from "./result-source";

export interface Labelled {
  x?: string;
  s?: string;
  value: number | null;
}

/** The values of an answer by their labels, without the labels that have none. */
export const valuesOf = ({ xLabels, series }: QueryResult, hasSeries: boolean) =>
  Object.fromEntries(
    series.flatMap(({ name, values }) =>
      values.flatMap((value, index) =>
        value === null ? [] : [[`${xLabels[index]}|${hasSeries ? name : ""}`, value]],
      ),
    ),
  );

/** Expects the answer to `request` to have the values of the SQL that Analyse shows for it, run in the session, and returns how many. */
export async function expectSessionAnswer(
  result: RecordHandle,
  request: QueryRequest,
): Promise<number> {
  const { groupBy } = request.query;
  const filters = JSON.stringify(request.filters);
  const rows = duckdb.run(await reproducingSql(result, request)) as Labelled[];
  const answer = await recordResultSource.runQuery(result, request);

  const values = valuesOf(answer, groupBy.length > 1);
  const expected = rows.flatMap(({ x, s, value }) =>
    value === null ? [] : [[`${x ?? ""}|${s ?? ""}`, value] as const],
  );
  expect(Object.keys(values).sort(), filters).toEqual(expected.map(([label]) => label).sort());
  if (groupBy.length > 0 && groupBy[0] !== "snapshot")
    expect(answer.xLabels.toSorted(), "a group without a value keeps its place").toEqual(
      [...new Set(rows.map(({ x }) => x ?? ""))].sort(),
    );
  for (const [label, value] of expected)
    if (Number.isFinite(value))
      expect(
        Math.abs(values[label] - value),
        `${label} is ${value}, to the three digits an answer has, under ${filters}`,
      ).toBeLessThanOrEqual(0.00501 * Math.abs(value));
    else expect(values[label], label).toBe(value);
  return rows.length;
}
