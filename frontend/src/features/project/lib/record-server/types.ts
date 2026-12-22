// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import type { SolveAggregation } from "../solve-aggregation";

// The record as the app sees it: datarecord's manifest, and the rows the
// server's `manta` views return (server/app/manta_views.py).

export interface AttributeSpec {
  default: unknown;
  // e.g. { 'entity.ctype': { Load: -1 } }: a default per category label.
  default_by: Record<string, Record<string, unknown>>;
  unit: string | null;
  description: string;
  dtype?: string;
  // Set instead of dtype when the value is a label of that dim.
  one_of?: string;
  dims: string[];
  breakpoints?: boolean;
}

export interface DimensionSpec {
  dtype: string;
  unit: string | null;
  description: string;
}

export interface Manifest {
  id: string;
  version: number;
  dimensions: Record<string, DimensionSpec>;
  attributes: Record<string, AttributeSpec>;
  // Per dim: its property columns, specified like attributes.
  properties: Record<string, Record<string, AttributeSpec>>;
  meta: Record<string, unknown>;
}

// A revision's schema: its manifest without the id the app gives it.
export type RecordSchema = Omit<Manifest, "id">;

// A store's named revision: a scenario (the base case, or edits to one) or a
// run result (a solve of its parent).
export interface Revision {
  name: string;
  id: string;
  parent: string | null;
  kind: "scenario" | "result";
  label: string;
  description: string;
  // Whether it is registered in the session: a run result is registered when
  // first shown.
  open: boolean;
  // A run result's result attributes: those it adds to its scenario's.
  results: string[];
  aggregation: SolveAggregation | null;
}

// One attribute a scenario changes, over how many entities or buses.
export interface ScenarioChangeSummary {
  scenario: string;
  attribute: string;
  dim: string;
  subjects: number;
  seriesRows: number;
  ratio: number | null;
  /** The value of the only changed entity or bus, before and after (null for a series). */
  onlyBefore: string | null;
  onlyAfter: string | null;
  /** How many different values the changed ones end at. */
  afters: number;
  /** The smallest and the largest `after − before` of a number, and of the ratio. */
  shiftMin: number | null;
  shiftMax: number | null;
  ratioMin: number | null;
  ratioMax: number | null;
  /** The dimensions a changed one varied along before, where one value now stands for all. */
  beforeVaries: string[];
}

// One entity's (or bus's) changed value; a series change has no before or
// after, only how many rows changed and their median ratio.
export interface ScenarioChange {
  dim: string;
  label: string;
  bus: string | null;
  before: string | null;
  after: string | null;
  seriesRows: number;
  ratio: number | null;
  /** The dimensions `before` varied along, where `after` is one value for all their labels. */
  beforeVaries: string[];
  ctype: string | null;
  carrier: string | null;
  location: string | null;
}

// A changed value as the drawers and the entity table mark it.
export type ScenarioChangeValue = Pick<
  ScenarioChange,
  "before" | "after" | "seriesRows" | "ratio" | "beforeVaries"
>;

// An open record: what the app needs to query it.
export interface RecordInfo {
  id: string;
  label: string;
  description: string;
  // The scenario shown when none is chosen: the base case.
  defaultScenario: string;
  revisions: Revision[];
  // Each revision's parent revision (its uuid), for finding where two diverged.
  lineage: Record<string, string | null>;
  // Schema → view names of a registered revision.
  views: Record<string, string[]>;
  manifest: Manifest;
}

export interface Carrier {
  carrier: string;
  color: string | null;
  niceName: string | null;
}

export interface EntityCount {
  ctype: string;
  // Null for ctypes without carriers (Shape, Transformer).
  carrier: string | null;
  entities: number;
}

// A real place: buses of every carrier at one site, named after its AC bus.
export interface Location {
  location: string;
  x: number;
  y: number;
  buses: number;
  carriers: string[];
}

export interface LocationZone {
  level: string;
  location: string;
  zone: string;
}

export interface EntityListItem {
  entity: string;
  // Where it is: its bus's location, a branch's input location, or a Shape's.
  location: string | null;
  // A branch's output locations.
  outputs: string[];
}

// An entity with its type and carrier, for a level page's title and breadcrumb.
export interface EntityPlace extends EntityListItem {
  ctype: string;
  carrier: string | null;
}

export interface EntityConnection {
  bus: string;
  port: number;
  location: string;
  busCarrier: string;
}

export interface EntityAttribute {
  name: string;
  spec: AttributeSpec;
  // Set for attributes over `connection`: the output bus the value is for.
  bus: string | null;
  // The stored constant (as text), or the manifest default when isDefault.
  value: string | null;
  isDefault: boolean;
  // Whether it varies by snapshot.
  isSeries: boolean;
}

export interface EntityDetail {
  entity: string;
  properties: Record<string, unknown>;
  connections: EntityConnection[];
  attributes: EntityAttribute[];
}

export interface LabelDetail {
  dim: string;
  label: string;
  properties: Record<string, unknown>;
  attributes: EntityAttribute[];
}
