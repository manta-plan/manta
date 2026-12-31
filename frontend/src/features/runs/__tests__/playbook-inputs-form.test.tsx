// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { InputSpec, RunInputs } from "../../../utils/playbookTypes";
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

function render(
  value: RunInputs,
  issues: Record<string, string> = {},
  specs: Record<string, InputSpec> = { segments },
): string {
  return renderToString(
    <PlaybookInputsForm
      idPrefix="run"
      issues={issues}
      onChange={() => {}}
      record={null}
      specs={specs}
      value={value}
    />,
  );
}

function alerts(html: string): string[] {
  return [...html.matchAll(/role="alert">([^<]*)</g)].map((match) => match[1]);
}

describe("PlaybookInputsForm", () => {
  it("gives an integer input a whole-number field within its bounds", () => {
    const html = render({});
    expect(html).toContain('min="1"');
    expect(html).toContain('max="1000"');
    expect(html).toContain('step="1"');
  });

  it("gives a coordinate input a combobox that shows its value", () => {
    const html = render({ period: 2030 }, {}, { period });
    expect(html).toContain('role="combobox"');
    expect(html).toContain('id="run.period"');
    expect(html).toContain('value="2030"');
  });

  it.each([
    [{}, {}, []],
    [{ segments: 500 }, {}, []],
    [{ segments: 1001 }, {}, ["1001 is greater than the maximum 1000"]],
    [{ segments: 1001 }, { segments: "from the backend" }, ["From the backend"]],
  ])("given %j and backend issues %j, shows %j", (value, issues, expected) => {
    expect(alerts(render(value, issues))).toEqual(expected);
  });

  it("disables an input it gives a reason for, and shows the reason", () => {
    const reason = "Not used: Expansion overnight, the only block that reads it, is skipped.";
    const html = renderToString(
      <PlaybookInputsForm
        disabledReasons={{ segments: reason }}
        idPrefix="run"
        onChange={() => {}}
        record={null}
        specs={{ segments }}
        value={{}}
      />,
    );
    const field = html.match(/<input[^>]*id="run.segments"[^>]*>/)?.[0] ?? "";
    expect(field, "the field can't be edited").toMatch(/\bdisabled=""/);
    expect(field, "the field points at its reason").toContain(
      'aria-describedby="run.segments-disabled-reason"',
    );
    expect(html).toContain(`id="run.segments-disabled-reason">${reason}<`);
  });
});
