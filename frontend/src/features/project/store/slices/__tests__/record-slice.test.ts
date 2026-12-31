// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { beforeEach, describe, expect, it, vi } from "vitest";
import type { RegistrationRequest, StoreRevisions } from "../../../lib/record-server/api";
import {
  deferred,
  openedSession,
  session,
  settle,
  stubBrowser,
  until,
} from "../../../lib/record-server/__tests__/fake-session";

const api = vi.hoisted(() => ({
  listStores: vi.fn(),
  listRevisions: vi.fn(),
  putRegistration: vi.fn(),
  openSession: vi.fn(),
  onSessionOpened: vi.fn(() => () => {}),
}));
vi.mock("../../../lib/record-server/api", () => api);
vi.mock(
  "@duckdb/duckdb-wasm",
  async () => (await import("../../../lib/record-server/__tests__/fake-session")).duckdb,
);
vi.mock("../../../../auth/session", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../../auth/session")>()),
  getValidAccess: async () =>
    (await import("../../../lib/record-server/__tests__/fake-session")).access(),
}));

import { registrationPrefix, viewRegistrationName } from "../../../lib/record-server/registrations";
import type { ProjectState, ProjectStoreSet } from "../../types";
import { createRecordSlice } from "../record-slice";

stubBrowser();

// A store with a root scenario and two scenarios made from it, its revision
// ids distinct per project so every registration is the project's own.
const revisionsOf = (project: string): StoreRevisions => {
  const id = (name: string) => `${project}-${name}`;
  const scenario = (name: string, base: string | null) => ({
    name,
    kind: "scenario",
    revision: id(name),
    base,
    label: name,
    description: null,
  });
  return {
    store: "s",
    revisions: ["root", "x", "y"].map((name) => ({
      id: id(name),
      parent: name === "root" ? null : id("root"),
      status: "committed" as const,
      kind: null,
      meta: {},
    })),
    references: [scenario("x", "root"), scenario("root", null), scenario("y", "root")],
  };
};

const registration = (name: string, request: RegistrationRequest) => ({
  name,
  prefix: `manta."${name}"`,
  kind: request.kind,
  views: {},
  manifest: { schema: {} },
});

function createStore(): () => ProjectState {
  let state = {} as ProjectState;
  const set: ProjectStoreSet = (partial) => {
    state = { ...state, ...(typeof partial === "function" ? partial(state) : partial) };
  };
  state = createRecordSlice(set, () => state) as unknown as ProjectState;
  return () => state;
}

beforeEach(() => {
  vi.clearAllMocks();
  session.queries.length = 0;
  api.listStores.mockResolvedValue([{ name: "s", label: "S", description: null }]);
  api.listRevisions.mockImplementation(async (project: string) => revisionsOf(project));
  api.putRegistration.mockImplementation(
    async (_project: string, name: string, request: RegistrationRequest) =>
      registration(name, request),
  );
  api.openSession.mockImplementation(async (project: string) => openedSession(project, 1));
});

