// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import Ajv, { type ErrorObject, type ValidateFunction } from "ajv";
import type { BlockConfigSchema, StepSettings } from "../../utils/playbookTypes";
import { checkableGroups, exactlyOneErrors, exactlyOneOf } from "./exclusiveSettings";
import { applySettings, isSetByExpression } from "./overrides";
import { addSettingsRules } from "./settingsRules";
import type { PlaybookStep } from "./steps";

// Ajv's check of a schema itself needs the `allOf` that `addSettingsRules` replaces.
const ajv = new Ajv({ allErrors: true, strict: false, meta: false, validateSchema: false });
ajv.addKeyword({ keyword: "x-enabled-by", schemaType: "string", valid: true });
addSettingsRules(ajv);

const compiled = new WeakMap<BlockConfigSchema, ValidateFunction>();

function validatorFor(schema: BlockConfigSchema): ValidateFunction {
  let validate = compiled.get(schema);

  if (validate === undefined) {
    validate = ajv.compile(schema);
    compiled.set(schema, validate);
  }

  return validate;
}

export type FieldError = {
  /** Slash path inside the step's config, e.g. "optimize_config/solver_options/solver". */
  path: string;
  message: string;
};

function toFieldError(error: ErrorObject): FieldError {
  const params = error.params as { missingProperty?: string; additionalProperty?: string };
  const child = params.missingProperty ?? params.additionalProperty;
  const path = child === undefined ? error.instancePath : `${error.instancePath}/${child}`;

  return { path: path.replace(/^\//, ""), message: error.message ?? "Invalid value" };
}

/**
 * Errors in the settings a step receives: `value` merged into the `with` of the step. [] when
 * they are valid or the step has no schema.
 *
 * A value that `with` sets through an expression is checked by the backend, which evaluates it.
 * A schema error on such a value, or on a mapping that holds one, is left out. Only this check
 * knows the settings of which exactly one must be set. For these, such a value is read from
 * `resolved`, the settings of the step as the backend resolved them (see `checkableGroups`).
 */
export function validateStep(
  step: PlaybookStep,
  value: StepSettings,
  resolved?: StepSettings,
): FieldError[] {
  if (step.configSchema === null) {
    return [];
  }

  const settings = applySettings(step.with, value);
  const validate = validatorFor(step.configSchema);
  const schemaErrors = validate(settings) ? [] : (validate.errors ?? []).map(toFieldError);
  const checked = schemaErrors.filter(
    (error) => !isSetByExpression(step.with, error.path.split("/").filter(Boolean)),
  );
  const groups = step.block === null ? [] : (exactlyOneOf[step.block] ?? []);
  const exclusive = checkableGroups(groups, step.with, settings, resolved);

  return [...checked, ...exactlyOneErrors(exclusive.groups, exclusive.settings)];
}
