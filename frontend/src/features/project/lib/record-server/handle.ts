// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { ApiError } from "../../../../api/manta";
import type { ViewRegistration } from "./api";
import { fillBrowserTable, serverQuery } from "./client";
import { serverQueries } from "./batch";
import { diffPrefix, registerDiff, registerView, registrationPrefix } from "./registrations";
import { viewName } from "./view-names";

/** The two revisions a diff registration compares. */
export interface DiffPair {
  after: string;
  before: string;
}

/**
 * One shown revision of a loaded record: the project whose session holds it,
 * the store, the revision it reads and the revisions
 * of its scenarios' diff registrations. Every read of the record goes
 * through one, so a read can't mix two revisions or two projects, and the
 * registrations a read needs are made before it runs: the session holds them
 * only while it runs, so a read after a restart registers them again. Once
 * `signal` aborts (another record was loaded), its reads fail before they
 * attach the session again.
 */
export class RecordHandle {
  readonly project: string;
  readonly store: string;
  readonly revision: string;
  readonly diffs: ReadonlyMap<string, DiffPair>;
  readonly signal: AbortSignal | undefined;

  constructor(
    project: string,
    store: string,
    revision: string,
    diffs: ReadonlyMap<string, DiffPair>,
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
  register(): Promise<ViewRegistration> {
    return registerView(this.project, this.store, this.revision);
  }

  /** The attributes the revision's own schema declares: those its views can be read from. */
  async declaredAttributes(): Promise<ReadonlySet<string>> {
    const { manifest } = await this.register();
    return new Set(Object.keys(manifest.schema.attributes));
  }

  /** A record view, `schema.view`, in this revision, as serverQuery reads it. */
  name(view: string): string {
    return viewName(view, this.prefix);
  }

  /** Registers the revision and each diff `sql` reads: one request each per page load. */
  private registerReads(sql: string): Promise<unknown> {
    const diffs = [...this.diffs.values()].filter(({ after, before }) =>
      sql.includes(diffPrefix(after, before)),
    );
    return Promise.all([
      this.register(),
      ...diffs.map(({ after, before }) => registerDiff(this.project, this.store, after, before)),
    ]);
  }

  serverQuery<T>(sql: string): Promise<T[]> {
    return serverQuery<T>(this.project, sql, this.signal, () => this.registerReads(sql));
  }

  /** Stores the rows of `sql`, as serverQuery answers it, as the table `name` of the browser's DuckDB. */
  fillBrowserTable(name: string, sql: string): Promise<void> {
    return fillBrowserTable(this.project, name, sql, this.signal, () => this.registerReads(sql));
  }

  /** The rows of each of `sqls`, in one request: for small plain selects read together. */
  serverQueries(sqls: string[]): Promise<unknown[][]> {
    return serverQueries(this.project, sqls, this.signal, () =>
      this.registerReads(sqls.join("\n")),
    );
  }

  private pair(scenario: string): DiffPair {
    const pair = this.diffs.get(scenario);
    if (!pair) throw new Error(`The changes of ${scenario} are not registered.`);
    return pair;
  }

  /** The prefix of a scenario's diff registration: what it changed against the scenario it was made from. */
  diff(scenario: string): string {
    const { after, before } = this.pair(scenario);
    return diffPrefix(after, before);
  }

  /**
   * Registers the diff of each of `scenarios`, and answers why the session refused those it
   * refused (`diff_refused`), by scenario. Any other failure rejects.
   */
  async refusedDiffs(scenarios: string[]): Promise<Map<string, string>> {
    const refusals = await Promise.all(
      scenarios.map(async (scenario): Promise<[string, string] | null> => {
        const { after, before } = this.pair(scenario);
        try {
          await registerDiff(this.project, this.store, after, before);
          return null;
        } catch (error) {
          if (error instanceof ApiError && error.code === "diff_refused")
            return [scenario, error.message];
          throw error;
        }
      }),
    );
    return new Map(refusals.filter((refusal) => refusal !== null));
  }

  /** Whether `other` reads the same revision of the same project: what recordKey keys a read by. */
  sameRevision(other: RecordHandle): boolean {
    return this.project === other.project && this.revision === other.revision;
  }

  withRevision(revision: string): RecordHandle {
    return new RecordHandle(this.project, this.store, revision, this.diffs, this.signal);
  }

  /** The same revision, with the diff registrations of `diffs`: a scenario made after the record loaded has one. */
  withDiffs(diffs: ReadonlyMap<string, DiffPair>): RecordHandle {
    return new RecordHandle(this.project, this.store, this.revision, diffs, this.signal);
  }

  /** The same revision, its reads stopped by `signal` instead. */
  withSignal(signal: AbortSignal | undefined): RecordHandle {
    return new RecordHandle(this.project, this.store, this.revision, this.diffs, signal);
  }
}
