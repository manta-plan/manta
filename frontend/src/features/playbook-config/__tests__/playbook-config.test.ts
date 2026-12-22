// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import type { PlaybookDetail, RunSettings } from "../../../utils/playbookTypes";
import {
  blockedSettings,
  collectGroups,
  exclusiveGroups,
  groupLabel,
  resolveSchema,
  seedDefaults,
  type SchemaGroup,
} from "../../../utils/jsonSchema";
import { buildSettings } from "../buildSettings";
import fixture from "../__fixtures__/playbook-detail.json";
import { getInitialSettings, getPlaybookSteps } from "../steps";

const playbook = fixture as unknown as PlaybookDetail;
const validSettings: RunSettings = {
  cluster: { name: "seg_730", segments: 730 },
  expansion_overnight: { aggregation: { snapshot: "seg_730" } },
  expansion_myopic: { aggregation: { snapshot: "seg_730" } },
  dispatch: {
    optimize_config: { horizon_hours: 168, overlap_hours: 24 },
    preparation: { load_shedding: {} },
  },
};
const steps = getPlaybookSteps(playbook);
const step = (id: string) => steps.find((item) => item.id === id)!;

/** The playbook with `written` as the `with` of its `cluster` step. */
function withClusterWith(written: Record<string, unknown>): PlaybookDetail {
  const [cluster, ...rest] = playbook.doc.steps;

  return { ...playbook, doc: { ...playbook.doc, steps: [{ ...cluster, with: written }, ...rest] } };
}

describe("steps", () => {
  it("lists the top-level steps with the summary and schema of their block", () => {
    expect(steps.map((item) => [item.id, item.block])).toEqual([
      ["cluster", "time_partition"],
      ["expansion_overnight", "overnight_capacity_expansion"],
      ["expansion_myopic", "myopic_capacity_expansion"],
      ["dispatch", "rolling_horizon_dispatch"],
    ]);
    expect(step("cluster").summary).toBe(playbook.blocks.time_partition.summary);
    expect(step("cluster").configSchema).toBe(playbook.blocks.time_partition.config_schema);
    expect(step("dispatch").with).toBe(playbook.doc.steps[3].with);
    expect(step("dispatch").expressionInputs).toBe(playbook.expression_inputs.dispatch);
    expect(step("cluster").expressionInputs, "a step without expressions").toEqual({});
  });

  it("gives a nested playbook step no block and no schema", () => {
    const nested: PlaybookDetail = {
      ...playbook,
      doc: {
        ...playbook.doc,
        steps: [
          { id: "plan", if: null, playbook: playbook.doc, with: { mode: 1 }, inputs: "inherit" },
          ...playbook.doc.steps,
        ],
      },
    };

    expect(getPlaybookSteps(nested)[0]).toEqual({
      id: "plan",
      block: null,
      summary: null,
      configSchema: null,
      with: { mode: 1 },
      expressionInputs: {},
    });
  });

  it("starts a run from no settings for each block step", () => {
    expect(getInitialSettings(playbook)).toEqual({
      cluster: {},
      expansion_overnight: {},
      expansion_myopic: {},
      dispatch: {},
    });
  });

  it("leaves a nested playbook step out of the settings a run starts from", () => {
    const nested: PlaybookDetail = {
      ...playbook,
      doc: {
        ...playbook.doc,
        steps: [
          { id: "plan", if: null, playbook: playbook.doc, with: {}, inputs: null },
          playbook.doc.steps[0],
        ],
      },
    };

    expect(getInitialSettings(nested)).toEqual({ cluster: {} });
  });
});

