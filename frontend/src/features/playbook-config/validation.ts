// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import Ajv, { type ErrorObject, type ValidateFunction } from "ajv";
import type { BlockConfigSchema, StepSettings } from "../../utils/playbookTypes";
import { exactlyOneErrors, exactlyOneOf } from "./exclusiveSettings";
import { applySettings, isSetByExpression } from "./overrides";
import type { PlaybookStep } from "./steps";

const ajv = new Ajv({ allErrors: true, strict: false });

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
  /** Slash path inside the step's config, e.g. "optimize_config/model_kwargs/chunk". */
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
 * A schema error on such a value, or on a mapping that holds one, is left out. Such a value
 * counts as set for the settings of which exactly one must be set, which only this check knows.
 */
export function validateStep(step: PlaybookStep, value: StepSettings): FieldError[] {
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

  return [...checked, ...exactlyOneErrors(groups, settings)];
}
