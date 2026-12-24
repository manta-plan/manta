// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it, vi } from "vitest";
import type { DraftAttributeChange } from "../../project/lib/draft-scenarios";
import { RecordHandle } from "../../project/lib/record-server/handle";
import { loadDraftBase, periodsRead, SERIES_READ_ENTITIES } from "../scenarios/save-sql";

const filter: DraftAttributeChange = {
  id: "c1",
  kind: "attribute",
  attribute: "p_max_pu",
  target: { kind: "filter", ctype: "Generator", carrier: "wind", location: null },
  op: "multiply",
  value: 2,
};

function handleAnswering(answer: (sql: string) => unknown[]) {
  const sqls: string[] = [];
  const handle = new RecordHandle("project", "store", "base", new Map());
  vi.spyOn(handle, "serverQuery").mockImplementation(async (sql: string) => {
    sqls.push(sql);
    return answer(sql) as never[];
  });
  return { handle, sqls };
}

describe("reading a draft's parent for a save", () => {
  it("matches each filter in the periods it holds, and one without, active in the period shown", async () => {
    const { handle, sqls } = handleAnswering(() => [
      { id: "c1", entity: "late" },
      { id: "c2", entity: "early" },
    ]);
    const builtFor2050: DraftAttributeChange = {
      ...filter,
      target: {
        kind: "filter",
        ctype: "Generator",
        carrier: "wind",
        location: null,
        periods: ["2050"],
        scope: "built",
      },
    };

    const base = await loadDraftBase(
      handle,
      [builtFor2050, { ...filter, id: "c2", op: "set" }],
      ["2030", "2040", "2050"],
      "2030",
    );

    const [matches] = sqls;
    expect(matches, "one query for every filter").toContain("UNION ALL");
    expect(matches, "c1 is what is built in 2050").toContain(
      "SELECT 'c1' AS id, e.entity FROM entities e WHERE e.in_period AND e.ctype = 'Generator' AND ((e.extendable AND e.build_year_unset) OR (e.build_year > 2040 AND e.build_year <= 2050 AND 2050 < e.build_year + e.lifetime))",
    );
    expect(
      matches,
      "c2, without periods or scope, is what is active in the period shown",
    ).toContain(
      "SELECT 'c2' AS id, e.entity FROM entities e WHERE e.in_period AND e.ctype = 'Generator' AND (e.build_year <= 2030 AND 2030 < e.build_year + e.lifetime)",
    );
    expect(base.matches).toEqual({ c1: ["late"], c2: ["early"] });
  });

  it("matches a list on the names it holds, quoted, whatever its period", async () => {
    const { handle, sqls } = handleAnswering(() => [{ id: "c1", entity: "O'Neill wind" }]);
    const list: DraftAttributeChange = {
      ...filter,
      op: "set",
      target: {
        kind: "entities",
        entities: ["O'Neill wind", "gone"],
        ctype: "Generator",
        period: "2050",
      },
    };

    const base = await loadDraftBase(handle, [list], ["2030", "2050"], "2030");

    expect(sqls[0], "the names, quoted, and no period condition").toContain(
      "SELECT 'c1' AS id, e.entity FROM entities e WHERE e.entity IN ('O''Neill wind', 'gone')\n    ORDER BY",
    );
    expect(base.matches, "only the names the parent has").toEqual({ c1: ["O'Neill wind"] });
  });

  it("reads the matched entities, the constants and the series of the entities that hold one", async () => {
    const { handle, sqls } = handleAnswering((sql) => {
      if (sql.includes("AS id, e.entity"))
        return [
          { id: "c1", entity: "w1" },
          { id: "c1", entity: "w2" },
        ];
      if (sql.includes("attribute_summary"))
        return [
          { entity: "w1", attribute: "p_max_pu", constant: null, isSeries: true },
          { entity: "w2", attribute: "p_max_pu", constant: 0.4, isSeries: false },
        ];
      return [
        { entity: "w1", period: 2030, timestep: "2030-01-01T00:00:00", value: 0.1 },
        { entity: "w1", period: 2030, timestep: "2030-01-01T01:00:00", value: 0.2 },
      ];
    });

    const base = await loadDraftBase(handle, [filter], ["2030"], "2030");

    expect(base.matches).toEqual({ c1: ["w1", "w2"] });
    expect(base.stored).toEqual({
      "w1\np_max_pu": {
        series: [
          {
            period: 2030,
            timesteps: ["2030-01-01T00:00:00", "2030-01-01T01:00:00"],
            values: [0.1, 0.2],
          },
        ],
      },
      "w2\np_max_pu": { constant: 0.4 },
    });
    expect(sqls[0], "the matches are the active entities").toContain("e.in_period");
    expect(sqls[2], "only the entity with a series is read from the view").toContain(
      "a.entity IN ('w1')",
    );
    expect(sqls[2]).toContain("a.snapshot.period");
    expect(sqls[2]).toContain("a.snapshot.timestep");
  });

  it("reads the series of many entities in reads of at most SERIES_READ_ENTITIES, and keeps every series", async () => {
    const names = Array.from({ length: SERIES_READ_ENTITIES * 2 + 3 }, (_, index) => `w${index}`);
    const { handle, sqls } = handleAnswering((sql) => {
      if (sql.includes("AS id, e.entity")) return names.map((entity) => ({ id: "c1", entity }));
      if (sql.includes("attribute_summary"))
        return names.map((entity) => ({
          entity,
          attribute: "p_max_pu",
          constant: null,
          isSeries: true,
        }));
      return [...sql.matchAll(/'(w\d+)'/g)].map(([, entity]) => ({
        entity,
        period: 2030,
        timestep: "2030-01-01T00:00:00",
        value: 1,
      }));
    });

    const base = await loadDraftBase(handle, [filter], ["2030"], "2030");

    const reads = sqls.filter((sql) => sql.includes("a.snapshot.timestep"));
    expect(
      reads.map((sql) => (sql.match(/'w\d+'/g) ?? []).length),
      "each read names no more than the limit",
    ).toEqual([SERIES_READ_ENTITIES, SERIES_READ_ENTITIES, 3]);
    expect(Object.keys(base.stored), "every entity's series is kept").toHaveLength(names.length);
  });

  it("reads the timestep of a snapshot without period", async () => {
    const { handle, sqls } = handleAnswering((sql) => {
      if (sql.includes("attribute_summary"))
        return [{ entity: "w1", attribute: "p_max_pu", constant: null, isSeries: true }];
      return [];
    });

    await loadDraftBase(
      handle,
      [
        {
          ...filter,
          target: {
            kind: "entity",
            entity: "w1",
            ctype: "Generator",
            carrier: null,
            location: null,
          },
        },
      ],
      [""],
      "",
    );

    expect(sqls.at(-1)).toContain("a.snapshot.timestep");
    expect(sqls.at(-1)).not.toContain("snapshot.period");
  });

  it.each([
    ["without periods", {}, ["2030"]],
    ["active in every period", { periods: ["2030", "2040"], scope: "active" }, ["2030", "2040"]],
    ["with periods but no scope", { periods: ["2040"] }, ["2030", "2040"]],
  ] as const)("reads no value for a set of a filter %s", async (_, held, periods) => {
    const { handle, sqls } = handleAnswering((sql) =>
      sql.includes("AS id, e.entity") ? [{ id: "c1", entity: "w1" }] : [],
    );
    const set = {
      ...filter,
      op: "set",
      target: { ...filter.target, ...held } as DraftAttributeChange["target"],
    } as const;

    const base = await loadDraftBase(handle, [set], periods, periods[0]);

    expect(sqls, "only the matched entities").toHaveLength(1);
    expect(base.periods).toEqual(periods);
  });

  it("reads the values for a set active in some periods, which keeps the others' snapshots", async () => {
    const { handle, sqls } = handleAnswering((sql) =>
      sql.includes("AS id, e.entity") ? [{ id: "c1", entity: "w1" }] : [],
    );
    const activeIn2040: DraftAttributeChange = {
      ...filter,
      op: "set",
      target: {
        ...filter.target,
        periods: ["2040"],
        scope: "active",
      } as DraftAttributeChange["target"],
    };

    await loadDraftBase(handle, [activeIn2040], ["2030", "2040"], "2030");

    expect(sqls[1], "the stored values of the matched entity").toContain("attribute_summary");
  });
});