describe("schema resolution", () => {
  const schema = step("expansion_myopic").configSchema!;
  const defs = schema.$defs ?? {};
  const optimize = defs.PyPSAOptimizeSchema.properties!;

  it("reads a typed list as an array and an untyped one as json", () => {
    const typed = { type: "array" as const, items: { type: "integer" as const } };
    expect(resolveSchema("periods", typed, {}).kind).toBe("array");
    expect(resolveSchema("options", { type: "array", items: {} }, {}).kind).toBe("json");
  });

  it("reads a nullable $ref as a nullable object", () => {
    const resolved = resolveSchema("transmission_losses", optimize.transmission_losses, defs);
    expect(resolved.kind).toBe("object");
    expect(resolved.nullable).toBe(true);
  });

  it("seeds a nullable group from its defaults", () => {
    const seeded = seedDefaults(defs._PyPSAOptimizeTransmissionLossesSchema.properties!, defs);
    const seededAggregation = seedDefaults(defs.Aggregation.properties!, defs);
    expect(seeded, "a constant is left out").toEqual({ segments: 2 });
    expect(seededAggregation, "a null default is left out").toEqual({ ungrouped: "keep" });
  });
});

describe("setting labels", () => {
  it.each([
    ["the title", { type: "boolean" as const, title: "Clip `p_max_pu`" }, "Clip `p_max_pu`"],
    ["the humanised key without a title", { type: "boolean" as const }, "Clip P Max Pu"],
  ])("use %s", (_case, property, label) => {
    expect(resolveSchema("clip_p_max_pu", property, {}).label).toBe(label);
  });
});

describe("exclusiveGroups", () => {
  it("reads the settings of which exactly one must be set from the schema", () => {
    expect(exclusiveGroups(step("cluster").configSchema!.allOf)).toEqual([["n_hours", "segments"]]);
  });

  it.each([
    ["no rules", undefined],
    ["a rule without `oneOf`", [{ description: "Give another `name`." }]],
    [
      "an option that takes two settings",
      [{ oneOf: [{ required: ["a", "b"] }, { required: ["c"] }] }],
    ],
  ])("finds no group in %s", (_case, rules) => {
    expect(exclusiveGroups(rules)).toEqual([]);
  });
});

describe("blockedSettings", () => {
  it.each([
    [{ segments: 12 }, [["n_hours", "segments"]]],
    [{ n_hours: 3, segments: null }, [["segments", "n_hours"]]],
    [{}, []],
  ] as const)("given %o, blocks %o", (settings: Record<string, unknown>, blocked) => {
    const found = blockedSettings([["n_hours", "segments"]], (key) => settings[key]);

    expect([...found]).toEqual(blocked);
  });
});

describe("buildSettings", () => {
  it("keeps the settings of a disabled group", () => {
    const preparation = { add_load_shedding: false, load_shedding: { marginal_cost: 42 } };

    expect(buildSettings(playbook, { dispatch: { preparation } }).dispatch).toEqual({
      preparation,
    });
  });

  it("keeps valid settings as they are", () => {
    expect(buildSettings(playbook, validSettings)).toEqual(validSettings);
  });

  it("drops unknown and const keys but keeps every step", () => {
    const settings = {
      ...getInitialSettings(playbook),
      cluster: { name: "hourly", segments: 5, bogus: 1 },
      expansion_overnight: {
        time_aggregation: "hourly",
        aggregation: { snapshot: "hourly" },
        optimize_config: { solver_name: "highs", assign_all_duals: true },
      },
    };
    const built = buildSettings(playbook, settings);
    expect(built.cluster).toEqual({ name: "hourly", segments: 5 });
    expect(built.expansion_overnight).toEqual({
      aggregation: { snapshot: "hourly" },
      optimize_config: { assign_all_duals: true },
    });
    expect(Object.keys(built)).toEqual(Object.keys(settings));
  });

  it("keeps an explicit null", () => {
    const settings = {
      ...getInitialSettings(playbook),
      cluster: { name: "hourly", segments: null, n_hours: 3 },
    };
    expect(buildSettings(playbook, settings).cluster).toEqual({
      name: "hourly",
      segments: null,
      n_hours: 3,
    });
  });

  it("leaves out the values that `with` sets", () => {
    const built = buildSettings(withClusterWith({ name: "seg_${{ inputs.segments }}" }), {
      cluster: { name: "hourly", segments: 24 },
    });

    expect(built.cluster).toEqual({ segments: 24 });
  });

  it("passes on settings for a key that is no block step", () => {
    expect(buildSettings(playbook, { gone: { a: 1 } })).toEqual({ gone: { a: 1 } });
  });
});

