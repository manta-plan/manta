// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { PlaybookConfigFormProps } from "../../../utils/playbookFormTypes";
import type {
  BlockConfigSchema,
  JsonSchemaProperty,
  StepSelection,
} from "../../../utils/playbookTypes";
import { RunNodeConfigForm } from "../components/run-node-config-form";
import { PlaybookConfigForm } from "../components/playbook-config-form";
import { issue, playbook, runDraft } from "../../playbook-config/__fixtures__/playbook";

const schema: BlockConfigSchema = {
  type: "object",
  properties: {
    clip_p_max_pu: {
      type: "number",
      title: "Clip `p_max_pu`",
      description: "Set `p_max_pu` below this value to zero.",
    },
    horizon: { type: "integer", title: "Horizon" },
    aggregation: { $ref: "#/$defs/Aggregation" },
    optimize_config: { $ref: "#/$defs/Optimisation" },
  },
  $defs: {
    Optimisation: {
      type: "object",
      title: "Optimisation",
      properties: {
        transmission_losses: { anyOf: [{ $ref: "#/$defs/Losses" }, { type: "null" }] },
      },
    },
    Losses: {
      type: "object",
      title: "Transmission Losses",
      properties: {
        segments: { type: "integer", default: 2, description: "Tangents for each line." },
      },
    },
    Aggregation: {
      type: "object",
      title: "Model Aggregation",
      description: "How to aggregate the model before it is optimised.",
      properties: { bus: { type: "string", title: "Bus" } },
    },
  },
};

function renderForm(props: Partial<PlaybookConfigFormProps> = {}): string {
  return renderToString(
    <PlaybookConfigForm
      idPrefix="step"
      onChange={() => {}}
      schema={schema}
      value={{}}
      {...props}
    />,
  );
}

const html = renderForm();

