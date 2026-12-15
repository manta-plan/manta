// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it, vi } from "vitest";
import type { DraftAttributeChange } from "../../project/lib/draft-scenarios";
import { RecordHandle } from "../../project/lib/record-server/handle";
import { loadDraftBase } from "../scenarios/save-sql";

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
  const inPeriodOf = (period: string, id: string): DraftAttributeChange => ({
    ...filter,
    id,
    target: { ...(filter.target as object), period } as DraftAttributeChange["target"],
  });

  it("matches each filter in the period it was counted in, whatever period is shown at save", async () => {
    const { handle, sqls } = handleAnswering((sql) =>
      sql.includes("VALUES ('c2'")
        ? [{ id: "c2", entity: "late" }]
        : [{ id: "c1", entity: "early" }],
    );

    const base = await loadDraftBase(
      handle,
      [inPeriodOf("2050", "c1"), { ...filter, id: "c2", op: "set" }],
      "2030",
    );

    const forC1 = sqls.find((sql) => sql.includes("VALUES ('c1'"))!;
    const forC2 = sqls.find((sql) => sql.includes("VALUES ('c2'"))!;
    expect(forC1, "a change that holds 2050 is read in 2050").toContain("2050");
    expect(forC1).not.toContain("2030");
    expect(forC2, "a change from before periods were kept takes the period shown").toContain(
      "2030",
    );
    expect(forC2).not.toContain("2050");
    expect(base.matches).toEqual({ c1: ["early"], c2: ["late"] });
  });

  it("reads the matched entities, the constants and the series of the entities that hold one", async () => {
    const { handle, sqls } = handleAnswering((sql) => {
      if (sql.includes("VALUES"))
        return [
          { id: "c1", entity: "w1" },
          { id: "c1", entity: "w2" },
        ];
      if (sql.includes("attribute_summary"))
        return [
          { entity: "w1", attribute: "p_max_pu", constant: null, seriesRows: 2 },
          { entity: "w2", attribute: "p_max_pu", constant: 0.4, seriesRows: 0 },
        ];
      return [
        { entity: "w1", period: 2030, timestep: "2030-01-01T00:00:00", value: 0.1 },
        { entity: "w1", period: 2030, timestep: "2030-01-01T01:00:00", value: 0.2 },
      ];
    });

    const base = await loadDraftBase(handle, [filter], "2030");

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
    expect(sqls[0], "the matches are of the period shown").toContain("e.in_period");
    expect(sqls[2], "only the entity with a series is read from the view").toContain(
      "a.entity IN ('w1')",
    );
    expect(sqls[2]).toContain("a.snapshot.period");
    expect(sqls[2]).toContain("a.snapshot.timestep");
  });

  it("reads the timestep of a snapshot without period", async () => {
    const { handle, sqls } = handleAnswering((sql) => {
      if (sql.includes("attribute_summary"))
        return [{ entity: "w1", attribute: "p_max_pu", constant: null, seriesRows: 1 }];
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
      "",
    );

    expect(sqls.at(-1)).toContain("a.snapshot.timestep");
    expect(sqls.at(-1)).not.toContain("snapshot.period");
  });

  it("reads no value for a set", async () => {
    const { handle, sqls } = handleAnswering(() => []);

    await loadDraftBase(handle, [{ ...filter, op: "set" }], "2030");

    expect(sqls, "only the matched entities").toHaveLength(1);
  });
});
