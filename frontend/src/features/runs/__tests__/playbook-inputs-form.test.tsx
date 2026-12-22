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
      issues={new Map(Object.entries(issues))}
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

  it("shows the issue of an input under its field", () => {
    expect(alerts(render({ segments: 1001 }, { segments: "is above the maximum" }))).toEqual([
      "Is above the maximum",
    ]);
    expect(alerts(render({ segments: 1001 })), "only the backend checks a value").toEqual([]);
  });

  it("leaves out the inputs that a run skips", () => {
    const html = renderToString(
      <PlaybookInputsForm
        idPrefix="run"
        onChange={() => {}}
        record={null}
        skipped={["period"]}
        specs={{ segments, period }}
        value={{ period: 2030 }}
      />,
    );

    expect(html).toContain('id="run.segments"');
    expect(html).not.toContain('id="run.period"');
  });
});
