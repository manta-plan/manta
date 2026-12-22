// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { session, stubBrowser } from "./fake-session";

interface Backend {
  running: boolean;
  generation: number;
  registered: Set<string>;
}

const world = vi.hoisted(() => ({
  backends: new Map<string, { running: boolean; generation: number; registered: Set<string> }>(),
  events: [] as string[],
  refuseSession: false,
}));

vi.mock("../../../../../api/manta", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../../../api/manta")>();
  const backendOf = (url: string) => {
    const project = url.split("/")[3];
    let backend = world.backends.get(project);
    if (!backend) {
      backend = { running: false, generation: 0, registered: new Set() };
      world.backends.set(project, backend);
    }
    return { project, backend };
  };
  const answer = async function* (result: unknown) {
    yield { type: "result", result };
  };
  const noSession = () =>
    new actual.ApiError(409, "The project has no running session.", null, "session.not_running");
  return {
    ...actual,
    postNdjson: async (url: string) => {
      const { project, backend } = backendOf(url);
      world.events.push("open");
      if (!backend.running) {
        backend.running = true;
        backend.generation += 1;
        backend.registered.clear();
      }
      return answer({
        status: "running",
        generation: backend.generation,
        quack: {
          uri: "quack:localhost:5173",
          token: `quack-${project}-${backend.generation}`,
        },
      });
    },
    putNdjson: async (url: string) => {
      const { backend } = backendOf(url);
      const name = url.split("/").at(-1)!;
      world.events.push(`put ${name}`);
      if (world.refuseSession || !backend.running) throw noSession();
      backend.registered.add(name);
      return answer({
        name,
        prefix: `manta."${name}"`,
        kind: "view",
        views: {},
        manifest: {},
      });
    },
    getJson: async (url: string) => {
      const { backend } = backendOf(url);
      if (!backend.running) throw noSession();
      return { name: url.split("/").at(-1) };
    },
    deleteRequest: async (url: string) => {
      const { backend } = backendOf(url);
      if (!backend.running) throw noSession();
      backend.registered.delete(url.split("/").at(-1)!);
    },
  };
});
vi.mock("@duckdb/duckdb-wasm", async () => (await import("./fake-session")).duckdb);
vi.mock("../../../../auth/session", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../../auth/session")>()),
  getValidAccess: async () => (await import("./fake-session")).access(),
}));

import { ApiError } from "../../../../../api/manta";
import { getRegistration, openSession, putRegistration } from "../api";
import type { RegistrationRequest } from "../api";
import { query } from "../client";
import { RecordHandle } from "../handle";
import {
  diffPrefix,
  diffRegistrationName,
  registerView,
  viewRegistrationName,
} from "../registrations";

stubBrowser();

const backendFor = (project: string): Backend => world.backends.get(project)!;

const REMOTE = "quack_query_by_name";

/** Reads the registrations the SQL names, as the session does: a missing one is a catalog error. */
function readRegistrations(project: string) {
  session.rows = (sql) => {
    if (!sql.includes(REMOTE)) return [];
    world.events.push("query");
    for (const [, name] of sql.matchAll(/manta\."([^"]+)"/g)) {
      if (!backendFor(project).registered.has(name))
        throw new Error(
          `Catalog Error: Table with name "${name}.attributes.p_nom" does not exist because schema "${name}.attributes" does not exist.`,
        );
    }
    return [{ n: 1 }];
  };
}

/** What another client does to the project: its session starts again, with no registrations. */
function restartedByAnotherClient(project: string) {
  const backend = backendFor(project);
  backend.generation += 1;
  backend.registered.clear();
}

/** Reads twice: the first read opens the session, which forgets what it registered, so the second leaves the registrations cached. */
async function warm(handle: RecordHandle, sql: string) {
  await handle.serverQuery(sql);
  await handle.serverQuery(sql);
}

const uuid = () => randomUUID();

beforeEach(() => {
  world.backends.clear();
  world.events.length = 0;
  world.refuseSession = false;
  session.queries.length = 0;
  session.refuseAttach = () => null;
});