describe("the record slice", () => {
  it("shows the record before the changes of its scenarios are read, then adds them", async () => {
    const held = deferred<void>();
    api.putRegistration.mockImplementation(
      async (_project: string, name: string, request: RegistrationRequest) => {
        if (request.kind === "diff") await held.promise;
        return registration(name, request);
      },
    );
    session.rows = (sql) => (sql.includes("AS subjects") ? [{ scenario: "x" }] : []);
    const get = createStore();
    get().loadRecord("p-late", "s");
    await until(() => get().recordStatus === "ready", "the record loaded");

    expect(get().record!.scenarioChanges, "not read yet").toBeNull();
    held.resolve();
    await until(() => get().record!.scenarioChanges !== null, "the changes were read");
    expect(get().record!.scenarioChanges).toEqual([{ scenario: "x" }]);
    session.rows = () => [];
  });

  it("doesn't add the changes of a record that another load replaced", async () => {
    const heldOld = deferred<void>();
    const heldNew = deferred<void>();
    api.putRegistration.mockImplementation(
      async (_project: string, name: string, request: RegistrationRequest) => {
        if (request.kind === "diff")
          await (request.after.startsWith("p-old") ? heldOld : heldNew).promise;
        return registration(name, request);
      },
    );
    session.rows = (sql) =>
      sql.includes("AS subjects") ? [{ scenario: sql.includes('"dpold') ? "p-old" : "p-new" }] : [];
    const get = createStore();
    get().loadRecord("p-old", "s");
    await until(() => get().recordStatus === "ready", "p-old loaded");
    get().loadRecord("p-new", "s");
    await until(
      () => get().recordStatus === "ready" && get().record?.handle.project === "p-new",
      "p-new loaded",
    );
    heldOld.resolve();
    await settle();

    expect(
      get().record!.scenarioChanges,
      "p-old's changes, read late, are not added to p-new",
    ).toBeNull();
    heldNew.resolve();
    await until(() => get().record!.scenarioChanges !== null, "p-new's changes were read");
    expect(get().record!.scenarioChanges, "p-new keeps its own changes").toEqual([
      { scenario: "p-new" },
    ]);
    session.rows = () => [];
  });

  it("keeps the record shown when its scenarios' changes can't be read, and reads them on retry", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    let failing = true;
    api.putRegistration.mockImplementation(
      async (_project: string, name: string, request: RegistrationRequest) => {
        if (request.kind === "diff" && failing) throw new Error("HTTP 500");
        return registration(name, request);
      },
    );
    session.rows = (sql) => (sql.includes("AS subjects") ? [{ scenario: "x" }] : []);
    const get = createStore();
    get().loadRecord("p-unread", "s");
    await until(() => get().recordStatus === "ready", "the record loaded");
    await until(() => get().scenarioChangesError !== null, "the failure was kept");

    expect(get().recordStatus).toBe("ready");
    expect(get().record!.scenarioChanges).toBeNull();
    expect(get().scenarioChangesError).toContain("HTTP 500");

    failing = false;
    get().retryScenarioChanges();
    expect(get().scenarioChangesError, "a retry clears the failure while it reads").toBeNull();
    await until(() => get().record!.scenarioChanges !== null, "the changes were read on retry");
    expect(get().record!.scenarioChanges).toEqual([{ scenario: "x" }]);
    expect(get().scenarioChangesError).toBeNull();
    logged.mockRestore();
    session.rows = () => [];
  });

  it("shows the last scenario asked for when an earlier one's registration answers late", async () => {
    const get = createStore();
    get().loadRecord("p1", "s");
    await until(() => get().recordStatus === "ready", "the record loaded");
    const held = deferred<void>();
    api.putRegistration.mockImplementation(
      async (_project: string, name: string, request: RegistrationRequest) => {
        if (name === viewRegistrationName("p1-x")) await held.promise;
        return registration(name, request);
      },
    );

    get().showScenario("x");
    get().showScenario("y");
    await until(() => get().record?.scenario === "y", "y is shown");
    held.resolve();
    await settle();

    expect(get().record!.scenario).toBe("y");
    expect(get().record!.handle.revision).toBe("p1-y");
    expect(get().switchingScenario).toBeNull();
    expect(
      session.queries.filter(({ sql }) => sql.includes(registrationPrefix("p1-x"))),
      "x's parts are never read",
    ).toEqual([]);
  });

  it("stops showing a draft when its parent scenario is asked for", async () => {
    const get = createStore();
    get().loadRecord("p1", "s");
    await until(() => get().recordStatus === "ready", "the record loaded");
    get().showScenario("x");
    await until(() => get().record?.scenario === "x", "x is shown");
    get().shownDraftId = "draft-1";

    get().showScenario("x");

    expect(get().shownDraftId, "the draft of x is no longer shown").toBeNull();
    expect(get().record!.scenario).toBe("x");
  });

  it("keeps the revisions a refresh found while a scenario switch was under way", async () => {
    const get = createStore();
    get().loadRecord("p1", "s");
    await until(() => get().recordStatus === "ready", "the record loaded");
    const held = deferred<void>();
    api.putRegistration.mockImplementation(
      async (_project: string, name: string, request: RegistrationRequest) => {
        if (name === viewRegistrationName("p1-x")) await held.promise;
        return registration(name, request);
      },
    );
    api.listRevisions.mockImplementation(async (project: string) => {
      const found = revisionsOf(project);
      found.revisions.push({
        id: "p1-run",
        parent: "p1-root",
        status: "committed",
        kind: null,
        meta: {},
      });
      found.references.push({
        name: "run",
        kind: "result",
        revision: "p1-run",
        base: "root",
        label: "run",
        description: null,
      });
      return found;
    });

    get().showScenario("x");
    await get().refreshRevisions();
    held.resolve();
    await until(() => get().record?.scenario === "x", "x is shown");

    const revisions = get().record!.info.revisions;
    expect(
      revisions.map((revision) => revision.name),
      "the refresh's run stays",
    ).toContain("run");
    expect(revisions.find((revision) => revision.name === "x")?.open).toBe(true);
  });

  it("counts attributes written by the opened result, even when its scenario has the same views", async () => {
    const get = createStore();
    api.listRevisions.mockImplementation(async (project: string) => {
      const found = revisionsOf(project);
      found.references[0] = { ...found.references[0], name: "run", kind: "result" };
      return found;
    });
    api.putRegistration.mockImplementation(
      async (_project: string, name: string, request: RegistrationRequest) => ({
        ...registration(name, request),
        views: { attributes: ["p", "p_nom_opt", "p_max_pu"] },
        manifest: {
          schema: {},
          files: {
            attributes:
              name === viewRegistrationName("counts-x") ? ["p", "p_nom_opt"] : ["p_max_pu"],
          },
        },
      }),
    );
    get().loadRecord("counts", "s");
    await until(() => get().recordStatus === "ready", "the record loaded");
    const result = () => get().record!.info.revisions.find((item) => item.name === "run");
    expect(result()?.open).toBe(false);
    get().showScenario("run");
    await until(() => get().record?.scenario === "run", "the result opened");
    expect(result()).toMatchObject({ open: true, results: ["p", "p_nom_opt"] });
    get().showScenario("root");
    await until(() => get().record?.scenario === "root", "the scenario reopened");
    expect(result()?.results).toEqual(["p", "p_nom_opt"]);
  });

  it("closes a scenario's change drawer when another scenario is picked, and keeps it for the same one", async () => {
    const get = createStore();
    get().loadRecord("p1", "s");
    await until(() => get().recordStatus === "ready", "the record loaded");
    get().showScenario("x");
    await until(() => get().record?.scenario === "x", "x is shown");
    const open = { scenario: "x", attribute: "capital_cost" };

    Object.assign(get(), { scenarioChange: open });
    get().showScenario("x");
    expect(get().scenarioChange, "picking the scenario whose change is open keeps it").toEqual(
      open,
    );

    get().showScenario("y");
    expect(get().scenarioChange, "picking another scenario closes it").toBeNull();
  });

  it("keeps another scenario's change drawer when the shown scenario is read again", async () => {
    const get = createStore();
    get().loadRecord("p1", "s");
    await until(() => get().recordStatus === "ready", "the record loaded");
    get().showScenario("x");
    await until(() => get().record?.scenario === "x", "x is shown");
    const open = { scenario: "y", attribute: "capital_cost" };

    Object.assign(get(), { scenarioChange: open });
    get().showScenario("x", { reload: true });
    expect(get().scenarioChange, "a reload is not a pick").toEqual(open);
  });

  it("reads the shown scenario again when a refresh finds its reference moved", async () => {
    const get = createStore();
    get().loadRecord("p1", "s");
    await until(() => get().recordStatus === "ready", "the record loaded");
    get().showScenario("x");
    await until(() => get().record?.scenario === "x", "x is shown");
    api.listRevisions.mockImplementation(async (project: string) => {
      const found = revisionsOf(project);
      found.revisions.push({
        id: "p1-x2",
        parent: "p1-x",
        status: "committed",
        kind: null,
        meta: {},
      });
      found.references = found.references.map((reference) =>
        reference.name === "x" ? { ...reference, revision: "p1-x2" } : reference,
      );
      return found;
    });

    await get().refreshRevisions();
    await until(() => get().record?.handle.revision === "p1-x2", "x is read at its new revision");

    expect(get().record!.scenario).toBe("x");
    expect(get().record!.info.revisions.find((revision) => revision.name === "x")?.id).toBe(
      "p1-x2",
    );
  });

  it("opens the new revision of a scenario whose switch began before the refresh found it", async () => {
    const get = createStore();
    get().loadRecord("p1", "s");
    await until(() => get().recordStatus === "ready", "the record loaded");
    const held = deferred<void>();
    api.putRegistration.mockImplementation(
      async (_project: string, name: string, request: RegistrationRequest) => {
        if (name === viewRegistrationName("p1-x")) await held.promise;
        return registration(name, request);
      },
    );
    api.listRevisions.mockImplementation(async (project: string) => {
      const found = revisionsOf(project);
      found.revisions.push({
        id: "p1-x2",
        parent: "p1-x",
        status: "committed",
        kind: null,
        meta: {},
      });
      found.references = found.references.map((reference) =>
        reference.name === "x" ? { ...reference, revision: "p1-x2" } : reference,
      );
      return found;
    });

    get().showScenario("x");
    await get().refreshRevisions();
    held.resolve();
    await until(() => get().record?.handle.revision === "p1-x2", "x is read at its new revision");

    expect(get().record!.scenario).toBe("x");
    expect(get().switchingScenario).toBeNull();
  });

  it("gives a run result what every step of its run merged before it solved", async () => {
    const get = createStore();
    get().loadRecord("p1", "s");
    await until(() => get().recordStatus === "ready", "the record loaded");
    api.listRevisions.mockImplementation(async (project: string) => {
      const found = revisionsOf(project);
      const step = (id: string, parent: string, meta: Record<string, unknown>) =>
        ({ id, parent, status: "committed", kind: null, meta }) as const;
      found.revisions.push(
        step("p1-cluster", "p1-root", {}),
        step("p1-expansion", "p1-cluster", {
          playbook: { aggregation: { snapshot: "seg_730", bus: "country" } },
        }),
      );
      found.references.push({
        name: "run",
        kind: "result",
        revision: "p1-expansion",
        base: "root",
        label: "run",
        description: null,
      });
      return found;
    });

    await get().refreshRevisions();

    const revisions = get().record!.info.revisions;
    expect(revisions.find((revision) => revision.name === "run")?.aggregation).toEqual({
      snapshot: ["seg_730"],
      bus: ["country"],
    });
    expect(
      revisions.find((revision) => revision.name === "x")?.aggregation,
      "a scenario is no solve",
    ).toBeNull();
  });

  it("registers the diff of a scenario that a refresh found, so its changes can be read", async () => {
    const get = createStore();
    get().loadRecord("p1", "s");
    await until(() => get().recordStatus === "ready", "the record loaded");
    expect(get().record!.handle.diffs.has("z"), "z does not exist yet").toBe(false);
    api.listRevisions.mockImplementation(async (project: string) => {
      const found = revisionsOf(project);
      found.revisions.push({
        id: "p1-z",
        parent: "p1-root",
        status: "committed",
        kind: null,
        meta: {},
      });
      found.references.push({
        name: "z",
        kind: "scenario",
        revision: "p1-z",
        base: "root",
        label: "z",
        description: null,
      });
      return found;
    });

    await get().refreshRevisions();

    expect(get().record!.handle.diffs.has("z"), "z has a diff registration").toBe(true);
    expect(
      api.putRegistration.mock.calls.some(
        ([, , request]) => request.kind === "diff" && request.after === "p1-z",
      ),
      "the diff of z was registered",
    ).toBe(true);
  });

  it.each(["load", "switch"])(
    "stops a pending %s while the next project is being looked up",
    async (operation) => {
      const get = createStore();
      if (operation === "switch") {
        get().loadRecord("pa", "s");
        await until(() => get().recordStatus === "ready", "the record loaded");
      }
      const held = deferred<void>();
      api.putRegistration.mockClear();
      api.putRegistration.mockImplementation(
        async (_project: string, name: string, request: RegistrationRequest) => {
          await held.promise;
          return registration(name, request);
        },
      );
      if (operation === "switch") get().showScenario("x");
      else get().loadRecord("pa", "s");
      await until(() => api.putRegistration.mock.calls.length > 0, "registration started");
      get().clearRecord();
      held.resolve();
      await settle();
      expect(get().record).toBeNull();
      expect(get().recordRequest).toBeUndefined();
      expect(get().recordStatus).toBe("idle");
      expect(get().switchingScenario).toBeNull();
    },
  );

  it("keeps the record asked for last when an earlier load answers late", async () => {
    const error = vi.spyOn(console, "error");
    const get = createStore();
    const held = deferred<void>();
    api.listRevisions.mockImplementation(async (project: string) => {
      if (project === "pa") await held.promise;
      return revisionsOf(project);
    });

    get().loadRecord("pa", "s");
    get().loadRecord("pb", "s");
    await until(() => get().recordStatus === "ready", "the record loaded");
    held.resolve();
    await settle();

    expect(get().record!.handle.project).toBe("pb");
    expect(
      api.putRegistration.mock.calls.filter(([project]) => project === "pa"),
      "nothing is registered for the load that was overtaken",
    ).toEqual([]);
    expect(session.queries.filter(({ attached }) => attached === "pa")).toEqual([]);
    expect(error, "an overtaken load is dropped, not reported").not.toHaveBeenCalled();
  });

  it("doesn't load the project of a reconnect that answers after another project was asked for", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const get = createStore();
    api.listStores.mockRejectedValue(new Error("The server is unreachable"));
    get().loadRecord("pa", "s");
    await until(() => get().recordStatus === "error", "pa failed");
    const held = deferred<void>();
    api.openSession.mockImplementation(async (project: string) => {
      await held.promise;
      return openedSession(project, 2);
    });

    get().reconnect();
    get().loadRecord("pb", "s");
    await until(() => get().recordStatus === "error", "pb failed");
    held.resolve();
    await settle();

    expect(get().recordRequest, "the reconnect leaves pb asked for").toBe("pb\ns");
    expect(api.listStores.mock.calls.map(([project]) => project)).toEqual(["pa", "pb"]);
  });
});
