// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { sqlName, sqlString } from "../project/lib/record-server/client";
import type { RecordHandle } from "../project/lib/record-server/handle";

/** A label of a dimension, as a run sends it: a whole number, or text. */
export type Label = string | number;

/** The labels of a dimension; none if the record lacks it or the run cannot take its type. */
export type CoordinateLabels = { labels: Label[]; unpickableType: string | null };

const PICKABLE_TYPE = /^(BIGINT|VARCHAR|TIMESTAMP|ENUM\(.*\))$/s;

function labelTypeSql(dim: string, handle: RecordHandle): string {
  return `SELECT typeof(${sqlName(dim)})::VARCHAR AS type FROM ${handle.name(`dimensions.${dim}`)} LIMIT 1`;
}

function labelsSql(dim: string, type: string, handle: RecordHandle): string {
  const column = sqlName(dim);
  const label =
    type === "TIMESTAMP" ? `strftime(${column}, ${sqlString("%Y-%m-%dT%H:%M:%S")})` : column;
  return (
    `SELECT DISTINCT ${label} AS label ` +
    `FROM ${handle.name(`dimensions.${dim}`)} WHERE ${column} IS NOT NULL ORDER BY 1`
  );
}

/** A label read from the record, as a run sends it: a whole number, or text. */
export function toLabel(value: unknown): Label {
  if ((typeof value === "number" && Number.isInteger(value)) || typeof value === "string") {
    return value;
  }
  throw new Error(
    `A label of the data record is ${String(value)}, neither a whole number nor text.`,
  );
}

/** The label whose text `value` is, as drafts and runs stored a coordinate; else `value`. */
export function matchLabel(value: unknown, labels: Label[]): unknown {
  if (typeof value !== "string") return value;
  return labels.find((label) => String(label) === value) ?? value;
}

/** `picked` in the order of `options`, after the values that are none of them. */
export function inOptionOrder(picked: Label[], options: Label[]): Label[] {
  return [
    ...picked.filter((item) => !options.includes(item)),
    ...options.filter((option) => picked.includes(option)),
  ];
}

/** The labels of `dim` in the revision `handle` reads, in order. */
export async function loadCoordinateLabels(
  handle: RecordHandle,
  dim: string,
): Promise<CoordinateLabels> {
  const registration = await handle.register();
  const none: CoordinateLabels = { labels: [], unpickableType: null };
  if (!(registration.views.dimensions ?? []).includes(dim)) return none;
  const [row] = await handle.serverQuery<{ type: string }>(labelTypeSql(dim, handle));
  if (row === undefined) return none;
  if (!PICKABLE_TYPE.test(row.type)) return { labels: [], unpickableType: row.type };
  const labels = await handle.serverQuery<{ label: unknown }>(labelsSql(dim, row.type, handle));
  return { labels: labels.map((row) => toLabel(row.label)), unpickableType: null };
}
