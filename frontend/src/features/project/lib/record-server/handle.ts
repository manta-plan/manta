// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import type { ViewRegistration } from "./api";
import { fillBrowserTable, serverQuery } from "./client";
import { serverQueries } from "./batch";
import { coalescer, type Coalescer } from "./coalesce";
import { diffPrefix, registerDiff, registerView, registrationPrefix } from "./registrations";
import { viewName } from "./view-names";

/** The two revisions a diff registration compares. */
export interface DiffPair {
  after: string;
  before: string;
}

/**
 * The most queries that share one request. A request answers when its slowest query does, so a
 * page's first figures would wait for all of its queries if they all went together.
 */
export const QUERIES_PER_REQUEST = 8;

const requests = new Map<string, Coalescer>();

const identities = new WeakMap<object, number>();

let identityCount = 0;

function identityOf(value: object | undefined): number {
  if (value === undefined) return 0;
  if (!identities.has(value)) identities.set(value, ++identityCount);
  return identities.get(value)!;
}

/**
 * Which queries can share a request: those of one revision, with the same diffs registered and
 * the same stop signal. Handles are compared by these, not as objects, because each reader may
 * hold a handle object of its own.
 */
function requestGroup(handle: RecordHandle): string {
  return `${handle.project}\n${handle.revision}\n${identityOf(handle.diffs)}\n${identityOf(handle.signal)}`;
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

  /** The properties of the dim `subject` the revision's own schema declares: a record may leave some out. */
  async declaredProperties(subject: string): Promise<ReadonlySet<string>> {
    const { manifest } = await this.register();
    return new Set(Object.keys(manifest.schema.properties[subject] ?? {}));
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

  /**
   * The rows of `sql`, in a request shared with the other queries of this revision asked in the
   * same turn (see coalesce.ts and batch.ts). They read the same as in a request of their own.
   */
  serverQuery<T>(sql: string): Promise<T[]> {
    const group = requestGroup(this);
    let queries = requests.get(group);
    if (!queries) {
      queries = coalescer(
        (sqls) => this.serverQueries(sqls),
        (one) => serverQuery(this.project, one, this.signal, () => this.registerReads(one)),
        () => requests.delete(group),
        QUERIES_PER_REQUEST,
      );
      requests.set(group, queries);
    }
    return queries.ask(sql) as Promise<T[]>;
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

  /** The prefix of a scenario's diff registration: what it changed against the scenario it was made from. */
  diff(scenario: string): string {
    const pair = this.diffs.get(scenario);
    if (!pair) throw new Error(`The changes of ${scenario} are not registered.`);
    return diffPrefix(pair.after, pair.before);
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
