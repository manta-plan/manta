// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { vi } from "vitest";

/**
 * A stand-in for DuckDB-Wasm and the session it attaches, for tests of what
 * runs on the page's one connection: which project's session `r` is attached
 * to when each query runs, and what each Quack secret carries.
 */
export const session = {
  /** The project `r` is attached to; null between DETACH and ATTACH. */
  attached: null as string | null,
  secret: null as { token: string; project: string } | null,
  /** Every ATTACH that succeeded, with the secret it read. */
  attaches: [] as { token: string; project: string }[],
  /** Every other statement, with the project attached while it ran. */
  queries: [] as { sql: string; attached: string | null }[],
  /** Throws for an ATTACH the session refuses (a stopped session). */
  refuseAttach: (): string | null => null,
  rows: (_sql: string): unknown[] => [],
};

const match = (sql: string, pattern: RegExp) => {
  const found = sql.match(pattern);
  if (!found) throw new Error(`The fake session can't read ${sql}`);
  return found[1];
};

/**
 * The queries of a statement of `combinedSql`, in order, so that each is answered from
 * `session.rows` as if it went alone; null for any other statement.
 */
function combinedQueries(sql: string): string[] | null {
  if (!sql.includes(" AS manta_order, manta_row FROM (")) return null;
  return [
    ...sql.matchAll(/ AS manta_order, manta_row FROM \(\n([\s\S]*?)\n\) manta_row\)\) AS q\d+/g),
  ].map((found) => found[1]);
}

const connection = {
  async query(sql: string) {
    await new Promise((resolve) => setTimeout(resolve, 0));
    if (sql.startsWith("CREATE OR REPLACE SECRET")) {
      session.secret = {
        token: match(sql, /TOKEN '([^']*)'/),
        project: match(sql, /'X-Manta-Project': '([^']*)'/),
      };
    } else if (sql.startsWith("DETACH")) {
      session.attached = null;
    } else if (sql.startsWith("ATTACH")) {
      const refused = session.refuseAttach();
      if (refused) throw new Error(refused);
      session.attached = session.secret!.project;
      session.attaches.push(session.secret!);
    } else if (sql !== "LOAD quack") {
      session.queries.push({ sql, attached: session.attached });
    }
    const combined = combinedQueries(sql);
    const rows = combined
      ? [Object.fromEntries(combined.map((query, q) => [`q${q}`, session.rows(query)]))]
      : session.rows(sql);
    return { toArray: () => rows.map((row) => ({ toJSON: () => row })) };
  },
};

/** The parts of `@duckdb/duckdb-wasm` the client uses, for `vi.mock`. */
export const duckdb = {
  selectBundle: async () => ({ mainWorker: "worker.js", mainModule: "duckdb.wasm" }),
  getJsDelivrBundles: () => ({}),
  ConsoleLogger: class {},
  LogLevel: { WARNING: 2 },
  AsyncDuckDB: class {
    async instantiate() {}
    async open() {}
    async connect() {
      return connection;
    }
  },
};

/** The browser globals the client and the record slice read. */
export function stubBrowser() {
  vi.stubGlobal("Worker", class {});
  vi.stubGlobal("window", {
    location: { protocol: "http:", host: "localhost:5173", search: "", href: "http://localhost/" },
    history: { state: null, replaceState: () => {} },
    sessionStorage: { removeItem: () => {} },
    localStorage: { removeItem: () => {} },
  });
}

/** What getValidAccess returns: a fresh access token, expiring five minutes from now. */
export function access(): { accessToken: string; expiresAt: number } {
  const expiresAt = Date.now() + 300_000;
  return { accessToken: `access-${expiresAt}`, expiresAt };
}

export function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => (resolve = done));
  return { promise, resolve };
}

const turn = () => new Promise((resolve) => setTimeout(resolve, 0));

/** Lets every pending step run: the fake's queries each wait a timer turn. */
export async function settle() {
  for (let count = 0; count < 50; count += 1) await turn();
}

export async function until(condition: () => boolean, what: string) {
  for (let count = 0; count < 500; count += 1) {
    if (condition()) return;
    await turn();
  }
  throw new Error(`Timed out waiting until ${what}`);
}

/** What the backend answers to opening a session: a new Quack token each time. */
export function openedSession(project: string, opens: number) {
  return {
    status: "running",
    generation: opens,
    quack: { uri: "quack:localhost:5173", token: `quack-${project}-${opens}` },
  };
}
