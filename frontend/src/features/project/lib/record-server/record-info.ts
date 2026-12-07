// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { listRevisions, listStores } from "./api";
import type { StoreReference, StoreRevisions } from "./api";
import { registerDiff, registerView, viewRegistrationName } from "./registrations";
import type { Manifest, RecordInfo, Revision } from "./types";

// A project's store as the app sees it: the store's references as scenarios
// and run results, and the manifest and views of its default scenario.

const BASE_NAME = "base";

// The reference of the root scenario: the one whose own base is none, by
// convention named `base`.
function defaultScenarioOf(references: StoreReference[]): string {
  const scenarios = references.filter((reference) => reference.kind === "scenario");
  const root = scenarios.find((reference) => reference.name === BASE_NAME) ?? scenarios[0];
  if (!root) throw new Error("The store has no scenario.");
  return root.name;
}

// The revision of the root scenario, the one a run starts from; undefined when
// there is none.
export function rootRevision(references: StoreReference[]): string | undefined {
  const scenarios = references.filter((reference) => reference.kind === "scenario");
  return (scenarios.find((reference) => reference.name === BASE_NAME) ?? scenarios[0])?.revision;
}

export function registrationPrefix(revision: string): string {
  return `manta."${viewRegistrationName(revision)}"`;
}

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

function revisionsOf(
  references: StoreReference[],
  lineage: Record<string, string | null>,
): Revision[] {
  const root = defaultScenarioOf(references);
  const rank = (reference: StoreReference) =>
    reference.name === root ? 0 : reference.kind === "scenario" ? 1 : 2;
  return references
    .filter((reference) => reference.kind === "scenario" || reference.kind === "result")
    .toSorted((a, b) => rank(a) - rank(b))
    .map((reference) => ({
      name: reference.name,
      id: reference.revision,
      parent: baseOf(reference, references, lineage),
      kind: reference.kind as Revision["kind"],
      label: reference.label,
      description: reference.description ?? "",
      catalog: registrationPrefix(reference.revision),
      open: false,
      results: [],
    }));
}

function lineageOf({ revisions }: StoreRevisions): Record<string, string | null> {
  return Object.fromEntries(revisions.map((revision) => [revision.id, revision.parent]));
}

export async function loadRecordInfo(project: string, store: string): Promise<RecordInfo> {
  const [stores, found] = await Promise.all([listStores(project), listRevisions(project, store)]);
  const summary = stores.find((item) => item.name === store);
  if (!summary) throw new Error(`The project has no store "${store}".`);
  const defaultScenario = defaultScenarioOf(found.references);
  const lineage = lineageOf(found);
  const revisions = revisionsOf(found.references, lineage);
  const root = revisions.find((revision) => revision.name === defaultScenario)!;
  // The default scenario is registered to learn the schema, the views and the
  // manifest the app reads.
  const registration = await registerView(store, root.id);
  return {
    id: store,
    label: summary.label,
    description: summary.description ?? "",
    defaultScenario,
    revisions: revisions.map((revision) => ({ ...revision, open: revision === root })),
    lineage,
    views: registration.views,
    // The layer's manifest repeats the schema the app reads under `schema`.
    manifest: {
      id: root.id,
      ...(registration.manifest.schema as object),
    } as unknown as Manifest,
  };
}

/**
 * The record with the scenarios and run results the store has gained since it was loaded, or
 * the same record when it has gained none. What is already open stays open.
 */
export async function withNewRevisions(project: string, info: RecordInfo): Promise<RecordInfo> {
  const found = await listRevisions(project, info.id);
  const known = new Set(info.revisions.map((revision) => revision.name));
  const lineage = lineageOf(found);
  const revisions = revisionsOf(found.references, lineage);
  if (revisions.every((revision) => known.has(revision.name))) return info;
  const current = new Map(info.revisions.map((revision) => [revision.name, revision]));
  return {
    ...info,
    lineage,
    revisions: revisions.map((revision) => current.get(revision.name) ?? revision),
  };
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

// What each scenario changed: a diff registration of the scenario against its
// fork point with the scenario it was made from, by scenario name.
const diffPrefixes = new Map<string, string>();

export function findDiffPrefix(scenario: string): string | undefined {
  return diffPrefixes.get(scenario);
}

export function diffPrefix(scenario: string): string {
  const prefix = findDiffPrefix(scenario);
  if (!prefix) throw new Error(`The changes of ${scenario} are not registered.`);
  return prefix;
}

export async function registerScenarioDiffs(info: RecordInfo): Promise<void> {
  diffPrefixes.clear();
  const byName = new Map(info.revisions.map((revision) => [revision.name, revision]));
  await Promise.all(
    info.revisions.map(async (revision) => {
      const parent = revision.kind === "scenario" && revision.parent && byName.get(revision.parent);
      if (!parent) return;
      const before = forkPoint(info.lineage, revision.id, parent.id);
      if (!before) return;
      const registration = await registerDiff(info.id, revision.id, before);
      diffPrefixes.set(revision.name, registration.prefix);
    }),
  );
}
