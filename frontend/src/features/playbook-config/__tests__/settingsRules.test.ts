// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import type { PlaybookStep } from "../steps";
import { validateStep } from "../validation";

const isSet = (name: string) => ({
  required: [name],
  properties: { [name]: { not: { type: "null" } } },
});

const step: PlaybookStep = {
  id: "dispatch",
  block: "ruled",
  summary: null,
  with: {},
  configSchema: {
    type: "object",
    properties: {
      window: { $ref: "#/$defs/Window" },
      sampling: { anyOf: [{ $ref: "#/$defs/Sampling" }, { type: "null" }], default: null },
    },
    $defs: {
      Window: {
        type: "object",
        properties: {
          horizon_hours: { type: "integer", default: 336 },
          overlap_hours: { type: "integer", default: 168 },
        },
        "x-less-than": { overlap_hours: "horizon_hours" },
      },
      Sampling: {
        type: "object",
        properties: {
          n_samples: { type: "integer", default: 3 },
          candidates: { type: "integer", default: 30 },
          method: { enum: ["resample", "segment"], default: "resample" },
          resolution: { default: "3h" },
        },
        "x-at-most": { n_samples: "candidates" },
        allOf: [
          {
            description: "`method: resample` needs `resolution`.",
            if: { properties: { method: { const: "resample" } } },
            then: isSet("resolution"),
          },
        ],
      },
    },
  },
};

const overlap = (value: number, bound: number) => ({
  path: "window/overlap_hours",
  message: `\`overlap_hours\` must be smaller than \`horizon_hours\`, but they are ${value} and ${bound}.`,
});

describe("rules between settings", () => {
  it.each([
    { settings: {}, errors: [] },
    { settings: { window: { horizon_hours: 24, overlap_hours: 12 } }, errors: [] },
    { settings: { window: { horizon_hours: 24, overlap_hours: 24 } }, errors: [overlap(24, 24)] },
    { settings: { window: { horizon_hours: 100 } }, errors: [overlap(168, 100)] },
    { settings: { sampling: {} }, errors: [] },
    { settings: { sampling: { n_samples: 30 } }, errors: [] },
    { settings: { sampling: { method: "segment", resolution: null } }, errors: [] },
  ])("checks $settings with the defaults filled in", ({ settings, errors }) => {
    expect(validateStep(step, settings)).toEqual(errors);
  });

  it("puts the description of a broken rule on the setting at fault", () => {
    expect(validateStep(step, { sampling: { resolution: null } })).toContainEqual({
      path: "sampling/resolution",
      message: "`method: resample` needs `resolution`.",
    });
  });

  it("compares with `at most`", () => {
    expect(validateStep(step, { sampling: { n_samples: 31 } })).toContainEqual({
      path: "sampling/n_samples",
      message: "`n_samples` must be at most `candidates`, but they are 31 and 30.",
    });
  });

  it("leaves a comparison with a value from an expression to the backend", () => {
    const written = { window: { horizon_hours: "${{ inputs.horizon }}" } };

    expect(validateStep({ ...step, with: written }, { window: { overlap_hours: 400 } })).toEqual(
      [],
    );
  });
});