const activeIn = (periods: string[], overrides: Partial<DraftAttributeChange> = {}) =>
  ({
    ...filter,
    target: {
      kind: "filter",
      ctype: "Generator",
      carrier: "wind",
      location: null,
      periods,
      scope: "active",
    },
    ...overrides,
  }) as DraftAttributeChange;

describe("the periods a save reads of a series", () => {
  const all = ["2030", "2040", "2050"];

  it("is the union of the periods the changes rewrite", () => {
    const read = periodsRead([activeIn(["2030"]), activeIn(["2050", "2030"])], all);

    expect([...read!].sort()).toEqual(["2030", "2050"]);
  });

  it("is every period when any change rewrites whole series", () => {
    const built = {
      ...filter,
      target: { ...filter.target, scope: "built", periods: ["2030"] },
    } as DraftAttributeChange;

    expect(
      periodsRead([activeIn(["2030"]), built], all),
      "a built scope rewrites whole series",
    ).toBeNull();
    expect(
      periodsRead([activeIn(all)], all),
      "active in every period rewrites whole series",
    ).toBeNull();
    expect(
      periodsRead([activeIn(["2030"]), filter], all),
      "a filter without periods rewrites whole series",
    ).toBeNull();
  });

  it("asks the view for those periods only, and for every period otherwise", async () => {
    const answer = (sql: string) => {
      if (sql.includes("AS id, e.entity")) return [{ id: "c1", entity: "w1" }];
      if (sql.includes("attribute_summary"))
        return [{ entity: "w1", attribute: "p_max_pu", constant: null, isSeries: true }];
      return [];
    };
    const subset = handleAnswering(answer);
    await loadDraftBase(subset.handle, [activeIn(["2030"])], all, "2030");
    const whole = handleAnswering(answer);
    await loadDraftBase(whole.handle, [activeIn(all)], all, "2030");

    expect(subset.sqls.at(-1)).toContain("CAST(a.snapshot.period AS VARCHAR) IN ('2030')");
    expect(whole.sqls.at(-1)).not.toContain("a.snapshot.period AS VARCHAR");
  });
});
