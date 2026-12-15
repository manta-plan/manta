// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { afterEach, describe, expect, it, vi } from "vitest";
import {
  applyChanges,
  draftScenarioOptions,
  isChangeable,
  loadProjectDrafts,
  saveProjectDrafts,
  targetMatches,
  toChangeSet,
  type DraftChange,
  type DraftScenario,
} from "../../project/lib/draft-scenarios";
import { RecordHandle } from "../../project/lib/record-server/handle";
import type { Revision } from "../../project/lib/record-server/types";
import { loadDraftFigures, loadMatches } from "../scenarios/change-sql";
import { filterWords, opWords, plural } from "../scenarios/change-wording";
import { draftParent } from "../scenarios/draft-parent";
import { levelFilterTarget } from "../scenarios/level-target";

const draft: DraftScenario = {
  id: "d1",
  recordId: "rec",
  parent: "base",
  name: "Solar +30%",
  description: "why",
  createdAt: "",
  updatedAt: "",
  changes: [
    {
      id: "c1",
      kind: "attribute",
      attribute: "capital_cost",
      target: { kind: "filter", ctype: "Generator", carrier: "solar", location: null },
      op: "multiply",
      value: 1.3,
    },
    {
      id: "c2",
      kind: "attribute",
      attribute: "p_nom",
      target: {
        kind: "entity",
        entity: "g1",
        ctype: "Generator",
        carrier: null,
        location: "BE0 1",
      },
      op: "set",
      value: 5,
    },
    {
      id: "c3",
      kind: "new-entity",
      entity: "new gen",
      ctype: "Generator",
      carrier: "wind",
      buses: { attached: "b1" },
      values: { p_nom: 2 },
    },
  ],
};

describe("toChangeSet", () => {
  it("hands the backend the parent and each change in order", () => {
    const set = toChangeSet(draft);
    expect(set).toMatchObject({ version: 1, record: "rec", parent: "base", name: "Solar +30%" });
    expect(set.changes).toEqual([
      {
        attribute: "capital_cost",
        where: { ctype: "Generator", carrier: "solar" },
        op: "multiply",
        value: 1.3,
      },
      { attribute: "p_nom", where: { entity: "g1" }, op: "set", value: 5 },
      {
        op: "create",
        entity: "new gen",
        properties: { ctype: "Generator", carrier: "wind" },
        connections: [{ role: "attached", bus: "b1" }],
        values: { p_nom: 2 },
      },
    ]);
  });
});

describe("draft storage", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("keeps a draft with a multiply, an add and a set change across a reload", () => {
    const items = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => items.get(key) ?? null,
      setItem: (key: string, value: string) => void items.set(key, value),
    });

    const added: DraftScenario = {
      ...draft,
      changes: [
        ...draft.changes,
        {
          id: "c4",
          kind: "attribute",
          attribute: "marginal_cost",
          target: { kind: "filter", ctype: "Generator", carrier: "gas", location: null },
          op: "add",
          value: 4,
        },
      ],
    };

    saveProjectDrafts("project", [added]);

    expect(loadProjectDrafts("project"), "the draft comes back as it was saved").toEqual([added]);
    expect(loadProjectDrafts("other"), "another project has no drafts").toEqual([]);
  });
});

describe("draft logic", () => {
  it("applies changes in order and gives up without a base for multiply or add", () => {
    expect(
      applyChanges(10, [
        { op: "multiply", value: 2 },
        { op: "add", value: -4 },
      ]),
    ).toBe(16);
    expect(applyChanges(null, [{ op: "multiply", value: 2 }])).toBeNull();
    expect(
      applyChanges(null, [
        { op: "set", value: 3 },
        { op: "add", value: 1 },
      ]),
    ).toBe(4);
  });

  it("matches a filter on type, carrier and location, and an entity by name", () => {
    const subject = { entity: "g1", ctype: "Generator", carrier: "solar", locations: ["A"] };
    expect(
      targetMatches({ kind: "filter", ctype: "Generator", carrier: null, location: "A" }, subject),
    ).toBe(true);
    expect(
      targetMatches(
        { kind: "filter", ctype: "Generator", carrier: "wind", location: null },
        subject,
      ),
    ).toBe(false);
    expect(
      targetMatches(
        { kind: "entity", entity: "g1", ctype: "x", carrier: null, location: null },
        subject,
      ),
    ).toBe(true);
  });

  it("offers only changeable attributes", () => {
    expect(isChangeable({ dims: ["entity"], dtype: "float64" })).toBe(true);
    expect(isChangeable({ dims: ["entity", "connection"] })).toBe(false);
    expect(isChangeable({ dims: ["entity"], one_of: "a" })).toBe(false);
    expect(isChangeable({ dims: ["entity"], dtype: "string" })).toBe(false);
    expect(isChangeable(undefined)).toBe(false);
  });

  it("enables only options built on the shown scenario", () => {
    const rev = (name: string, parent: string | null): Revision =>
      ({ name, label: name, kind: "scenario", parent }) as Revision;
    const field = draftScenarioOptions([draft, { ...draft, id: "d2", parent: "other" }], {
      recordId: "rec",
      revisions: [rev("base", null), rev("other", "base")],
      shown: "base",
      newValue: "__new__",
    });
    expect(field.usable.map((item) => item.id)).toEqual(["d1"]);
    expect(field.options.find((o) => o.value === "__new__")?.disabled).toBeUndefined();
    expect(field.options.find((o) => o.value === "__new__:other")?.disabled).toBe(true);
    expect(field.options.find((o) => o.value === "saved:other")?.disabled).toBe(true);
    expect(field.hint).toBeDefined();
  });
});

