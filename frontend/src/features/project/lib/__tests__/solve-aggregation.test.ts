// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import { aggregationText, metaAggregation, solveAggregation } from "../solve-aggregation";

describe("solveAggregation", () => {
  const lineage = { base: null, cluster: "base", expansion: "cluster", dispatch: "expansion" };
  const metaOf = new Map<string, Record<string, unknown>>([
    ["base", { playbook: { aggregation: { bus: "zone" } } }],
    ["cluster", {}],
    [
      "expansion",
      {
        playbook: {
          aggregation: { snapshot: "seg_730", bus: "country", entity: "technology_group" },
        },
      },
    ],
    ["dispatch", { playbook: { aggregation: { bus: "country", entity: "technology_group" } } }],
  ]);

  it("gathers what every step back to the scenario merged, each setting once", () => {
    expect(solveAggregation("dispatch", "base", lineage, metaOf)).toEqual({
      snapshot: ["seg_730"],
      bus: ["country"],
      entity: ["technology_group"],
    });
  });

  it("leaves out the scenario's own revision and those before it", () => {
    expect(solveAggregation("cluster", "base", lineage, metaOf)).toBeNull();
  });

  it("reports a missing step instead of presenting an incomplete history", () => {
    const incomplete = new Map(metaOf);
    incomplete.delete("expansion");
    expect(() => solveAggregation("dispatch", "base", lineage, incomplete)).toThrow(
      "Missing revision expansion in the history of result dispatch.",
    );
  });

  it("is null for a result whose steps merged nothing", () => {
    const unmerged = new Map([...metaOf].map(([id]) => [id, {}]));
    expect(solveAggregation("dispatch", "base", lineage, unmerged)).toBeNull();
  });

  it("keeps two settings of one dim, oldest first", () => {
    const regrouped = new Map(metaOf).set("dispatch", {
      playbook: { aggregation: { bus: "region" } },
    });
    expect(solveAggregation("dispatch", "base", lineage, regrouped)?.bus).toEqual([
      "country",
      "region",
    ]);
  });
});

describe("metaAggregation", () => {
  it("ignores aggregation metadata outside the playbook namespace", () => {
    const meta = { aggregation: { bus: "zone" } };
    expect(metaAggregation("r1", meta)).toBeNull();
    expect(
      metaAggregation("r1", { ...meta, playbook: { aggregation: { bus: "country" } } }),
    ).toEqual({
      bus: "country",
    });
  });

  it("reads the manta namespace of earlier results", () => {
    expect(metaAggregation("r1", { manta: { aggregation: { bus: "country" } } })).toEqual({
      bus: "country",
    });
  });

  it("allows unrelated playbook metadata", () => {
    expect(metaAggregation("r1", { playbook: { other: true } })).toBeNull();
  });

  it("refuses malformed playbook metadata", () => {
    expect(() => metaAggregation("r1", { playbook: null })).toThrow(
      "Revision r1 records its playbook metadata as null.",
    );
  });

  it("refuses an aggregation that is no object", () => {
    expect(() => metaAggregation("r1", { playbook: { aggregation: "country" } })).toThrow(
      'Revision r1 records its aggregation as "country".',
    );
  });

  it("refuses a setting that is no text", () => {
    expect(() => metaAggregation("r1", { playbook: { aggregation: { bus: 3 } } })).toThrow(
      "Revision r1 records 3 as the aggregation of bus.",
    );
  });
});

describe("aggregationText", () => {
  it("names the groups and explains the estimates at the original resolution", () => {
    expect(
      aggregationText({
        snapshot: ["seg_730"],
        bus: ["country"],
        entity: ["technology_group"],
      }),
    ).toBe(
      "This run grouped buses by `country`, assets by `technology_group`, and snapshots by `seg_730`.\n\n" +
        "Manta distributes the grouped results back to the original resolution using pre-set rules. Some values shown at the original resolution are therefore estimates.",
    );
  });

  it("only names the dimensions that were grouped", () => {
    expect(aggregationText({ snapshot: ["agg_3h"] })).toContain(
      "This run grouped snapshots by `agg_3h`.",
    );
  });

  it("joins two groups without a comma", () => {
    expect(aggregationText({ bus: ["country"], entity: ["technology_group"] })).toContain(
      "This run grouped buses by `country` and assets by `technology_group`.",
    );
  });
});
