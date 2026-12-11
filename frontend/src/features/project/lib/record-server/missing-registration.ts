// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

type Listener = (project: string, name: string) => void;

const listeners = new Set<Listener>();

/** Told when the session reports a registration it does not hold, so a cache of registrations can forget it. */
export function onRegistrationMissing(listener: Listener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function registrationMissing(project: string, name: string): void {
  for (const listener of listeners) listener(project, name);
}
