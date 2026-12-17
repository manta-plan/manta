// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { browserTable } from "../../project/lib/record-server/browser-tables";
import { browserQuery } from "../../project/lib/record-server/client";
import type { RecordHandle } from "../../project/lib/record-server/handle";

// A table of hourly series arrives as one row per series with its values as a list, which is small
// to send. The browser spreads it once into one row per time step and one column per series: adding
// up some series is then a sum of columns, with no join and no group to look up for each value.

/** The tables that `spread` makes in `schema`. */
const hourlyTable = (schema: string) => ({
  /** One row per time step: its `id`, and a column per series. */
  steps: `${schema}.steps`,
  /** One row per series: its labels, the `name` of its column, and whether it `has_gaps` there or `is_empty`. */
  series: `${schema}.series`,
});

interface ListedSeries {
  row: number;
  first: number;
  last: number;
  has_steps: boolean;
}

/** Spreads the lists of the table `rows` (see HOURLY), which it drops, into hourlyTable(schema). */
async function spread(schema: string): Promise<void> {
  const { steps, series } = hourlyTable(schema);
  const rows = `${schema}.rows`;
  const listed = await browserQuery<ListedSeries>(
    `SELECT rowid::INT AS row, first_step::INT AS first, coalesce(list_last(steps), first_step + len(hourly) - 1)::INT AS last,
       steps IS NOT NULL AS has_steps FROM ${rows}`,
  );
  const first = listed.length > 0 ? Math.min(...listed.map((one) => one.first)) : 0;
  const last = listed.length > 0 ? Math.max(...listed.map((one) => one.last)) : -1;
  const column = (one: ListedSeries) => `${schema}_${one.row}`;
  const following = listed.filter((one) => !one.has_steps);
  const scattered = listed.filter((one) => one.has_steps);
  const lists = following.map(
    (one) => `any_value(hourly) FILTER (rowid = ${one.row}) AS ${column(one)}`,
  );
  const aligned = following.map((one) => {
    const padding = one.first - first;
    const list = padding ? `list_resize([], ${padding}) || ${column(one)}` : column(one);
    return `unnest(${list}) AS ${column(one)}`;
  });
  const picked = scattered.map(
    (one) => `any_value(value) FILTER (series = ${one.row}) AS ${column(one)}`,
  );
  await browserQuery(`CREATE TABLE ${steps} AS
WITH following AS (
    SELECT ${[`unnest(range(${first}, ${last + 1})) AS id`, ...aligned].join(", ")}
    FROM (SELECT ${["count(*) AS series", ...lists].join(", ")} FROM ${rows})
), scattered AS (
    SELECT ${["id", ...picked].join(", ")}
    FROM (SELECT rowid AS series, unnest(steps) AS id, unnest(hourly) AS value FROM ${rows} WHERE steps IS NOT NULL)
    GROUP BY id
)
FROM following LEFT JOIN scattered USING (id)`);
  await browserQuery(`CREATE TABLE ${series} AS
SELECT measure, component, carrier, bus_carrier, virtual, '${schema}_' || rowid AS name,
    list_count(hourly) < (SELECT count(*) FROM ${steps}) AS has_gaps, list_count(hourly) = 0 AS is_empty
FROM ${rows}`);
  await browserQuery(`DROP TABLE ${rows}`);
}

/** The browser's hourly table of the rows of `sql`, an entry of HOURLY, for the handle's revision. */
export async function readHourlyTable(handle: RecordHandle, sql: string) {
  return hourlyTable(await browserTable(handle, sql, spread));
}
