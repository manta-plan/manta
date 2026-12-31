// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import {
  ApiError,
  deleteRequest,
  getJson,
  postJson,
  postNdjson,
  putNdjson,
} from "../../../../api/manta";
import { TruncatedLineError } from "../../../../api/ndjson";
import { isObject } from "../../../../utils/jsonObject";
import type { StepSelection } from "../../../../utils/playbookTypes";
import { beginProgress, endProgress, updateProgress } from "./progress";
import type { ProgressCall } from "./progress";
import type { RecordSchema } from "./types";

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
  meta: Record<string, unknown>;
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

export interface NewReference {
  name: string;
  base: string;
  revision: string;
  label: string;
  description?: string;
}

/** A label of a dimension in `at`, or the labels of the one list an operation's `values` are aligned to. */
export type CommitLabel = string | number;

/** The one operation the session applies: `set` of an attribute at labels, to `value` or to `values` aligned to the one list in `at`. */
export interface SetOperation {
  op: "set";
  name: string;
  at: Record<string, CommitLabel | CommitLabel[]>;
  value?: number;
  values?: number[];
}

export interface Changeset {
  format: 1;
  operations: SetOperation[];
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

/** A revision's registration, whose manifest carries the full schema the revision was written under. */
export interface ViewRegistration extends Registration {
  kind: "view";
  manifest: { schema: RecordSchema };
}

export type RegistrationRequest =
  | { kind: "view"; store: string; revision: string; packs: string[] }
  | { kind: "diff"; store: string; after: string; before: string };

const session = (project: string) => `/v1/projects/${project}/datarecord-session`;

const storeOf = (project: string, store: string) =>
  `/v1/projects/${project}/datarecord-stores/${encodeURIComponent(store)}`;

const referencesOf = (project: string, store: string) =>
  `${storeOf(project, store)}/datarecord-references`;

export async function listStores(project: string): Promise<StoreSummary[]> {
  return (await getJson<{ items: StoreSummary[] }>(`/v1/projects/${project}/datarecord-stores`))
    .items;
}

export function getResultSelection(project: string, store: string, revision: string) {
  return getJson<{ selection: StepSelection | null }>(
    `${storeOf(project, store)}/datarecord-revisions/${encodeURIComponent(revision)}/selection`,
  );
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

const openings = new Map<string, Promise<OpenedSession>>();

/**
 * Starts the session, restarts it, or reuses it: safe to call at any time. The one way a session
 * is opened, so no restart goes unnoticed. A call while an open of the project is in flight joins
 * it, so a load that opens the session early and a registration that finds none ask the backend
 * once.
 */
export function openSession(project: string): Promise<OpenedSession> {
  const inFlight = openings.get(project);
  if (inFlight) return inFlight;
  const opening = requestOpen(project).finally(() => openings.delete(project));
  openings.set(project, opening);
  return opening;
}

async function requestOpen(project: string): Promise<OpenedSession> {
  const lines = await postNdjson(session(project), {});
  const opened = await readCall<OpenedSession>(lines, {
    kind: "session",
    step: null,
  });
  for (const listener of openedListeners) listener(project, opened.generation);
  return opened;
}

/** A call that failed after its first line: the stream carried an `error` line. */
export class StreamError extends Error {
  readonly step: string;
  readonly detail: string;

  constructor(step: string, detail: string) {
    super(detail);
    this.step = step;
    this.detail = detail;
  }
}

/** A stream that ended with neither a `result` nor an `error` line: the session was lost. */
export class LostSessionError extends Error {
  constructor() {
    super("The connection to the datarecord session ended before the call was done.");
  }
}

/**
 * Reads the lines of a streamed call: each `step` goes to the progress store, the `result` is
 * the answer, and an `error` line throws a `StreamError`. The call leaves the store when it ends.
 */
async function readCall<T>(lines: AsyncIterable<unknown>, call: ProgressCall): Promise<T> {
  const id = beginProgress(call);
  try {
    for await (const line of lines) {
      if (!isObject(line)) continue;
      if (line.type === "step" && typeof line.step === "string") {
        updateProgress(id, {
          step: line.step,
          ...(typeof line.done === "number" && typeof line.total === "number"
            ? { done: line.done, total: line.total }
            : {}),
        });
      } else if (line.type === "result") {
        return line.result as T;
      } else if (line.type === "error") {
        throw new StreamError(
          typeof line.step === "string" ? line.step : "",
          typeof line.detail === "string" ? line.detail : "The call failed",
        );
      }
    }
    throw new LostSessionError();
  } catch (error) {
    if (error instanceof TypeError || error instanceof TruncatedLineError)
      throw new LostSessionError();
    throw error;
  } finally {
    endProgress(id);
  }
}

const isNoSession = (error: unknown) =>
  error instanceof ApiError && error.status === 409 && error.code === "no_session";

/**
 * Runs a call that needs the project's running session. The backend never starts
 * one for it: when it answers `no_session`, the session is opened and the call
 * repeated once, so a second `no_session` fails like any other error. A stream that ends with no
 * final line is a lost session and is treated the same way.
 */
async function withSession<T>(project: string, call: () => Promise<T>): Promise<T> {
  try {
    return await call();
  } catch (error) {
    if (!isNoSession(error) && !(error instanceof LostSessionError)) throw error;
    await openSession(project);
    return call();
  }
}

export function createReference(
  project: string,
  store: string,
  reference: NewReference,
): Promise<StoreReference> {
  return postJson<StoreReference>(`${referencesOf(project, store)}`, reference);
}

export function deleteReference(project: string, store: string, name: string): Promise<void> {
  return deleteRequest(`${referencesOf(project, store)}/${encodeURI(name)}`);
}

// Commits `changeset` on the revision `reference` is expected to point to, and moves the reference to the result.
export function commitRevision(
  project: string,
  store: string,
  commit: {
    reference: string;
    expected_revision: string;
    changeset: Changeset;
  },
): Promise<{ reference: StoreReference }> {
  return withSession(project, () =>
    postJson(`${storeOf(project, store)}/datarecord-revisions`, commit),
  );
}

export function putRegistration(
  project: string,
  name: string,
  request: RegistrationRequest,
): Promise<Registration> {
  return withSession(project, async () =>
    readCall<Registration>(await putNdjson(`${session(project)}/registrations/${name}`, request), {
      kind: "registration",
      name,
      step: null,
      done: null,
      total: null,
    }),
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
