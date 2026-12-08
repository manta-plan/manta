// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { putRegistration } from "./api";
import type { Registration } from "./api";
import { onSessionRestarted } from "./client";

// A registration exposes one revision of a store, or the changes between two,
// to SQL under a name. The names derive from the revisions, so a reference
// that moves to a new revision is a new registration and the old one is just
// left in the session, which is dropped when it idles.

const PACKS = ["pypsa-eur"];

const compact = (uuid: string, length: number) => uuid.replaceAll("-", "").slice(0, length);

export function viewRegistrationName(revision: string): string {
  return `v${compact(revision, 32)}`;
}

/** The SQL prefix of a revision's view registration. */
export function registrationPrefix(revision: string): string {
  return `manta."${viewRegistrationName(revision)}"`;
}

export function diffRegistrationName(after: string, before: string): string {
  return `d${compact(after, 20)}-${compact(before, 20)}`;
}

// What was registered in this page load, keyed by project and name, so a
// revision is registered once and many readers share the answer. A failure is
// forgotten so the next reader retries.
const registered = new Map<string, Promise<Registration>>();

const keyOf = (project: string, name: string) => `${project}\n${name}`;

function register(
  project: string,
  name: string,
  request: Parameters<typeof putRegistration>[2],
): Promise<Registration> {
  const key = keyOf(project, name);
  let found = registered.get(key);
  if (!found) {
    found = putRegistration(project, name, request).catch((error: unknown) => {
      registered.delete(key);
      throw error;
    });
    registered.set(key, found);
  }
  return found;
}

export function registerView(
  project: string,
  store: string,
  revision: string,
): Promise<Registration> {
  return register(project, viewRegistrationName(revision), {
    kind: "view",
    store,
    revision,
    packs: PACKS,
  });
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

// A session that started again replays its registrations; those it skipped are
// registered again on their next use.
onSessionRestarted((project, skipped) => {
  for (const name of skipped) registered.delete(keyOf(project, name));
});
