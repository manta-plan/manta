// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { afterEach, describe, expect, it, vi } from "vitest";
import {
  applyChanges,
  defaultScope,
  draftScenarioOptions,
  isChangeable,
  loadProjectDrafts,
  saveProjectDrafts,
  toChangeSet,
  type DraftAttributeChange,
  type DraftChange,
  type DraftScenario,
} from "../../project/lib/draft-scenarios";
import { expandChanges, storedKey } from "../../project/lib/draft-expansion";
import { RecordHandle } from "../../project/lib/record-server/handle";
import type { Revision, ScenarioChangeSummary } from "../../project/lib/record-server/types";
import {
  loadEntityPeriods,
  loadDraftFigures,
  loadFilterOptions,
  loadMatches,
  loadPeriodOptions,
  valueKey,
} from "../scenarios/change-sql";
import {
  draftNotAppliedWords,
  filterWords,
  listWords,
  opWords,
  periodWords,
  plural,
  savedChangeWords,
  snapshotWords,
} from "../scenarios/change-wording";
import { draftParent } from "../scenarios/draft-parent";
import { levelFilterTarget } from "../scenarios/level-target";
import { beforeAfter } from "../scenarios/use-draft-figures";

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

const listChange: DraftChange = {
  id: "c5",
  kind: "attribute",
  attribute: "capital_cost",
  target: { kind: "entities", entities: ["g1", "g2"], ctype: "Generator", period: "2040" },
  op: "multiply",
  value: 1.3,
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

  it.each(["built", "active"] as const)("hands the backend a filter's stored scope %s", (scope) => {
    const [c1] = draft.changes as DraftAttributeChange[];
    const scoped = { ...c1, target: { ...c1.target, scope } } as DraftAttributeChange;
    expect(toChangeSet({ ...draft, changes: [scoped] }).changes[0]).toMatchObject({
      where: { ctype: "Generator", carrier: "solar", scope },
    });
  });

  it("hands the backend a list as the entities it names, without its period", () => {
    const set = toChangeSet({ ...draft, changes: [listChange] });
    expect(set.changes).toEqual([
      { attribute: "capital_cost", where: { entities: ["g1", "g2"] }, op: "multiply", value: 1.3 },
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

  it("reads a filter stored with the one period it was counted in as applying to that period", () => {
    const filterChange = (target: object) => ({
      id: "c1",
      kind: "attribute",
      attribute: "capital_cost",
      target: { kind: "filter", ctype: "Generator", carrier: null, location: null, ...target },
      op: "multiply",
      value: 0.6,
    });
    const items = new Map([
      [
        "manta-draft-scenarios-v1",
        JSON.stringify({ project: [{ ...draft, changes: [filterChange({ period: "2050" })] }] }),
      ],
    ]);
    vi.stubGlobal("localStorage", { getItem: (key: string) => items.get(key) ?? null });

    expect(loadProjectDrafts("project")[0].changes).toEqual([filterChange({ periods: ["2050"] })]);
  });

  it("reads a list stored with its period as it was stored", () => {
    const items = new Map([
      [
        "manta-draft-scenarios-v1",
        JSON.stringify({ project: [{ ...draft, changes: [listChange] }] }),
      ],
    ]);
    vi.stubGlobal("localStorage", { getItem: (key: string) => items.get(key) ?? null });

    expect(loadProjectDrafts("project")[0].changes, "a list keeps its period").toEqual([
      listChange,
    ]);
  });

  it("keeps a filter stored with one period setting the whole of a time series, as it did then", () => {
    const old = {
      id: "c1",
      kind: "attribute",
      attribute: "p_max_pu",
      target: { kind: "filter", ctype: "Generator", carrier: null, location: null, period: "2050" },
      op: "set",
      value: 0,
    };
    const items = new Map([
      ["manta-draft-scenarios-v1", JSON.stringify({ project: [{ ...draft, changes: [old] }] })],
    ]);
    vi.stubGlobal("localStorage", { getItem: (key: string) => items.get(key) ?? null });
    const series = [
      { period: 2030, timesteps: ["2030-01-01T00:00:00"], values: [1] },
      { period: 2050, timesteps: ["2050-01-01T00:00:00"], values: [2] },
    ];

    const { operations } = expandChanges(loadProjectDrafts("project")[0].changes, {
      matches: { c1: ["w1"] },
      stored: { [storedKey("w1", "p_max_pu")]: { series } },
      periods: ["2030", "2050"],
    });

    expect(operations).toEqual([{ op: "set", name: "p_max_pu", at: { entity: "w1" }, value: 0 }]);
  });
});

describe("draft logic", () => {
  it.each([
    ["capital_cost", "built"],
    ["p_nom_max", "built"],
    ["e_nom", "built"],
    ["lifetime", "built"],
    ["p_max_pu", "active"],
    ["marginal_cost", "active"],
    ["efficiency", "active"],
  ] as const)("changes %s of the entities %s in the periods by default", (attribute, scope) => {
    expect(defaultScope(attribute)).toBe(scope);
  });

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

  it.each([
    [[], "10", "11"],
    [["g1"], "20", "21"],
  ])(
    "starts an entity's value from the earlier filter changes that match it (%j)",
    (matched, before, after) => {
      const builtIn2050: DraftAttributeChange = {
        id: "c0",
        kind: "attribute",
        attribute: "p_nom",
        target: {
          kind: "filter",
          ctype: "Generator",
          carrier: null,
          location: null,
          periods: ["2050"],
          scope: "built",
        },
        op: "multiply",
        value: 2,
      };
      const single = {
        ...(draft.changes[1] as DraftAttributeChange),
        op: "add" as const,
        value: 1,
      };
      const withFilter = { ...draft, changes: [builtIn2050, single] };
      const figures = {
        matches: { c0: matched.length },
        matchedSingles: { c0: matched },
        values: { [valueKey("g1", "p_nom")]: { value: 10, isSeries: false } },
      };

      expect(beforeAfter(withFilter, single, figures, "+ 1")).toEqual({ before, after });
    },
  );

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

  it.each([
    [["g1", "g2"], "Generator", "2040", "2 Generators chosen in the table for 2040"],
    [["g1"], "Generator", "2040", "1 Generator chosen in the table for 2040"],
    [["b1", "b2"], "Bus", undefined, "2 Buses chosen in the table"],
  ])("words a list of %j %s in %s as %j", (entities, ctype, period, words) => {
    expect(listWords({ kind: "entities", entities, ctype, period })).toBe(words);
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

describe("a saved change's wording", () => {
  const summary = (overrides: Partial<ScenarioChangeSummary>): ScenarioChangeSummary => ({
    scenario: "s",
    attribute: "capital_cost",
    dim: "entity",
    subjects: 3,
    seriesRows: 0,
    ratio: 1.3,
    onlyBefore: null,
    onlyAfter: null,
    afters: 3,
    shiftMin: null,
    shiftMax: null,
    ratioMin: null,
    ratioMax: null,
    beforeVaries: [],
    ...overrides,
  });

  it("says before and after for one entity, whatever made the value", () => {
    const words = savedChangeWords(
      summary({ subjects: 1, afters: 1, onlyBefore: "100", onlyAfter: "130", ratio: 1.3 }),
      "EUR/MW",
    );
    expect(words.text).toBe("100 → 130");
    expect(words.title).toBe("Was 100 EUR/MW, now 130 EUR/MW");
  });

  it("shortens long values in the row and keeps them whole in the title", () => {
    const words = savedChangeWords(
      summary({ subjects: 1, afters: 1, onlyBefore: "947758.9752", onlyAfter: "1421638.4628" }),
    );
    expect(words.text).toMatch(/^948[Kk] → 1\.42[Mm]$/);
    expect(words.title).toContain("947,758.9752");
  });

  it("keeps small values whole in the title", () => {
    const words = savedChangeWords(
      summary({ subjects: 1, afters: 1, onlyBefore: "0.00001", onlyAfter: "0.00002" }),
    );
    expect(words.title).not.toMatch(/Was 0,/);
    expect(words.title).toContain("0.00001");
  });

  it("says set when the entities end at one value", () => {
    expect(savedChangeWords(summary({ afters: 1, onlyAfter: "130" })).text).toBe("= 130");
  });

  it("says add or subtract when every entity moved by the same amount", () => {
    expect(savedChangeWords(summary({ shiftMin: 5, shiftMax: 5 })).text).toBe("+ 5");
    expect(savedChangeWords(summary({ shiftMin: -2.5, shiftMax: -2.5 })).text).toBe("− 2.5");
  });

  it("says multiply when every entity moved by the same ratio", () => {
    expect(
      savedChangeWords(summary({ shiftMin: 10, shiftMax: 40, ratioMin: 1.3, ratioMax: 1.3 })).text,
    ).toBe("×1.3");
  });

  it("falls back to the median ratio when the entities moved differently, and for a series", () => {
    const mixed = savedChangeWords(
      summary({ shiftMin: 1, shiftMax: 9, ratioMin: 1.1, ratioMax: 2, ratio: 1.5 }),
    );
    expect(mixed.text).toBe("×1.5");
    expect(mixed.title).toMatch(/different amounts/);
    expect(savedChangeWords(summary({ seriesRows: 8760, ratio: 0.8 })).text).toBe("×0.8");
  });

  it.each([
    [["snapshot"], "a time series"],
    [["scenario"], "values per scenario"],
    [["scenario", "snapshot"], "values per scenario and a time series"],
  ])("says one value replaces what varied along %j", (dims, replaced) => {
    const one = savedChangeWords(
      summary({ subjects: 1, afters: 1, onlyAfter: "0.7", ratio: null, beforeVaries: dims }),
      "p.u.",
    );
    expect(one.text).toBe(`replaces ${replaced} with 0.7`);
    expect(one.title).toBe(`Replaces ${replaced} with 0.7 p.u.`);
  });

  it("says on how many one value replaces what varied", () => {
    const words = savedChangeWords(
      summary({ afters: 1, onlyAfter: "0.7", ratio: null, beforeVaries: ["snapshot"] }),
    );
    expect(words.title).toBe("Replaces a time series with 0.7 on 3 of them");
  });

  it("shows a changed word or flag as before and after", () => {
    expect(
      savedChangeWords(
        summary({ subjects: 1, afters: 1, onlyBefore: "false", onlyAfter: "true", ratio: null }),
      ).text,
    ).toBe("false → true");
  });
});

describe("a shown draft's note", () => {
  it("says the changes are not applied until saved, with their count", () => {
    const words = draftNotAppliedWords({ name: "wind", changes: [{}, {}] as never, amend: false });
    expect(words.text).toBe("wind (draft): changes not applied until saved");
    expect(words.title).toContain("wind has 2 changes");
  });

  it("says no changes yet for an empty draft, and scenario for an amend", () => {
    const words = draftNotAppliedWords({ name: "wind", changes: [], amend: true });
    expect(words.text).toBe("wind (scenario): changes not applied until saved");
    expect(words.title).toContain("wind has no changes yet");
  });
});

describe("period wording", () => {
  const periods = ["2030", "2040", "2050"];

  it.each([
    ["built", ["2050"], periods, " built in 2050"],
    ["built", ["2030", "2040"], periods, " built in 2030 or 2040"],
    ["built", ["before"], periods, " built before 2030"],
    ["built", ["before", "2040", "2050"], periods, " built before 2030 or in 2040 or 2050"],
    ["built", undefined, periods, " built in the period shown"],
    ["active", ["2030", "2050"], periods, " active in 2030 or 2050"],
    ["active", undefined, periods, " active in the period shown"],
    ["built", [""], [""], ""],
    ["active", ["b"], ["a", "b"], ""],
  ] as const)("words %s %j of %j as %j", (scope, chosen, record, words) => {
    expect(periodWords(scope, chosen, record)).toBe(words);
  });

  it.each([
    [null, ""],
    [["2040"], " only in the snapshots of 2040"],
    [["2030", "2040", "2050"], " only in the snapshots of 2030, 2040 and 2050"],
  ] as const)("words the snapshots of %j as %j", (narrowed, words) => {
    expect(snapshotWords(narrowed && new Set(narrowed))).toBe(words);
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
      {
        kind: "filter",
        ctype: "Generator",
        carrier: "it's",
        location: "A",
        periods: ["2040"],
        scope: "built",
      },
      ["2030", "2040"],
    );
    await loadDraftFigures(handle, draft.changes, ["2030", "2040"], "2030");
    const [matches, counts, stored] = sqls;
    expect(matches).toContain(
      "e.in_period AND e.ctype = 'Generator' AND ((e.extendable AND e.build_year_unset) OR (e.build_year > 2030 AND e.build_year <= 2040 AND 2040 < e.build_year + e.lifetime))",
    );
    expect(matches).toContain("e.carrier = 'it''s'");
    expect(matches).toContain("list_contains(e.locations, 'A')");
    expect(matches).toContain(handle.prefix);
    expect(counts).toContain(
      "SELECT 'c1' AS id, e.entity FROM entities e WHERE e.in_period AND e.ctype = 'Generator' AND (e.build_year <= 2030 AND 2030 < e.build_year + e.lifetime) AND e.carrier = 'solar'",
    );
    expect(stored).toContain("('g1', 'p_nom')");
    expect(stored).toContain("s.bus IS NULL");
  });
});

describe("an entity's build period", () => {
  const handleAnswering = (rows: { period: string }[]) => {
    const sqls: string[] = [];
    const handle = new RecordHandle("project", "store", "base", new Map());
    vi.spyOn(handle, "serverQuery").mockImplementation(async (sql: string) => {
      sqls.push(sql);
      return rows as never[];
    });
    return { handle, sqls };
  };

  it.each([
    ["built", [{ period: "2040" }], ["2040"]],
    ["built", [{ period: "2040" }, { period: "before" }], ["before", "2040"]],
    ["active", [{ period: "2040" }, { period: "2030" }], ["2030", "2040"]],
    ["built", [], []],
  ] as const)("reads %s %j as %j", async (scope, rows, expected) => {
    const { handle, sqls } = handleAnswering([...rows]);
    expect(await loadEntityPeriods(handle, "it's", ["2030", "2040"], scope)).toEqual(expected);
    expect(sqls[0]).toContain(
      scope === "built"
        ? "SELECT '2040' AS period WHERE EXISTS (SELECT 1 FROM entities e WHERE e.entity = 'it''s' AND ((e.extendable AND e.build_year_unset) OR (e.build_year > 2030 AND e.build_year <= 2040 AND 2040 < e.build_year + e.lifetime)))"
        : "SELECT '2040' AS period WHERE EXISTS (SELECT 1 FROM entities e WHERE e.entity = 'it''s' AND (e.build_year <= 2040 AND 2040 < e.build_year + e.lifetime))",
    );
    expect(sqls[0].includes("'before' AS period"), "only built offers before").toBe(
      scope === "built",
    );
  });

  it("offers the periods in which the filter matches some entity", async () => {
    const { handle, sqls } = handleAnswering([{ period: "2040" }]);
    const target = {
      kind: "filter",
      ctype: "Generator",
      carrier: "solar",
      location: null,
      scope: "built",
    } as const;
    expect(await loadPeriodOptions(handle, target, ["2030", "2040"])).toEqual(["2040"]);
    expect(sqls[0]).toContain(
      "SELECT 'before' AS period WHERE EXISTS (SELECT 1 FROM entities e WHERE e.in_period AND e.ctype = 'Generator' AND (NOT (e.extendable AND e.build_year_unset) AND e.build_year < 2030 AND 2030 < e.build_year + e.lifetime) AND e.carrier = 'solar')",
    );
  });

  it("offers the types, carriers and locations of the entities of the periods", async () => {
    const { handle, sqls } = handleAnswering([]);
    await loadFilterOptions(handle, ["2030", "2040"], { periods: ["2040"], scope: "built" });
    await loadFilterOptions(handle, ["2030", "2040"], { periods: ["2040"], scope: "active" });
    expect(sqls[0]).toContain(
      "WHERE e.in_period AND ((e.extendable AND e.build_year_unset) OR (e.build_year > 2030 AND e.build_year <= 2040 AND 2040 < e.build_year + e.lifetime))",
    );
    expect(sqls[1]).toContain(
      "WHERE e.in_period AND (e.build_year <= 2040 AND 2040 < e.build_year + e.lifetime)",
    );
  });
});

describe("draft figures by period", () => {
  it("counts each filter's matches and names the single-change entities among them", async () => {
    const sqls: string[] = [];
    const handle = new RecordHandle("project", "store", "base", new Map());
    vi.spyOn(handle, "serverQuery").mockImplementation(async (sql: string) => {
      sqls.push(sql);
      return [{ id: "a", n: 2, singles: ["g1"] }] as never[];
    });
    const change = (id: string): DraftChange => ({
      id,
      kind: "attribute",
      attribute: "capital_cost",
      target: {
        kind: "filter",
        ctype: "Generator",
        carrier: null,
        location: null,
        periods: ["2050"],
      },
      op: "multiply",
      value: 0.6,
    });

    const figures = await loadDraftFigures(
      handle,
      [change("a"), change("b"), draft.changes[1]],
      ["2030", "2050"],
      "2030",
    );

    expect(figures.matches, "b matches nothing").toEqual({ a: 2, b: 0 });
    expect(figures.matchedSingles).toEqual({ a: ["g1"], b: [] });
    expect(sqls[0], "only the entities of single changes are listed").toContain(
      "FILTER (WHERE entity IN ('g1'))",
    );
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
