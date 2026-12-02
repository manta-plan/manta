// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { deleteRequest, getJson, postJson, putJson } from "../../../../api/manta";

// The backend's datarecord routes (backend/src/manta/routes/v1): a project's
// stores, their revisions and references, and the project's datarecord session.

export interface StoreSummary {
  name: string;
  label: string;
  description: string | null;
}

export interface StoreRevision {
  id: string;
  parent: string | null;
  status: "claimed" | "committed";
  kind: string | null;
}

// A named pointer to one revision: a scenario, or a run result of its `base`.
export interface StoreReference {
  name: string;
  kind: string | null;
  revision: string;
  base: string | null;
  label: string;
  description: string | null;
}

export interface StoreRevisions {
  store: string;
  revisions: StoreRevision[];
  references: StoreReference[];
}

export interface OpenedSession {
  status: string;
  generation: number;
  quack: { uri: string; token: string };
  skipped_registrations: string[];
}

export interface Registration {
  name: string;
  // The SQL prefix of its views, `manta."<name>"`.
  prefix: string;
  kind: "view" | "diff";
  // Schema → view names (a diff has `diff: ["changes"]`).
  views: Record<string, string[]>;
  manifest: Record<string, unknown>;
}

export type RegistrationRequest =
  | { kind: "view"; store: string; revision: string; packs: string[] }
  | { kind: "diff"; store: string; after: string; before: string };

const session = (project: string) => `/v1/projects/${project}/datarecord-session`;

export async function listStores(project: string): Promise<StoreSummary[]> {
  return (await getJson<{ items: StoreSummary[] }>(`/v1/projects/${project}/datarecord-stores`))
    .items;
}

export function listRevisions(project: string, store: string): Promise<StoreRevisions> {
  return getJson<StoreRevisions>(
    `/v1/projects/${project}/datarecord-stores/${encodeURIComponent(store)}/datarecord-revisions`,
  );
}

// Starts the session, restarts it, or reuses it: safe to call at any time.
export function openSession(project: string): Promise<OpenedSession> {
  return postJson<OpenedSession>(session(project), {});
}

export function putRegistration(
  project: string,
  name: string,
  request: RegistrationRequest,
): Promise<Registration> {
  return putJson<Registration>(`${session(project)}/registrations/${name}`, request);
}

export function deleteRegistration(project: string, name: string): Promise<void> {
  return deleteRequest(`${session(project)}/registrations/${name}`);
}