describe("group labels", () => {
  const label = (name: string, key: string, path: string[] = []) => {
    const schema = step(name).configSchema!;
    const defs = schema.$defs ?? {};
    let properties = schema.properties!;
    let property = properties[key];

    for (const next of path) {
      properties = resolveSchema(key, property, defs).schema.properties!;
      property = properties[next];
      key = next;
    }

    return groupLabel(resolveSchema(key, property, defs));
  };

  it("has no groups when a block has no $defs", () => {
    const schema = step("cluster").configSchema!;
    expect(schema.$defs).toBeUndefined();
    for (const [key, property] of Object.entries(schema.properties!)) {
      expect(resolveSchema(key, property, {}).kind).not.toBe("object");
    }
  });

  it("names groups after the def's title, not the property", () => {
    for (const name of ["expansion_overnight", "expansion_myopic"]) {
      expect(label(name, "optimize_config")).toBe("Optimisation");
    }
    // dispatch declares its own def for the same property: nothing is shared by name.
    expect(label("dispatch", "optimize_config")).toBe("Rolling Horizon Optimisation");

    for (const name of ["expansion_overnight", "expansion_myopic", "dispatch"]) {
      expect(label(name, "optimize_config", ["solver_options"])).toBe("HiGHS Solver Options");
    }
  });

  it("reads the def through a nullable anyOf", () => {
    expect(label("expansion_myopic", "optimize_config", ["transmission_losses"])).toBe(
      "Transmission Losses",
    );
  });

  it("falls back to the def name, without a leading underscore, when the def has no title", () => {
    const defs = {
      _FooSchema: { type: "object" as const, properties: { a: { type: "string" as const } } },
    };
    const resolved = resolveSchema("foo", { $ref: "#/$defs/_FooSchema" }, defs);
    expect(groupLabel(resolved)).toBe("FooSchema");
  });

  it("keeps the property's own label for an inline object", () => {
    const resolved = resolveSchema(
      "inline_thing",
      { type: "object", title: "Inline Thing", properties: { a: { type: "string" } } },
      {},
    );
    expect(groupLabel(resolved)).toBe("Inline Thing");
  });
});

describe("collectGroups", () => {
  it.each(["missing", "count"])("rejects a condition without a boolean sibling named %s", (key) => {
    expect(() =>
      collectGroups(
        {
          count: { type: "integer" },
          options: { type: "object", properties: {}, "x-enabled-by": key },
        },
        {},
      ),
    ).toThrow(`needs a boolean sibling named ${key}`);
  });

  const groupsOf = (name: string) => {
    const schema = step(name).configSchema!;
    return collectGroups(schema.properties ?? {}, schema.$defs ?? {});
  };

  type Tree = [string, string, Tree[]];
  const tree = (groups: SchemaGroup[]): Tree[] =>
    groups.map((g) => [g.path.join("/"), groupLabel(g.resolved), tree(g.children)]);

  it("nests each def's groups inside it in dispatch, in the order the block declares them", () => {
    expect(tree(groupsOf("dispatch"))).toEqual([
      ["aggregation", "Model Aggregation", []],
      ["preparation", "Model Preparation", [["preparation/load_shedding", "Load Shedding", []]]],
      [
        "optimize_config",
        "Rolling Horizon Optimisation",
        [
          ["optimize_config/transmission_losses", "Transmission Losses", []],
          ["optimize_config/solver_options", "HiGHS Solver Options", []],
        ],
      ],
    ]);
  });

  it.each(["expansion_overnight", "expansion_myopic"])("nests the groups of %s", (name) => {
    expect(tree(groupsOf(name))).toEqual([
      ["aggregation", "Model Aggregation", []],
      ["preparation", "Model Preparation", []],
      [
        "optimize_config",
        "Optimisation",
        [
          ["optimize_config/transmission_losses", "Transmission Losses", []],
          ["optimize_config/solver_options", "HiGHS Solver Options", []],
        ],
      ],
    ]);
  });

  it("gives cluster no groups", () => {
    expect(groupsOf("cluster")).toHaveLength(0);
  });
});
