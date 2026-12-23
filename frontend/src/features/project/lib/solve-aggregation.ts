// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { isObject } from "../../../utils/jsonObject";

const MERGED_DIMS = ["bus", "entity", "snapshot"] as const;

// "manta" is the namespace of results written before the playbook packages dropped the name.
const META_NAMESPACES = ["playbook", "manta"] as const;

type MergedDim = (typeof MERGED_DIMS)[number];

export type SolveAggregation = Partial<Record<MergedDim, string[]>>;

export function metaAggregation(
  revision: string,
  meta: Record<string, unknown>,
): Partial<Record<MergedDim, string>> | null {
  const key = META_NAMESPACES.find((name) => meta[name] !== undefined);
  if (key === undefined) return null;
  const namespace = meta[key];
  if (!isObject(namespace))
    throw new Error(
      `Revision ${revision} records its ${key} metadata as ${JSON.stringify(namespace)}.`,
    );
  const value = namespace.aggregation;
  if (value === undefined) return null;
  if (!isObject(value))
    throw new Error(`Revision ${revision} records its aggregation as ${JSON.stringify(value)}.`);
  const merged: Partial<Record<MergedDim, string>> = {};
  for (const dim of MERGED_DIMS) {
    const setting = value[dim];
    if (setting === undefined) continue;
    if (typeof setting !== "string")
      throw new Error(
        `Revision ${revision} records ${JSON.stringify(setting)} as the aggregation of ${dim}.`,
      );
    merged[dim] = setting;
  }
  return merged;
}

export function solveAggregation(
  revision: string,
  base: string | null,
  lineage: Record<string, string | null>,
  metaOf: ReadonlyMap<string, Record<string, unknown>>,
): SolveAggregation | null {
  const found: SolveAggregation = {};
  for (let id: string | null = revision; id && id !== base; id = lineage[id] ?? null) {
    const meta = metaOf.get(id);
    if (!meta) throw new Error(`Missing revision ${id} in the history of result ${revision}.`);
    const merged = metaAggregation(id, meta);
    for (const dim of MERGED_DIMS) {
      const setting = merged?.[dim];
      if (setting === undefined) continue;
      const settings = found[dim] ?? [];
      if (!settings.includes(setting)) found[dim] = [setting, ...settings];
    }
  }
  return MERGED_DIMS.some((dim) => found[dim]) ? found : null;
}

const MERGED_BY: Record<MergedDim, string> = {
  bus: "buses by",
  entity: "assets by",
  snapshot: "snapshots by",
};

function listed(items: string[]): string {
  if (items.length < 3) return items.join(" and ");
  return `${items.slice(0, -1).join(", ")}, and ${items[items.length - 1]}`;
}

export function aggregationText(aggregation: SolveAggregation): string {
  const dims = MERGED_DIMS.filter((dim) => aggregation[dim]);
  const merges = dims.map(
    (dim) => `${MERGED_BY[dim]} ${listed(aggregation[dim]!.map((setting) => `\`${setting}\``))}`,
  );
  return (
    `This run grouped ${listed(merges)}.\n\n` +
    "Manta distributes the grouped results back to the original resolution using pre-set rules. Some values shown at the original resolution are therefore estimates."
  );
}