describe("a read after the session restarted", () => {
  it("registers a revision again before repeating the query", async () => {
    const project = `rev-${uuid()}`;
    const revision = uuid();
    const handle = new RecordHandle(project, "store", revision, new Map());
    readRegistrations(project);
    const sql = `SELECT * FROM ${handle.name("attributes.p_nom")}`;
    await warm(handle, sql);
    restartedByAnotherClient(project);
    world.events.length = 0;

    await expect(handle.serverQuery(sql)).resolves.toEqual([{ n: 1 }]);

    expect(
      world.events,
      "the stale read fails, the session is opened, the revision registered, then the read repeated",
    ).toEqual(["query", "open", `put ${viewRegistrationName(revision)}`, "query"]);
  });

  it("registers a diff again before repeating the query", async () => {
    const project = `diff-${uuid()}`;
    const [after, before] = [uuid(), uuid()];
    const handle = new RecordHandle(
      project,
      "store",
      before,
      new Map([["scenario", { after, before }]]),
    );
    readRegistrations(project);
    const sql = `SELECT * FROM ${handle.diff("scenario")}.changes`;
    await warm(handle, sql);
    restartedByAnotherClient(project);
    world.events.length = 0;

    await expect(handle.serverQuery(sql)).resolves.toEqual([{ n: 1 }]);

    expect(world.events, "the diff and its revision are registered before the repeat").toEqual([
      "query",
      "open",
      `put ${viewRegistrationName(before)}`,
      `put ${diffRegistrationName(after, before)}`,
      "query",
    ]);
  });

  it("registers a run result again before repeating the query", async () => {
    const project = `result-${uuid()}`;
    const [base, result] = [uuid(), uuid()];
    const handle = new RecordHandle(project, "store", base, new Map()).withRevision(result);
    readRegistrations(project);
    const sql = `SELECT * FROM ${handle.name("attributes.p_nom")}`;
    await warm(handle, sql);
    restartedByAnotherClient(project);
    world.events.length = 0;

    await expect(handle.serverQuery(sql)).resolves.toEqual([{ n: 1 }]);

    expect(world.events, "the result's own revision is registered, not the base's").toEqual([
      "query",
      "open",
      `put ${viewRegistrationName(result)}`,
      "query",
    ]);
  });

  it("registers a revision on a session that is not running, without a prior open", async () => {
    const project = `cold-${uuid()}`;
    const revision = uuid();
    const handle = new RecordHandle(project, "store", revision, new Map());
    readRegistrations(project);

    await handle.serverQuery(`SELECT * FROM ${handle.name("attributes.p_nom")}`);

    expect(world.events.slice(0, 3), "the 409 opens the session once and the put repeats").toEqual([
      `put ${viewRegistrationName(revision)}`,
      "open",
      `put ${viewRegistrationName(revision)}`,
    ]);
  });

  it.each([
    ["the view-prefixed form", (name: string) => `"${name}.attributes"`],
    ["the form under manta", (name: string) => `"manta.${name}.attributes"`],
  ])("repeats a query once on a missing registration in %s", async (_label, schema) => {
    const project = `shape-${uuid()}`;
    const name = viewRegistrationName(uuid());
    let failing = true;
    session.rows = (sql) => {
      if (!sql.includes(REMOTE)) return [];
      world.events.push("query");
      if (failing) {
        failing = false;
        throw new Error(
          `Catalog Error: Table with name "${name}.attributes.p_nom" does not exist because schema ${schema(name)} does not exist.`,
        );
      }
      return [{ n: 1 }];
    };

    await expect(query(project, `FROM ${REMOTE}('r', $$SELECT 1$$)`)).resolves.toEqual([{ n: 1 }]);

    expect(world.events.filter((event) => event === "query")).toHaveLength(2);
    expect(
      world.events.filter((event) => event === "open"),
      "attached once, then reopened",
    ).toHaveLength(2);
  });

  it("does not repeat a query that failed for another reason", async () => {
    const project = `other-${uuid()}`;
    session.rows = (sql) => {
      if (sql.includes(REMOTE)) throw new Error("Catalog Error: Table with name x does not exist");
      return [];
    };

    await expect(query(project, `FROM ${REMOTE}('r', $$SELECT 1$$)`)).rejects.toThrow(/Catalog/);

    expect(
      world.events.filter((event) => event === "open"),
      "no reopen",
    ).toHaveLength(1);
  });
});

