// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { ApiError, deleteRequest, getJson, postJson, putJson } from "../../../../api/manta";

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

const openedListeners = new Set<(project: string, generation: number) => void>();

/** Told of the generation every time a project's session is opened, however the open was asked for. */
export function onSessionOpened(
  listener: (project: string, generation: number) => void,
): () => void {
  openedListeners.add(listener);
  return () => openedListeners.delete(listener);
}

// Starts the session, restarts it, or reuses it: safe to call at any time. The
// one way a session is opened, so no restart goes unnoticed.
export async function openSession(project: string): Promise<OpenedSession> {
  const opened = await postJson<OpenedSession>(session(project), {});
  for (const listener of openedListeners) listener(project, opened.generation);
  return opened;
}

const isNoSession = (error: unknown) =>
  error instanceof ApiError && error.status === 409 && error.code === "no_session";

/**
 * Runs a call that needs the project's running session. The backend never starts
 * one for it: when it answers `no_session`, the session is opened and the call
 * repeated once, so a second `no_session` fails like any other error.
 */
async function withSession<T>(project: string, call: () => Promise<T>): Promise<T> {
  try {
    return await call();
  } catch (error) {
    if (!isNoSession(error)) throw error;
    await openSession(project);
    return call();
  }
}

export function putRegistration(
  project: string,
  name: string,
  request: RegistrationRequest,
): Promise<Registration> {
  return withSession(project, () =>
    putJson<Registration>(`${session(project)}/registrations/${name}`, request),
  );
}

export function getRegistration(project: string, name: string): Promise<Registration> {
  return withSession(project, () =>
    getJson<Registration>(`${session(project)}/registrations/${name}`),
  );
}

export function deleteRegistration(project: string, name: string): Promise<void> {
  return withSession(project, () => deleteRequest(`${session(project)}/registrations/${name}`));
}
