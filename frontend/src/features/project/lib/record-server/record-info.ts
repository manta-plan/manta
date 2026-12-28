// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { pickStore } from "../default-store";
import { listRevisions, listStores } from "./api";
import type { StoreReference, StoreRevisions, StoreSummary } from "./api";
import type { DiffPair } from "./handle";
import { registerView } from "./registrations";
import { solveAggregation } from "../solve-aggregation";
import type { Manifest, RecordInfo, Revision } from "./types";

// A project's store as the app sees it: the store's references as scenarios
// and run results, and the manifest and views of its default scenario.

// A reference's base: the one it names, else the reference of its nearest named ancestor
// revision, as stores written before references had a base.
export function baseOf(
  reference: StoreReference,
  references: StoreReference[],
  lineage: Record<string, string | null>,
): string | null {
  if (reference.base) return reference.base;
  const named = new Map(references.map((item) => [item.revision, item.name]));
  for (let id = lineage[reference.revision]; id; id = lineage[id]) {
    const name = named.get(id);
    if (name) return name;
  }
  return null;
}

// The root scenario: the one scenario without a base, the default one and
// the one a run starts from.
export function rootOf(
  references: StoreReference[],
  lineage: Record<string, string | null>,
): StoreReference {
  const roots = references.filter(
    (reference) => reference.kind === "scenario" && baseOf(reference, references, lineage) === null,
  );
  if (roots.length !== 1)
    throw new Error(
      `The store needs exactly one scenario without a base, its root, but has ${roots.length}` +
        (roots.length ? `: ${roots.map((root) => root.name).join(", ")}.` : "."),
    );
  return roots[0];
}

function revisionsOf(
  { references, revisions }: StoreRevisions,
  lineage: Record<string, string | null>,
  root: string,
): Revision[] {
  const rank = (reference: StoreReference) =>
    reference.name === root ? 0 : reference.kind === "scenario" ? 1 : 2;
  const metaOf = new Map(revisions.map((revision) => [revision.id, revision.meta]));
  const revisionOf = new Map(references.map((reference) => [reference.name, reference.revision]));
  return references
    .filter((reference) => reference.kind === "scenario" || reference.kind === "result")
    .toSorted((a, b) => rank(a) - rank(b))
    .map((reference) => {
      const parent = baseOf(reference, references, lineage);
      const base = parent === null ? null : (revisionOf.get(parent) ?? null);
      return {
        name: reference.name,
        id: reference.revision,
        parent,
        kind: reference.kind as Revision["kind"],
        label: reference.label,
        description: reference.description ?? "",
        open: false,
        results: [],
        aggregation:
          reference.kind === "result"
            ? solveAggregation(reference.revision, base, lineage, metaOf)
            : null,
      };
    });
}

export function lineageOf({ revisions }: StoreRevisions): Record<string, string | null> {
  return Object.fromEntries(revisions.map((revision) => [revision.id, revision.parent]));
}

export async function loadRecordInfo(
  project: string,
  summary: StoreSummary,
  signal: AbortSignal,
): Promise<RecordInfo> {
  const store = summary.name;
  const found = await listRevisions(project, store);
  signal.throwIfAborted();
  const lineage = lineageOf(found);
  const defaultScenario = rootOf(found.references, lineage).name;
  const revisions = revisionsOf(found, lineage, defaultScenario);
  const root = revisions.find((revision) => revision.name === defaultScenario)!;
  // The default scenario is registered to learn the schema, the views and the
  // manifest the app reads.
  const registration = await registerView(project, store, root.id);
  return {
    id: store,
    label: summary.label,
    description: summary.description ?? "",
    defaultScenario,
    revisions: revisions.map((revision) => ({ ...revision, open: revision === root })),
    lineage,
    views: registration.views,
    // The layer's manifest repeats the schema the app reads under `schema`.
    manifest: withCurrencyUnits({ id: root.id, ...registration.manifest.schema }),
  };
}

