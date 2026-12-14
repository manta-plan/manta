// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { BUILT_IN_ELEMENT_SPECS } from "./built-in-element-specs";
import { BUILT_IN_DASHBOARDS, type Dashboard } from "../data/dashboards";
import type { ElementSetItem } from "./element-sets";
import { BUILT_IN_QUERIES, type BuiltInQuery } from "./result-queries";

// The table registry's pages on Analyse: a computed table (`computed:supply`) or
// one of the result's raw tables (`raw:p_nom_opt`, an attribute view).

const COMPUTED = "computed:";
const RAW = "raw:";

export type DataPage =
  | { kind: "computed"; query: BuiltInQuery }
  | { kind: "raw"; attribute: string };

export function isDataPageId(pageId: string | null | undefined): pageId is string {
  return !!pageId && (pageId.startsWith(COMPUTED) || pageId.startsWith(RAW));
}

export const computedPageId = (name: string) => `${COMPUTED}${name}`;
export const rawPageId = (attribute: string) => `${RAW}${encodeURIComponent(attribute)}`;

/** The page an id names; null for an unknown computed table. */
export function dataPageOf(pageId: string | null | undefined): DataPage | null {
  if (!pageId) return null;
  if (pageId.startsWith(RAW))
    return { kind: "raw", attribute: decodeURIComponent(pageId.slice(RAW.length)) };
  if (!pageId.startsWith(COMPUTED)) return null;
  const query = BUILT_IN_QUERIES.find((item) => item.name === pageId.slice(COMPUTED.length));
  return query ? { kind: "computed", query } : null;
}

/** The computed tables that read a raw table (attributes.<name>). */
export function computedReading(attribute: string): BuiltInQuery[] {
  const pattern = new RegExp(
    `\\battributes\\.${attribute.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`,
  );
  return BUILT_IN_QUERIES.filter((query) => pattern.test(query.sql));
}

export interface TableUse {
  id: string;
  name: string;
  elements: number;
}

/** The dashboards whose elements read a computed table: built-in ones and the project's own. */
export function computedUses(name: string, dashboards: Dashboard[]): TableUse[] {
  const reads = (item: ElementSetItem) =>
    (item.kind === "custom" && item.query.table === name) ||
    (item.kind === "preset" && BUILT_IN_ELEMENT_SPECS[item.elementId]?.query.table === name);
  return [...BUILT_IN_DASHBOARDS, ...dashboards]
    .map((dashboard) => ({
      id: dashboard.id,
      name: dashboard.name,
      elements: dashboard.tabs.flatMap((tab) => tab.items).filter(reads).length,
    }))
    .filter((use) => use.elements > 0);
}
