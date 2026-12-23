// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import type { ComponentProps } from "react";
import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { InputSpec } from "../../../utils/playbookTypes";
import { inputBase } from "../../playbook-config/__fixtures__/playbook";
import { PlaybookInputsForm } from "../components/playbook-inputs-form";

const segments: InputSpec = {
  type: "integer",
  description: null,
  required: false,
  minimum: 1,
  maximum: 1000,
  default: 730,
};

const period: InputSpec = {
  type: "coordinate",
  dim: "period",
  description: null,
  required: true,
  default: null,
};

const list = { ...inputBase, type: "list" } as const;

function render(props: Partial<ComponentProps<typeof PlaybookInputsForm>> = {}): string {
  return renderToString(
    <PlaybookInputsForm
      idPrefix="run"
      onChange={() => {}}
      record={null}
      specs={{ segments }}
      value={{}}
      {...props}
    />,
  );
}

function alerts(html: string): string[] {
  return [...html.matchAll(/role="alert">([^<]*)</g)].map((match) => match[1]);
}

describe("PlaybookInputsForm", () => {
  it("gives an integer input a whole-number field within its bounds", () => {
    const html = render();
    expect(html).toContain('min="1"');
    expect(html).toContain('max="1000"');
    expect(html).toContain('step="1"');
  });

  it("gives a coordinate input a combobox that shows its value", () => {
    const html = render({ value: { period: 2030 }, specs: { period } });
    expect(html).toContain('role="combobox"');
    expect(html).toContain('id="run.period"');
    expect(html).toContain('value="2030"');
  });

  it("shows the issue of an input under its field", () => {
    const value = { segments: 1001 };
    const issues = new Map([["segments", ["is above the maximum"]]]);

    expect(alerts(render({ value, issues }))).toEqual(["Is above the maximum"]);
    expect(alerts(render({ value })), "only the backend checks a value").toEqual([]);
  });

  it.each<[string, InputSpec, string | null]>([
    [
      "its description and limits",
      { ...segments, description: "How many." },
      "How many.\n\nMust be at least 1 and at most 1000.",
    ],
    ["its limits alone", segments, "Must be at least 1 and at most 1000."],
    [
      "the description of a boolean",
      { type: "boolean", description: "Whether to.", required: false, default: null },
      "Whether to.",
    ],
    ["nothing without either", period, null],
  ])("shows in the tooltip of an input %s", (_case, spec, text) => {
    const html = render({ helpInTooltip: true, specs: { given: spec } });

    expect(html.includes('aria-label="About Given"')).toBe(text !== null);
    expect(html).toContain(text ?? "Given");
    expect(html, "no paragraph repeats the description").not.toMatch(/<p[ >]/);
  });

  it("shows a description under the field by default", () => {
    const html = render({ specs: { segments: { ...segments, description: "How many." } } });

    expect(html).toMatch(/<p[^>]*>How many\.<\/p>/);
    expect(html).not.toContain("About Segments");
  });

  it("leaves out the inputs that a run skips", () => {
    const html = render({
      skipped: ["period"],
      specs: { segments, period },
      value: { period: 2030 },
    });

    expect(html).toContain('id="run.segments"');
    expect(html).not.toContain('id="run.period"');
  });

  it.each<[string, InputSpec, unknown]>([
    ["labels", { ...list, items: { type: "coordinate", dim: "period" } }, [2030, 2050]],
    ["options", { ...list, items: { type: "choice", options: ["a", "b"] } }, ["a", "gone"]],
    ["its default", { ...list, items: { type: "string" }, default: ["x", "y"] }, undefined],
  ])("shows every item of a list of %s, each with a way to remove it", (_case, given, value) => {
    const html = render({ specs: { given }, value: { given: value } });
    const items = (value ?? given.default) as unknown[];

    expect(html.match(/aria-label="Remove /g)).toHaveLength(items.length);
    expect(items.every((item) => html.includes(String(item)))).toBe(true);
  });

  it("gives each item of a list of numbers a field within the bounds", () => {
    const items = { type: "integer", minimum: 2020, maximum: 2060 } as const;
    const html = render({ specs: { years: { ...list, items } }, value: { years: [2030, 2050] } });

    expect(html.match(/<input[^>]*max="2060"[^>]*min="2020"/g)).toHaveLength(2);
    expect(html).toMatch(/Add (<!-- -->)?Years/);
  });

  it("gives each entry of a dict a field of its own, with its value and its issue", () => {
    const text = { ...inputBase, type: "string" } as const;
    const html = render({
      specs: {
        aggregate: {
          type: "dict",
          description: null,
          required: false,
          properties: { bus: { ...text, default: "country" }, period },
          default: { bus: "country", period: null },
        },
      },
      value: { aggregate: { period: 2045 } },
      issues: new Map([["aggregate.period", ["is not a period"]]]),
    });

    expect(html).toMatch(/<legend.*Aggregate.*<\/legend>/);
    expect(html).toMatch(/<input[^>]*id="run\.aggregate\.bus"[^>]*placeholder="country"/);
    expect(html).toMatch(/id="run\.aggregate\.period"[^>]*value="2045"/);
    expect(alerts(html)).toEqual(["Is not a period"]);
  });
});
