// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import type { Registration } from "./api";
import { serverQuery } from "./client";
import { registerView, registrationPrefix } from "./registrations";
import { viewName } from "./view-names";

/**
 * One shown revision of a loaded record: the project whose session holds it,
 * the store, the revision it reads and the prefixes
 * of its scenarios' diff registrations. Every read of the record goes
 * through one, so a read can't mix two revisions or two projects. Once
 * `signal` aborts (another record was loaded), its reads fail before they
 * attach the session again.
 */
export class RecordHandle {
  readonly project: string;
  readonly store: string;
  readonly revision: string;
  readonly diffs: ReadonlyMap<string, string>;
  readonly signal: AbortSignal | undefined;

  constructor(
    project: string,
    store: string,
    revision: string,
    diffs: ReadonlyMap<string, string>,
    signal?: AbortSignal,
  ) {
    this.project = project;
    this.store = store;
    this.revision = revision;
    this.diffs = diffs;
    this.signal = signal;
  }

  /** The SQL prefix of the revision's registration. */
  get prefix(): string {
    return registrationPrefix(this.revision);
  }

  /** Registers the revision in the project's session; shared by every reader of it. */
  register(): Promise<Registration> {
    return registerView(this.project, this.store, this.revision);
  }

  /** A record view, `schema.view`, in this revision, as serverQuery reads it. */
  name(view: string): string {
    return viewName(view, this.prefix);
  }

  serverQuery<T>(sql: string): Promise<T[]> {
    return serverQuery<T>(this.project, sql, this.signal);
  }

  /** The prefix of a scenario's diff registration: what it changed against the scenario it was made from. */
  diff(scenario: string): string {
    const prefix = this.diffs.get(scenario);
    if (!prefix) throw new Error(`The changes of ${scenario} are not registered.`);
    return prefix;
  }

  /** Whether `other` reads the same revision of the same project: what recordKey keys a read by. */
  sameRevision(other: RecordHandle): boolean {
    return this.project === other.project && this.revision === other.revision;
  }

  withRevision(revision: string): RecordHandle {
    return new RecordHandle(this.project, this.store, revision, this.diffs, this.signal);
  }

  /** The same revision, with the diff registrations of `diffs`: a scenario made after the record loaded has one. */
  withDiffs(diffs: ReadonlyMap<string, string>): RecordHandle {
    return new RecordHandle(this.project, this.store, this.revision, diffs, this.signal);
  }

  /** The same revision, its reads stopped by `signal` instead. */
  withSignal(signal: AbortSignal | undefined): RecordHandle {
    return new RecordHandle(this.project, this.store, this.revision, this.diffs, signal);
  }
}
