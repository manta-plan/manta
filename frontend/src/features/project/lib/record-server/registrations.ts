// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { onSessionOpened, putRegistration } from "./api";
import { onRegistrationMissing } from "./missing-registration";
import type { Registration, ViewRegistration } from "./api";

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

const generations = new Map<string, number>();

// What was registered in this page load, keyed by project and name, so a
// revision is registered once and many readers share the answer. Each entry
// remembers the generation of the project's session when it was asked for,
// undefined before any open was seen. A failure is forgotten so the next
// reader retries. A registration that answers after its entry was dropped is
// not put back: it may belong to a session before the one the cache now
// describes, so the next reader asks again.
interface Entry {
  generation: number | undefined;
  promise: Promise<Registration>;
}

const registered = new Map<string, Entry>();

const keyOf = (project: string, name: string) => `${project}\n${name}`;

function register(
  project: string,
  name: string,
  request: Parameters<typeof putRegistration>[2],
): Promise<Registration> {
  const key = keyOf(project, name);
  const found = registered.get(key);
  if (found) return found.promise;
  const promise: Promise<Registration> = putRegistration(project, name, request).then(
    (registration) => registration,
    (error: unknown) => {
      if (registered.get(key)?.promise === promise) registered.delete(key);
      throw error;
    },
  );
  registered.set(key, { generation: generations.get(project), promise });
  return promise;
}

export function registerView(
  project: string,
  store: string,
  revision: string,
): Promise<ViewRegistration> {
  return register(project, viewRegistrationName(revision), {
    kind: "view",
    store,
    revision,
    packs: PACKS,
  }) as Promise<ViewRegistration>;
}

export function registerDiff(
  project: string,
  store: string,
  after: string,
  before: string,
): Promise<Registration> {
  return register(project, diffRegistrationName(after, before), {
    kind: "diff",
    store,
    after,
    before,
  });
}

// The session said it does not hold a registration the cache has: forget it,
// so the repeat of the read registers it again, also within one generation.
onRegistrationMissing((project, name) => registered.delete(keyOf(project, name)));

// A session that started again has none of what was registered in the one
// before, so a project's entries of an older generation are forgotten when a
// higher generation is seen. The first open of a project spares what was asked
// for before it, which may be a registration in flight that this open belongs to.
onSessionOpened((project, generation) => {
  const known = generations.get(project);
  if (known !== undefined && generation <= known) return;
  generations.set(project, generation);
  for (const [key, entry] of [...registered])
    if (
      key.startsWith(`${project}\n`) &&
      (entry.generation === undefined ? known !== undefined : entry.generation < generation)
    )
      registered.delete(key);
});