describe("change wording", () => {
  it("words operations, filters and counts", () => {
    expect(opWords("multiply", 1.3)).toBe("multiply by 1.3");
    expect(opWords("add", -2, "MW")).toBe("add -2 MW");
    expect(opWords("set", 5, "MW")).toBe("set to 5 MW");
    expect(
      filterWords(
        { kind: "filter", ctype: "Generator", carrier: "solar", location: "BE0 1" },
        (c) => c.toUpperCase(),
      ),
    ).toBe("Generator SOLAR at BE0 1");
    expect(plural(1, "entity", "entities")).toBe("1 entity");
    expect(plural(1200, "entity", "entities")).toContain("entities");
  });

  it("defaults group levels without a type to Generator", () => {
    expect(levelFilterTarget({ kind: "all-entities" })).toMatchObject({ ctype: "Generator" });
    expect(levelFilterTarget({ kind: "carrier", ctype: "Load", carrier: "x" })).toMatchObject({
      ctype: "Load",
      carrier: "x",
    });
    expect(levelFilterTarget({ kind: "entity", entity: "e" })).toBeNull();
  });
});

describe("change SQL", () => {
  it("builds queries in the handle's revision, quoted and scoped to the period", async () => {
    const sqls: string[] = [];
    const handle = new RecordHandle("project", "store", "base", new Map());
    vi.spyOn(handle, "serverQuery").mockImplementation(async (sql: string) => {
      sqls.push(sql);
      return [];
    });
    await loadMatches(
      handle,
      { kind: "filter", ctype: "Generator", carrier: "it's", location: "A" },
      "2030",
    );
    await loadDraftFigures(handle, draft.changes, "2030");
    const [matches, counts, stored] = sqls;
    expect(matches).toContain("e.in_period AND e.ctype = 'Generator'");
    expect(matches).toContain("e.carrier = 'it''s'");
    expect(matches).toContain("list_contains(e.locations, 'A')");
    expect(matches).toContain(handle.prefix);
    expect(counts).toContain("VALUES ('c1', 'Generator', 'solar', NULL::VARCHAR)");
    expect(stored).toContain("('g1', 'p_nom')");
    expect(stored).toContain("s.bus IS NULL");
  });
});

describe("draft figures by period", () => {
  it("counts each filter in the period it holds and the rest in the period shown", async () => {
    const sqls: string[] = [];
    const handle = new RecordHandle("project", "store", "base", new Map());
    vi.spyOn(handle, "serverQuery").mockImplementation(async (sql: string) => {
      sqls.push(sql);
      return [];
    });
    const change = (id: string, period?: string): DraftChange => ({
      id,
      kind: "attribute",
      attribute: "capital_cost",
      target: { kind: "filter", ctype: "Generator", carrier: null, location: null, period },
      op: "multiply",
      value: 0.6,
    });

    await loadDraftFigures(handle, [change("a", "2050"), change("b")], "2030");

    const forA = sqls.find((sql) => sql.includes("VALUES ('a'"))!;
    const forB = sqls.find((sql) => sql.includes("VALUES ('b'"))!;
    expect(forA).toContain("2050");
    expect(forA).not.toContain("2030");
    expect(forB).toContain("2030");
    expect(forB).not.toContain("2050");
  });
});

describe("draftParent", () => {
  const revision = (name: string, kind: Revision["kind"], parent: string | null) =>
    ({
      name,
      id: name,
      kind,
      parent,
      label: name,
      description: "",
      open: true,
      results: [],
      aggregation: null,
    }) as Revision;
  const revisions = [
    revision("base", "scenario", null),
    revision("wind", "scenario", "base"),
    revision("run-1", "result", "wind"),
    revision("orphan-run", "result", null),
  ];

  it("starts a draft from the scenario shown, or the one a run result ran", () => {
    expect(draftParent(revisions, "wind")?.name).toBe("wind");
    expect(draftParent(revisions, "run-1")?.name, "a result's own scenario").toBe("wind");
  });

  it("offers no parent when the shown revision is a result without a scenario, or unknown", () => {
    expect(draftParent(revisions, "orphan-run")).toBeNull();
    expect(draftParent(revisions, "missing")).toBeNull();
    expect(draftParent(revisions, null)).toBeNull();
  });

  it("gives the dialog's scenario list the same current scenario the save uses", () => {
    const mine = {
      id: "d1",
      recordId: "r",
      parent: "wind",
      name: "Mine",
      description: "",
      changes: [],
    } as unknown as DraftScenario;
    const current = draftParent(revisions, "run-1")?.name ?? null;
    const field = draftScenarioOptions([mine], {
      recordId: "r",
      revisions,
      shown: current,
      newValue: "new",
    });
    expect(
      field.options.find((option) => option.value === "new")?.disabled,
      "new from wind",
    ).toBeUndefined();
    expect(
      field.usable.map((item) => item.id),
      "the draft on wind is usable from its result",
    ).toEqual(["d1"]);
  });
});