describe("PlaybookConfigForm", () => {
  it.each([undefined, false, true])("keeps the cost with add_load_shedding set to %s", (on) => {
    const form = renderForm({
      idPrefix: "dispatch",
      schema: playbook.blocks.rolling_horizon_dispatch.config_schema,
      value: {
        add_load_shedding: false,
        preparation: { add_load_shedding: on, load_shedding: { marginal_cost: 42 } },
      },
      written: { preparation: { load_shedding: {} } },
    });
    const group = form.match(/<fieldset[^>]*>.*?<\/fieldset>/s)?.[0];

    expect(group).toContain('id="dispatch.preparation.load_shedding.marginal_cost"');
    expect(group).toContain('value="42"');
    expect(group).not.toContain("load_shedding.enabled");
    expect(group?.includes('disabled=""')).toBe(on === false);
    expect(form.includes("Available when")).toBe(on === false);
  });

  it.each([
    [false, undefined, true],
    [true, undefined, false],
    ["${{ inputs.active }}", undefined, true],
    ["${{ inputs.active }}", { active: false }, true],
    ["${{ inputs.active }}", { active: true }, false],
  ] as const)(
    "uses the playbook switch %s resolved to %j for a scalar",
    (active, resolved, disabled) => {
      const form = renderForm({
        resolved,
        schema: {
          properties: {
            active: { type: "boolean", default: false },
            cost: { type: "number", "x-enabled-by": "active" },
          },
        },
        value: { active: true, cost: 12 },
        written: { active },
        expressions: typeof active === "string" ? { active: ["active"] } : {},
      });
      expect(form).toMatch(/<fieldset[^>]*>.*id="step.cost".*value="12".*<\/fieldset>/s);
      expect(/<fieldset[^>]*disabled=""/.test(form)).toBe(disabled);
    },
  );

  it("shows an attribute name in a label as code, the rest as text", () => {
    expect(html).toMatch(/>Clip <code class="font-mono">p_max_pu<\/code>/);
    expect(html, "no backtick reaches the page").not.toContain("`");
  });

  it("shows a setting's description behind an (i) icon, not under the input", () => {
    expect(html, "the accessible name has no backticks").toContain(
      'aria-label="About Clip p_max_pu"',
    );
    expect(html, "no footer paragraph repeats the description").not.toMatch(/<p[^>]*>Set /);
  });

  it.each<[string, JsonSchemaProperty, string]>([
    ["both bounds", { minimum: 1, maximum: 8784 }, "Must be at least 1 and at most 8784."],
    [
      "exclusive bounds",
      { exclusiveMinimum: 0, exclusiveMaximum: 1 },
      "Must be greater than 0 and less than 1.",
    ],
    [
      "a nullable setting",
      { anyOf: [{ type: "integer", minimum: 1 }, { type: "null" }] },
      "Must be at least 1.",
    ],
    [
      "a described setting",
      { description: "Hours to share.", minimum: 0 },
      "Hours to share.\n\nMust be at least 0.",
    ],
  ])("shows the limits of a setting in its tooltip: %s", (_case, property, text) => {
    const form = renderForm({
      schema: { properties: { overlap: { type: "integer", ...property } } },
    });

    expect(form).toContain('aria-label="About Overlap"');
    expect(form).toContain(text);
  });

  it.each([
    ["x-less-than", "Must be at least 0 and less than Horizon Hours."],
    ["x-at-most", "Must be at least 0 and at most Horizon Hours."],
  ])("names the setting that is the limit of another by %s, also in a group", (rule, text) => {
    const group: JsonSchemaProperty = {
      type: "object",
      properties: {
        horizon: { type: "integer", title: "Horizon Hours" },
        overlap: { type: "integer", minimum: 0 },
      },
      [rule]: { overlap: "horizon" },
    };

    expect(renderForm({ schema: group as BlockConfigSchema })).toContain(text);
    expect(renderForm({ schema: { properties: { group } } })).toContain(text);
  });

  it("gives a setting without a description no icon", () => {
    expect(html).not.toContain('aria-label="About Horizon"');
  });

  it("distinguishes an explicit None from the block default after reset", () => {
    const render = (preparation: Record<string, unknown>) =>
      renderForm({
        idPrefix: "expand",
        schema: playbook.blocks.overnight_capacity_expansion.config_schema,
        value: { preparation },
      });

    const selected = render({ clip_p_max_pu: null });
    expect(selected).toContain("Choose None to leave these values unchanged.");
    expect(selected).toContain(
      "None sets the value to null. Reset restores the block default (None).",
    );
    expect(selected).toMatch(/<input[^>]*aria-label="None for Clip p_max_pu"[^>]*checked=""/);
    expect(selected).not.toContain("Value set to None");
    expect(selected).toContain('aria-label="Reset to default for Clip p_max_pu"');

    const reset = render({});
    expect(reset).toMatch(
      /<input[^>]*id="expand\.preparation\.clip_p_max_pu"[^>]*placeholder="Default \(None\)"/,
    );
    expect(reset).not.toContain("Reset to default for Clip p_max_pu");
  });

  it.each([
    [{ segments: 730 }, "n_hours", "Reset Segments to use Hours per Block."],
    [{ n_hours: 3 }, "segments", "Reset Hours per Block to use Segments."],
  ] as const)(
    "names the active setting for %o and disables both controls",
    (value, key, message) => {
      const form = renderForm({
        idPrefix: "cluster",
        schema: playbook.blocks.time_partition.config_schema,
        value,
      });
      expect(form).toContain(message);
      expect(form).toMatch(new RegExp(`<input[^>]*disabled=""[^>]*id="cluster\\.${key}\\.null"`));
      expect(form).toMatch(new RegExp(`<input[^>]*disabled=""[^>]*id="cluster\\.${key}"`));
    },
  );

  it("cannot change a list while a setting that excludes it is set", () => {
    const form = renderForm({
      schema: {
        allOf: [{ oneOf: [{ required: ["hours"] }, { required: ["years"] }] }],
        properties: {
          hours: { type: "integer" },
          years: { type: "array", items: { type: "integer" }, default: [2030, 2040] },
        },
      },
      value: { hours: 3 },
    });

    expect(form.match(/aria-label="Years \d"[^>]*disabled=""/g)).toHaveLength(2);
    expect(form.match(/<button[^>]*disabled=""/g)).toHaveLength(3);
  });

  it.each([undefined, null, 12])(
    "uses the resolved blocker value %s without offering an impossible reset",
    (segments) => {
      const form = renderForm({
        idPrefix: "cluster",
        resolved: segments === undefined ? undefined : { segments },
        schema: playbook.blocks.time_partition.config_schema,
        written: { segments: "${{ inputs.count }}" },
        expressions: { segments: ["count"] },
      });

      expect(form.includes("Unavailable while Segments is set.")).toBe(segments === 12);
      expect(form).not.toContain("Reset Segments");
    },
  );

  it("shows a group's description beside its title", () => {
    const summary = html.match(/<summary[^>]*>(.*?)<\/summary>/s)?.[1] ?? "";
    expect(summary).toContain("Model Aggregation");
    expect(summary).toContain('aria-label="About Model Aggregation"');
  });

  it("draws a nested group inside its parent, with its own switch", () => {
    const optimisation = html.slice(html.indexOf(">Optimisation<"));
    const nested = optimisation.indexOf("Transmission Losses");
    expect(nested, "the nested group is drawn").toBeGreaterThan(0);
    expect(nested, "before its parent closes").toBeLessThan(optimisation.indexOf("</details>"));
    expect(optimisation).toContain('id="step.optimize_config.transmission_losses.enabled"');
  });

  it("fixes a setting that `with` sets in a nested group, and the switch of that group", () => {
    const written = { optimize_config: { transmission_losses: { segments: 5 } } };
    const fixed = renderForm({ written });
    const losses = fixed.slice(fixed.indexOf(">Transmission Losses<"));

    const enable =
      losses.match(
        /<input[^>]*id="step\.optimize_config\.transmission_losses\.enabled"[^>]*>/,
      )?.[0] ?? "";

    expect(enable, "the switch is on").toContain('checked=""');
    expect(enable, "and cannot be changed").toContain('disabled=""');
    expect(losses, "the value is read-only").toMatch(
      /aria-labelledby="step\.optimize_config\.transmission_losses\.segments"[^>]*>5</,
    );
    expect(losses).toContain("The playbook sets this value, so a run cannot change it.");
    expect(losses, "a lock, then an (i) icon with its description").toMatch(
      /aria-label="Why Segments is locked".*aria-label="About Segments"/,
    );
    expect(losses, "no input edits it").not.toMatch(
      /<input[^>]*id="step\.optimize_config\.transmission_losses\.segments"/,
    );
  });

  it.each([
    ["the evaluated value once resolved", { horizon: 24 }, ">24<"],
    ["the expression until resolved", undefined, ">${{ inputs.horizon }}<"],
  ])("shows a setting that an expression in `with` sets as %s", (_, resolved, shown) => {
    const html = renderForm({ resolved, written: { horizon: "${{ inputs.horizon }}" } });

    expect(html.slice(html.indexOf('aria-labelledby="step.horizon"'))).toContain(shown);
  });

  it.each<[string, JsonSchemaProperty, unknown[], string[]]>([
    ["picked items", { type: "string", enum: ["a", "b"] }, ["a", "b"], ["a", "b"]],
    ["typed items", { type: "integer" }, [2030, 2040], ["2030", "2040"]],
    ["objects", { type: "object" }, [{ bus: "a" }], ["{&quot;bus&quot;:&quot;a&quot;}"]],
    ["no items", { type: "integer" }, [], []],
  ])("shows a list of %s that the playbook sets as pills", (_case, items, value, pills) => {
    const form = renderForm({
      schema: { properties: { modes: { type: "array", items } } },
      written: { modes: value },
    });
    const field = form.match(/<span aria-labelledby="step.modes"[^>]*>(.*?)<\/div>/s)?.[1] ?? "";

    expect([...field.matchAll(/<span[^>]*>([^<]+)<\/span>/g)].map((pill) => pill[1])).toEqual(
      pills,
    );
  });

  it("disables a list of options while the switch it needs is off", () => {
    const modes: JsonSchemaProperty = {
      type: "array",
      items: { type: "string", enum: ["a", "b"] },
      "x-enabled-by": "active",
    };
    const isDisabled = (active: boolean) =>
      renderForm({
        schema: { properties: { active: { type: "boolean" }, modes } },
        value: { active, modes: ["a"] },
      }).includes('data-disabled=""');

    expect([isDisabled(false), isDisabled(true)]).toEqual([true, false]);
  });

  it("shows a switch that the playbook sets as a checkbox that cannot be changed", () => {
    const form = renderForm({
      schema: { properties: { solve: { type: "boolean" } } },
      written: { solve: true },
    });

    expect(form).toMatch(/<input[^>]*aria-labelledby="step.solve"[^>]*disabled=""[^>]*checked=""/);
  });

  it("shows an issue with a setting that the playbook sets, under its read-only value", () => {
    const form = renderForm({
      errors: [{ path: "horizon", message: "is too long" }],
      expressions: { horizon: ["hours"] },
      resolved: { horizon: 9000 },
      written: { horizon: "${{ inputs.hours }}" },
    });

    expect(form).toMatch(
      /Why Horizon is locked.*The input hours sets this value.*>9000<.*Is too long/,
    );
  });

  it("shows the issues inside a group that the playbook sets through one expression", () => {
    const form = renderForm({
      errors: [{ path: "aggregation/bus", message: "unknown bus" }],
      expressions: { aggregation: ["config"] },
      written: { aggregation: "${{ inputs.config }}" },
    });

    expect(form).toMatch(/1 issue.*The input config sets this value.*Unknown bus/);
  });

  describe("a setting that names part of the data record", () => {
    const names = (kind: "property" | "coordinate", dim: string): JsonSchemaProperty => ({
      type: "string",
      "x-record": { kind, dim },
    });
    const bus = { anyOf: [names("property", "bus"), { type: "null" as const }], default: null };
    const render = (property: JsonSchemaProperty, value: unknown, available = {}) =>
      renderForm({
        schema: { properties: { given: property } },
        value: { given: value },
        available: { bus: ["country", "zone"], ...available },
      });
    const optionsOf = (form: string) =>
      [...form.matchAll(/<option value="([^"]+)"/g)].map((match) => match[1]);

    it.each([
      ["its properties", "zone", ["country", "zone"]],
      ["a value that is none of them as well", "gone", ["gone", "country", "zone"]],
    ])("offers %s in a dropdown", (_case, value, options) => {
      const form = render(bus, value);

      expect(optionsOf(form)).toEqual(options);
      expect(form).toContain(`<option value="${value}" selected="">`);
    });

    it("stays a text field while no check gave the properties", () => {
      const form = render(bus, "zone", { bus: undefined });

      expect(optionsOf(form)).toEqual([]);
      expect(form).toMatch(/<input[^>]*id="step\.given"[^>]*value="zone"/);
    });

    it("offers labels in a combobox", () => {
      const form = render(names("coordinate", "carrier"), "H2");

      const input = form.match(/<input[^>]*id="step\.given"[^>]*>/)?.[0];

      expect(input).toContain('role="combobox"');
      expect(input).toContain('value="H2"');
    });

    it.each([
      ["one label", names("coordinate", "bus")],
      ["a list of labels", { type: "array", items: names("coordinate", "bus") } as const],
    ])("cannot set %s of a dimension that the step selects", (_case, given) => {
      const of = (selection: StepSelection) =>
        renderForm({ schema: { properties: { given } }, selection });

      expect(of({ bus: "north" })).toContain(
        "Unavailable because this step runs on bus north only.",
      );
      expect(of({ period: 2030 })).not.toContain("Unavailable");
    });

    it.each(["property", "coordinate"] as const)("picks the items of a list by %s", (kind) => {
      const form = render({ type: "array", items: names(kind, "bus") }, ["zone"]);

      expect(form).toContain('aria-label="Remove zone from Given"');
      expect(form).toContain('role="combobox"');
    });
  });
});