describe("a call that needs the running session", () => {
  const request: RegistrationRequest = {
    kind: "view",
    store: "store",
    revision: "r",
    packs: [],
  };

  it("opens the session and repeats the put once on a session.not_running 409", async () => {
    const project = `put-${uuid()}`;

    await putRegistration(project, "v1", request);

    expect(world.events).toEqual(["put v1", "open", "put v1"]);
  });

  it("opens the session and repeats the get once on a session.not_running 409", async () => {
    const project = `get-${uuid()}`;

    await getRegistration(project, "v1");

    expect(world.events).toEqual(["open"]);
  });

  it("fails on a second session.not_running 409", async () => {
    const project = `twice-${uuid()}`;
    world.refuseSession = true;

    const failure = await putRegistration(project, "v1", request).catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(ApiError);
    expect((failure as ApiError).code).toBe("session.not_running");
    expect(world.events, "one open, one repeat, no more").toEqual(["put v1", "open", "put v1"]);
  });
});

describe("the generation of a session", () => {
  const forgets = async (project: string, revisions: string[], act: () => Promise<unknown>) => {
    await openSession(project);
    for (const revision of revisions) await registerView(project, "store", revision);
    world.events.length = 0;
    await act();
    for (const revision of revisions) await registerView(project, "store", revision);
    return world.events.filter((event) => event.startsWith("put "));
  };

  it("forgets every cached registration of the project when it changes", async () => {
    const project = `gen-${uuid()}`;
    const [first, second] = [uuid(), uuid()];

    const puts = await forgets(project, [first, second], async () => {
      backendFor(project).running = false;
      await openSession(project);
    });

    expect(puts.toSorted(), "both revisions are registered again").toEqual(
      [viewRegistrationName(first), viewRegistrationName(second)]
        .map((name) => `put ${name}`)
        .toSorted(),
    );
  });

  it("keeps the cache while the generation stays", async () => {
    const project = `same-${uuid()}`;

    const puts = await forgets(project, [uuid()], () => openSession(project));

    expect(puts, "an open that reuses the session forgets nothing").toEqual([]);
  });

  it("keeps what was registered before the first open of a project", async () => {
    const project = `late-${uuid()}`;
    const revision = uuid();
    world.backends.set(project, {
      running: true,
      generation: 4,
      registered: new Set<string>(),
    });
    await registerView(project, "store", revision);
    world.events.length = 0;

    await openSession(project);
    await registerView(project, "store", revision);

    expect(
      world.events.filter((event) => event.startsWith("put ")),
      "a registration in flight is not cleared by the first open",
    ).toEqual([]);
  });

  it("forgets an entry of an older generation when a higher one is seen after the first", async () => {
    const project = `older-${uuid()}`;
    const revision = uuid();
    await openSession(project);
    await registerView(project, "store", revision);
    world.events.length = 0;

    backendFor(project).running = false;
    await openSession(project);
    await registerView(project, "store", revision);

    expect(world.events.filter((event) => event.startsWith("put "))).toEqual([
      `put ${viewRegistrationName(revision)}`,
    ]);
  });

  it("is not cleared again by an answer with a generation it already saw", async () => {
    const project = `ooo-${uuid()}`;
    const revision = uuid();
    await openSession(project);
    await registerView(project, "store", revision);
    world.events.length = 0;

    const backend = backendFor(project);
    backend.generation -= 1;
    await openSession(project);
    await registerView(project, "store", revision);

    expect(world.events.filter((event) => event.startsWith("put "))).toEqual([]);
  });

  it("registers again a registration the session said it does not hold, in the same generation", async () => {
    const project = `lost-${uuid()}`;
    const revision = uuid();
    const handle = new RecordHandle(project, "store", revision, new Map());
    readRegistrations(project);
    await handle.serverQuery(`SELECT * FROM ${handle.name("attributes.p_nom")}`);
    backendFor(project).registered.clear();
    world.events.length = 0;

    await handle.serverQuery(`SELECT * FROM ${handle.name("attributes.p_nom")}`);

    expect(
      world.events.filter((event) => event.startsWith("put ")),
      "the retry registers it again",
    ).toEqual([`put ${viewRegistrationName(revision)}`]);
  });

  it("names a diff by the revisions it compares", () => {
    const [after, before] = [uuid(), uuid()];
    expect(diffPrefix(after, before)).toBe(`manta."${diffRegistrationName(after, before)}"`);
  });
});
