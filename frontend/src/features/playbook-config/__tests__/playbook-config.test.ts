// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import type { PlaybookDetail } from "../../../utils/playbookTypes";
import {
  collectGroups,
  groupLabel,
  resolveSchema,
  seedDefaults,
  type SchemaGroup,
} from "../../../utils/jsonSchema";
import { buildSettings } from "../buildSettings";
import fixture from "../__fixtures__/playbook-detail.json";
import { getInitialSettings, getPlaybookSteps } from "../steps";
import { validateStep } from "../validation";

const playbook = fixture as unknown as PlaybookDetail;
const steps = getPlaybookSteps(playbook);
const step = (id: string) => steps.find((item) => item.id === id)!;

/** The playbook with `written` as the `with` of its `cluster` step. */
function withClusterWith(written: Record<string, unknown>): PlaybookDetail {
  const [cluster, ...rest] = playbook.doc.steps;

  return { ...playbook, doc: { ...playbook.doc, steps: [{ ...cluster, with: written }, ...rest] } };
}

const clusterWith = { name: "seg_${{ inputs.segments }}", segments: 12 };
const clusterStep = getPlaybookSteps(withClusterWith(clusterWith))[0];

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
    });
  });

  it("starts a run from a copy of the defaults of each block step", () => {
    const initial = getInitialSettings(playbook);

    expect(initial).toEqual(playbook.default_settings);
    expect(initial.cluster).not.toBe(playbook.default_settings.cluster);
  });

  it("starts a step without defaults from no settings, and leaves a nested playbook out", () => {
    const nested: PlaybookDetail = {
      ...playbook,
      default_settings: { plan: { cluster: { segments: 5 } } },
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

describe("validation", () => {
  it("accepts the default settings of every step", () => {
    for (const s of steps) {
      expect(validateStep(s, playbook.default_settings[s.id] ?? {})).toEqual([]);
    }
  });

  it("rejects a decimal n_hours", () => {
    const errors = validateStep(step("cluster"), { name: "hourly", n_hours: 2.5 });
    expect(errors.map((e) => e.path)).toContain("n_hours");
  });

  it("rejects an unknown key", () => {
    const errors = validateStep(step("cluster"), { name: "hourly", segments: 5, nope: 1 });
    expect(errors.map((e) => e.path)).toContain("nope");
  });

  it("rejects a missing required setting", () => {
    const errors = validateStep(step("cluster"), { segments: 5 });
    expect(errors.map((e) => e.path)).toContain("name");
  });

  it("rejects both n_hours and segments set, or neither", () => {
    const both = validateStep(step("cluster"), { name: "hourly", n_hours: 3, segments: 15 });
    const neither = validateStep(step("cluster"), { name: "hourly" });
    expect(both.map((e) => e.message)).toContain("Set exactly one of segments or n_hours");
    expect(neither.map((e) => e.message)).toContain("Set exactly one of segments or n_hours");
    expect(validateStep(step("cluster"), { name: "hourly", segments: 15 })).toEqual([]);
  });

  it("does not require a setting the playbook sets with `with`", () => {
    expect(validateStep(step("dispatch"), {})).toEqual([]);
    expect(validateStep(clusterStep, {})).toEqual([]);
  });

  it("checks the settings of a run together with the values that `with` writes out", () => {
    const errors = validateStep(clusterStep, { n_hours: 3 });

    expect(errors.map((e) => e.message)).toEqual(["Set exactly one of segments or n_hours"]);
    expect(
      validateStep(clusterStep, { n_hours: 3, segments: null }).map((e) => e.message),
      "a run cannot replace a value that `with` writes out",
    ).toEqual(["Set exactly one of segments or n_hours"]);
  });

  it("leaves a value that `with` sets through an expression to the backend", () => {
    const written = { name: "hourly", segments: "${{ inputs.segments }}" };
    const [cluster] = getPlaybookSteps(withClusterWith(written));

    expect(validateStep(cluster, {}), "the text of an expression is no integer").toEqual([]);
  });

  it.each<[string, Record<string, unknown> | undefined, string[]]>([
    [
      "counts an expression that gives a value as set",
      { segments: 12 },
      ["Set exactly one of segments or n_hours"],
    ],
    ["counts an expression that gives null as not set", { segments: null }, []],
    ["waits for the backend to evaluate an expression", undefined, []],
  ])("%s", (_case, resolved, messages) => {
    const written = { name: "hourly", segments: "${{ inputs.segments }}" };
    const [cluster] = getPlaybookSteps(withClusterWith(written));

    expect(validateStep(cluster, { n_hours: 3 }, resolved).map((e) => e.message)).toEqual(messages);
  });
});

describe("buildSettings", () => {
  it("keeps and validates a disabled group's settings when sending a run", () => {
    const load_shedding = { marginal_cost: 42, p_nom: 800, sign: 0.1 };
    const preparation = { add_load_shedding: false, load_shedding };
    const dispatch = { preparation };
    expect(validateStep(step("dispatch"), dispatch)).toEqual([]);
    expect(buildSettings(playbook, { dispatch }).dispatch.preparation).toEqual(preparation);
    expect(
      validateStep(step("dispatch"), {
        preparation: { ...preparation, load_shedding: { sign: 0 } },
      }).map((error) => error.path),
    ).toContain("preparation/load_shedding/sign");
  });

  it("keeps the default settings as they are", () => {
    expect(buildSettings(playbook, getInitialSettings(playbook))).toEqual(
      playbook.default_settings,
    );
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

  it("sends the block's default for a playbook default the user reset", () => {
    const settings = {
      ...getInitialSettings(playbook),
      // `segments` and the nested `horizon_hours` are reset: the playbook's defaults set both.
      cluster: { name: "hourly", n_hours: 3 },
      dispatch: { optimize_config: { overlap_hours: 12 }, preparation: { load_shedding: null } },
    };
    const built = buildSettings(playbook, settings);
    const horizon =
      playbook.blocks.rolling_horizon_dispatch.config_schema.$defs!
        .PyPSAOptimizeRollingHorizonConfig.properties!.horizon_hours;

    expect(built.cluster).toEqual({ name: "hourly", n_hours: 3, segments: null });
    expect(built.dispatch).toEqual({
      optimize_config: { overlap_hours: 12, horizon_hours: horizon.default },
      preparation: { load_shedding: null },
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
          options: { type: "object", properties: {}, "x-manta-enabled-by": key },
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