/**
 * The manifest with the word `currency` in its units (PyPSA's `currency/MWh` and the like)
 * replaced by €, so every table, chart and dialog shows `€/MWh`. € because all example models are
 * in EUR, until datarecords carry the currency per attribute unit.
 */
export function withCurrencyUnits(manifest: Manifest): Manifest {
  const unit = (text: string | null) => text?.replace(/\bcurrency\b/g, "€") ?? null;
  const specs = <T extends { unit: string | null }>(byName: Record<string, T> | undefined) =>
    byName &&
    Object.fromEntries(
      Object.entries(byName).map(([name, spec]) => [name, { ...spec, unit: unit(spec.unit) }]),
    );
  return {
    ...manifest,
    dimensions: specs(manifest.dimensions),
    attributes: specs(manifest.attributes),
    properties:
      manifest.properties &&
      Object.fromEntries(
        Object.entries(manifest.properties).map(([dim, byName]) => [dim, specs(byName)]),
      ),
  } as Manifest;
}

/**
 * A project's store as the app sees it, with its default scenario registered: the one `store`
 * names, else the one pickStore chooses. The home page runs it to prepare a project before it is
 * opened, and the registration is shared with the load that follows.
 */
export async function loadProjectRecordInfo(
  project: string,
  store: string | null,
  signal: AbortSignal,
): Promise<RecordInfo> {
  const stores = await listStores(project);
  signal.throwIfAborted();
  // A store the project no longer has (a name from before stores were copied into projects) is
  // replaced like an unnamed one: see pickStore.
  const name = pickStore(stores, store);
  const summary = stores.find((item) => item.name === name);
  if (!summary) throw new Error("The project has no data store.");
  return loadRecordInfo(project, summary, signal);
}

/**
 * The record with the scenarios and run results the store has gained since it was loaded, and the
 * scenarios whose reference moved to a new revision, or the same record when there are none.
 * What is already open stays open, except a revision that was replaced.
 */
export async function withNewRevisions(project: string, info: RecordInfo): Promise<RecordInfo> {
  const found = await listRevisions(project, info.id);
  const current = new Map(info.revisions.map((revision) => [revision.name, revision]));
  const lineage = lineageOf(found);
  const revisions = revisionsOf(found, lineage, info.defaultScenario).map((revision) => {
    const known = current.get(revision.name);
    if (known?.id !== revision.id || known.kind !== revision.kind) return revision;
    if (known.label === revision.label && known.parent === revision.parent) return known;
    return { ...revision, open: known.open, results: known.results };
  });
  if (revisions.every((item) => current.get(item.name) === item)) return info;
  return { ...info, lineage, revisions };
}

// The newest revision a revision and `other` share: where a scenario left the
// scenario it was made from.
export function forkPoint(
  lineage: Record<string, string | null>,
  revision: string,
  other: string,
): string | null {
  const known = new Set<string>();
  for (let id: string | null | undefined = other; id; id = lineage[id]) known.add(id);
  for (let id: string | null | undefined = revision; id; id = lineage[id]) {
    if (known.has(id)) return id;
  }
  return null;
}

// What each scenario changed, by scenario name: the revisions of a diff of the
// scenario against its fork point with the scenario it was made from. The diff
// is registered when a read of it first needs it, by the RecordHandle.
export function scenarioDiffs(info: RecordInfo): ReadonlyMap<string, DiffPair> {
  const byName = new Map(info.revisions.map((revision) => [revision.name, revision]));
  const diffs: [string, DiffPair][] = [];
  for (const revision of info.revisions) {
    const parent = revision.kind === "scenario" && revision.parent && byName.get(revision.parent);
    if (!parent) continue;
    const before = forkPoint(info.lineage, revision.id, parent.id);
    if (before) diffs.push([revision.name, { after: revision.id, before }]);
  }
  return new Map(diffs);
}