describe("RunNodeConfigForm", () => {
  const step = {
    id: "dispatch",
    block: "dispatch",
    summary: null,
    with: {},
    expressionInputs: {},
    configSchema: schema,
  };
  const settings = { dispatch: { horizon: 336 } };

  it("shows an issue on its field, on a closed group, or at the top of the panel", () => {
    const step_path = "dispatch";
    const form = renderToString(
      <RunNodeConfigForm
        step={step}
        draft={runDraft({ settings })}
        runSettings={null}
        issues={[
          issue({ step_path, setting_path: ["aggregation", "bus"], message: "unknown bus" }),
          issue({ step_path, setting_path: ["horizon"], message: "`horizon` is too short" }),
          issue({ step_path, setting_path: [], message: "set one of the two" }),
        ]}
      />,
    );
    const [top, fields] = form.split("<fieldset");

    expect(top).toContain("Set one of the two");
    expect(fields).toMatch(/id="dispatch.aggregation.bus"[^>]*>.*Unknown bus/);
    expect(fields).toMatch(/id="dispatch.horizon"[^>]*>.*horizon<\/code> is too short/);
    expect(fields, "the closed group counts its issues").toMatch(
      /Model Aggregation.*1 issue.*<\/summary>/,
    );
    expect(form).not.toMatch(/<fieldset[^>]*disabled/);
  });

  it("reads a switch that a started run recorded, not the playbook's expression for it", () => {
    const form = renderToString(
      <RunNodeConfigForm
        step={{
          ...step,
          with: { active: "${{ inputs.active }}" },
          expressionInputs: { active: ["active"] },
          configSchema: {
            properties: {
              active: { type: "boolean", default: false },
              cost: { type: "number", "x-enabled-by": "active" },
            },
          },
        }}
        draft={null}
        resolved={{ active: false }}
        runSettings={{ dispatch: { active: true } }}
      />,
    );

    expect(form).not.toContain("Available when");
  });

  it("shows a started run's recorded values in a disabled fieldset", () => {
    const form = renderToString(
      <RunNodeConfigForm step={step} draft={null} runSettings={settings} />,
    );
    expect(form).toMatch(/<fieldset[^>]*disabled/);
    expect(form).toMatch(/id="dispatch.horizon"[^>]*value="336"/);
    expect(form).toContain("read-only");
  });

  it("disables a list of options of a started run", () => {
    const configSchema: BlockConfigSchema = {
      properties: { modes: { type: "array", items: { type: "string", enum: ["a", "b"] } } },
    };
    const form = renderToString(
      <RunNodeConfigForm
        step={{ ...step, configSchema }}
        draft={null}
        runSettings={{ dispatch: { modes: ["a"] } }}
      />,
    );

    expect(form).toContain('data-disabled=""');
  });

  it("names the block and the run's read-only state above the settings", () => {
    const form = renderToString(
      <RunNodeConfigForm
        step={{ ...step, summary: "Decide how to run a system." }}
        draft={null}
        runSettings={settings}
      />,
    );
    const header = form.slice(0, form.indexOf("<fieldset"));
    expect(header, "the block type heads the panel").toContain(">dispatch</span>");
    expect(header, "the step title follows it").toContain(">Dispatch</div>");
    expect(header).toContain("Decide how to run a system.");
    expect(header, "the read-only note sits in the header").toContain("read-only");
  });
});
