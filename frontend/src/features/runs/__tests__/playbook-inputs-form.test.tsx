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

function render(value: RunInputs, issues: Record<string, string> = {}): string {
  return renderToString(
    <PlaybookInputsForm
      idPrefix="run"
      issues={issues}
      onChange={() => {}}
      specs={{ segments }}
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

  it.each([
    [{}, {}, []],
    [{ segments: 500 }, {}, []],
    [{ segments: 1001 }, {}, ["1001 is greater than the maximum 1000"]],
    [{ segments: 1001 }, { segments: "from the backend" }, ["From the backend"]],
  ])("given %j and backend issues %j, shows %j", (value, issues, expected) => {
    expect(alerts(render(value, issues))).toEqual(expected);
  });
});
