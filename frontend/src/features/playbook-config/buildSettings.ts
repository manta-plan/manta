// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { isObject } from "../../utils/jsonObject";
import { isConstant, resolveSchema } from "../../utils/jsonSchema";
import type {
  Defs,
  JsonSchemaProperty,
  PlaybookDetail,
  RunSettings,
  StepSettings,
} from "../../utils/playbookTypes";
import { withoutFixed } from "./overrides";
import { getPlaybookSteps } from "./steps";

type Properties = Record<string, JsonSchemaProperty>;

function prune(value: StepSettings, properties: Properties, defs: Defs): StepSettings {
  const result: StepSettings = {};

  for (const [key, entry] of Object.entries(value)) {
    const property = properties[key];

    // Blocks declare `additionalProperties: false`: never send an undeclared key.
    if (property === undefined || isConstant(property)) {
      continue;
    }

    const { kind, schema } = resolveSchema(key, property, defs);

    result[key] =
      kind === "object" && isObject(entry) ? prune(entry, schema.properties ?? {}, defs) : entry;
  }

  return result;
}

/**
 * `value`, with each setting of `defaults` that it leaves out set to its block's own default.
 *
 * The backend merges a run's settings over the playbook's defaults. A setting the user reset
 * would get the playbook's default back, while the form shows the block's. Sending the block's
 * default makes the run use what the form shows.
 */
function withResetDefaults(
  value: StepSettings,
  defaults: StepSettings,
  properties: Properties,
  defs: Defs,
): StepSettings {
  const result = { ...value };

  for (const [key, fallback] of Object.entries(defaults)) {
    const property = properties[key];

    if (property === undefined || isConstant(property)) {
      continue;
    }

    const resolved = resolveSchema(key, property, defs);
    const entry = value[key];

    if (resolved.kind === "object" && isObject(fallback)) {
      // null switches the whole group off, which already replaces the playbook's default.
      if (entry === undefined || isObject(entry)) {
        result[key] = withResetDefaults(
          entry ?? {},
          fallback,
          resolved.schema.properties ?? {},
          defs,
        );
      }
    } else if (entry === undefined && resolved.hasDefault) {
      result[key] = resolved.defaultValue;
    }
  }

  return result;
}

/**
 * The settings to send: every step key kept, but only settings its block declares and a user
 * may set. A setting that the `with` of the step sets is left out.
 */
export function buildSettings(playbook: PlaybookDetail, settings: RunSettings): RunSettings {
  const steps = getPlaybookSteps(playbook);
  const result: RunSettings = {};

  for (const [stepId, value] of Object.entries(settings)) {
    const step = steps.find((item) => item.id === stepId);

    if (step === undefined || step.configSchema === null) {
      // A key that is no block step passes through as it is, so the backend reports it.
      result[stepId] = value;
      continue;
    }

    const schema = step.configSchema;

    const properties = schema.properties ?? {};
    const defs = schema.$defs ?? {};

    result[stepId] = withoutFixed(
      step.with,
      withResetDefaults(
        prune(value, properties, defs),
        playbook.default_settings[stepId] ?? {},
        properties,
        defs,
      ),
    );
  }

  return result;
}
