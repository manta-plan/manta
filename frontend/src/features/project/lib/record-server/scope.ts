// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { query, serverQuery } from "./client";
import { viewName } from "./view-names";

/**
 * One shown revision of a loaded record: the project whose session holds it,
 * the store, the SQL prefix of the revision's registration and the prefixes
 * of its scenarios' diff registrations. Every read of the record goes
 * through one, so a read can't mix two revisions or two projects. Once
 * `signal` aborts (another record was loaded), its reads fail before they
 * attach the session again.
 */
export class RecordScope {
  readonly project: string;
  readonly store: string;
  readonly prefix: string;
  readonly diffs: ReadonlyMap<string, string>;
  readonly signal: AbortSignal | undefined;

  constructor(
    project: string,
    store: string,
    prefix: string,
    diffs: ReadonlyMap<string, string>,
    signal?: AbortSignal,
  ) {
    this.project = project;
    this.store = store;
    this.prefix = prefix;
    this.diffs = diffs;
    this.signal = signal;
  }

  /** A record view, `schema.view`, in this revision, as serverQuery reads it. */
  name(view: string): string {
    return viewName(view, this.prefix);
  }

  query<T>(sql: string): Promise<T[]> {
    return query<T>(this.project, sql, this.signal);
  }

  serverQuery<T>(sql: string): Promise<T[]> {
    return serverQuery<T>(this.project, sql, this.signal);
  }

  /** The prefix of a scenario's diff registration: what it changed against the scenario it was made from. */
  diff(scenario: string): string {
    const prefix = this.findDiff(scenario);
    if (!prefix) throw new Error(`The changes of ${scenario} are not registered.`);
    return prefix;
  }

  findDiff(scenario: string): string | undefined {
    return this.diffs.get(scenario);
  }

  /** Whether `other` reads the same revision of the same project: what recordKey keys a read by. */
  sameRevision(other: RecordScope): boolean {
    return this.project === other.project && this.prefix === other.prefix;
  }

  withPrefix(prefix: string): RecordScope {
    return new RecordScope(this.project, this.store, prefix, this.diffs, this.signal);
  }
}
