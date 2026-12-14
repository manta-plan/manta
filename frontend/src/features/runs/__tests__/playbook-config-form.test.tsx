// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { BlockConfigSchema } from "../../../utils/playbookTypes";
import fixture from "../../playbook-config/__fixtures__/playbook-detail.json";
import { PlaybookConfigForm } from "../components/playbook-config-form";
import { RunNodeConfigForm } from "../components/run-node-config-form";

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

const html = renderToString(
  <PlaybookConfigForm idPrefix="step" onChange={() => {}} schema={schema} value={{}} />,
);

describe("PlaybookConfigForm", () => {
  it.each([undefined, false, true])("keeps the cost with add_load_shedding set to %s", (on) => {
    const dispatch = fixture.blocks.rolling_horizon_dispatch.config_schema as BlockConfigSchema;
    const form = renderToString(
      <PlaybookConfigForm
        idPrefix="dispatch"
        onChange={() => {}}
        schema={dispatch}
        value={{
          add_load_shedding: false,
          preparation: { add_load_shedding: on, load_shedding: { marginal_cost: 42 } },
        }}
        written={{ preparation: { load_shedding: {} } }}
      />,
    );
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
      const form = renderToString(
        <PlaybookConfigForm
          idPrefix="step"
          onChange={() => {}}
          resolved={resolved}
          schema={{
            properties: {
              active: { type: "boolean", default: false },
              cost: { type: "number", "x-manta-enabled-by": "active" },
            },
          }}
          value={{ active: true, cost: 12 }}
          written={{ active }}
        />,
      );
      expect(form).toMatch(/<fieldset[^>]*>.*id="step.cost".*value="12".*<\/fieldset>/s);
      expect(form.includes('disabled=""')).toBe(disabled);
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

  it("gives a setting without a description no icon", () => {
    expect(html).not.toContain('aria-label="About Horizon"');
  });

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
    const fixed = renderToString(
      <PlaybookConfigForm
        idPrefix="step"
        onChange={() => {}}
        schema={schema}
        value={{}}
        written={written}
      />,
    );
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
    expect(losses, "its description stays behind an (i) icon").toContain(
      'aria-label="About Segments"',
    );
    expect(losses, "no input edits it").not.toMatch(
      /<input[^>]*id="step\.optimize_config\.transmission_losses\.segments"/,
    );
  });

  it.each([
    ["the evaluated value once resolved", { horizon: 24 }, ">24<"],
    ["the expression until resolved", undefined, ">${{ inputs.horizon }}<"],
  ])("shows a setting that an expression in `with` sets as %s", (_, resolved, shown) => {
    const html = renderToString(
      <PlaybookConfigForm
        idPrefix="step"
        onChange={() => {}}
        resolved={resolved}
        schema={schema}
        value={{}}
        written={{ horizon: "${{ inputs.horizon }}" }}
      />,
    );

    expect(html.slice(html.indexOf('aria-labelledby="step.horizon"'))).toContain(shown);
  });
});

describe("RunNodeConfigForm", () => {
  const step = { id: "dispatch", block: "dispatch", summary: null, with: {}, configSchema: schema };
  const settings = { dispatch: { horizon: 336 } };

  it("shows only the selected step's field issues, including nested settings", () => {
    const draft = {
      id: "draft-1",
      projectId: "project",
      playbook: "example",
      scenarioId: null,
      scenarioLabel: null,
      createdAt: "2026-01-01T00:00:00Z",
      dataRecord: { name: "example", revision_uuid: "revision" },
      inputs: {},
      settings,
    };
    const issue = {
      kind: "config",
      step_path: ["dispatch"],
      setting_path: ["aggregation", "bus"],
      input_path: null,
      message: "Unknown bus",
    };
    const form = renderToString(
      <RunNodeConfigForm
        step={step}
        draft={draft}
        runSettings={null}
        defaults={{}}
        errors={[{ path: "horizon", message: "Invalid horizon" }]}
        startIssues={[
          { ...issue, step_path: ["expansion"], message: "Other step" },
          { ...issue, step_path: ["dispatch", "nested"], message: "Nested step" },
          issue,
        ]}
      />,
    );
    expect(form).toContain("Invalid horizon");
    expect(form).toMatch(/id="dispatch.aggregation.bus"[^>]*>.*Unknown bus/);
    expect(form).not.toContain("Other step");
    expect(form).not.toContain("Nested step");
    expect(form).not.toMatch(/<fieldset[^>]*disabled/);
  });

  it("shows a started run's recorded values in a disabled fieldset", () => {
    const form = renderToString(
      <RunNodeConfigForm
        step={step}
        draft={null}
        runSettings={settings}
        defaults={{}}
        errors={[]}
        startIssues={[]}
      />,
    );
    expect(form).toMatch(/<fieldset[^>]*disabled/);
    expect(form).toMatch(/id="dispatch.horizon"[^>]*value="336"/);
    expect(form).toContain("read-only");
  });
});
