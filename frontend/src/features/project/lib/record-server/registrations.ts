// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { onSessionOpened, putRegistration } from "./api";
import type { Registration } from "./api";

// A registration exposes one revision of a store, or the changes between two,
// to SQL under a name. The names derive from the revisions, so a reference
// that moves to a new revision is a new registration and the old one is just
// left in the session. Registrations live only in the running session, so a
// session that started again has none: see onSessionOpened below.

const PACKS = ["pypsa-eur"];

const compact = (uuid: string, length: number) => uuid.replaceAll("-", "").slice(0, length);

export function viewRegistrationName(revision: string): string {
  return `v${compact(revision, 32)}`;
}

/** The SQL prefix of a revision's view registration. */
export function registrationPrefix(revision: string): string {
  return `manta."${viewRegistrationName(revision)}"`;
}

/** The SQL prefix of a diff registration. */
export function diffPrefix(after: string, before: string): string {
  return `manta."${diffRegistrationName(after, before)}"`;
}

export function diffRegistrationName(after: string, before: string): string {
  return `d${compact(after, 20)}-${compact(before, 20)}`;
}

// What was registered in this page load, keyed by project and name, so a
// revision is registered once and many readers share the answer. A failure is
// forgotten so the next reader retries. A registration that answers after its
// project's cache was cleared (its own call opened the session) is kept: the
// session answered it after it started.
const registered = new Map<string, Promise<Registration>>();

const keyOf = (project: string, name: string) => `${project}\n${name}`;

function register(
  project: string,
  name: string,
  request: Parameters<typeof putRegistration>[2],
  label?: string,
): Promise<Registration> {
  const key = keyOf(project, name);
  let found = registered.get(key);
  if (!found) {
    const pending: Promise<Registration> = putRegistration(project, name, request, label).then(
      (registration) => {
        if (!registered.has(key)) registered.set(key, pending);
        return registration;
      },
      (error: unknown) => {
        if (registered.get(key) === pending) registered.delete(key);
        throw error;
      },
    );
    found = pending;
    registered.set(key, found);
  }
  return found;
}

export function registerView(
  project: string,
  store: string,
  revision: string,
  label?: string,
): Promise<Registration> {
  return register(
    project,
    viewRegistrationName(revision),
    { kind: "view", store, revision, packs: PACKS },
    label,
  );
}

export function registerDiff(
  project: string,
  store: string,
  after: string,
  before: string,
  label?: string,
): Promise<Registration> {
  return register(
    project,
    diffRegistrationName(after, before),
    { kind: "diff", store, after, before },
    label,
  );
}

const generations = new Map<string, number>();

// A session that started again has none of what was registered in the one
// before, whichever registrations were cached, so all of the project's are
// forgotten when its generation is not the one remembered.
onSessionOpened((project, generation) => {
  if (generations.get(project) === generation) return;
  generations.set(project, generation);
  for (const key of [...registered.keys()])
    if (key.startsWith(`${project}\n`)) registered.delete(key);
});
