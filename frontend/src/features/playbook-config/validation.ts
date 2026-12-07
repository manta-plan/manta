// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import Ajv, { type ErrorObject, type ValidateFunction } from "ajv";
import type { BlockConfigSchema } from "../../utils/playbookTypes";
import { exactlyOneErrors, exactlyOneOf } from "./exclusiveSettings";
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

/** Errors in one step's settings; [] when it is valid or has no schema. */
export function validateStep(step: PlaybookStep, value: unknown): FieldError[] {
  if (step.configSchema === null) {
    return [];
  }

  const validate = validatorFor(step.configSchema);
  const schemaErrors = validate(value) ? [] : (validate.errors ?? []).map(toFieldError);
  const groups = step.block === null ? undefined : exactlyOneOf[step.block];

  if (groups === undefined || typeof value !== "object" || value === null) {
    return schemaErrors;
  }

  return [...schemaErrors, ...exactlyOneErrors(groups, value as Record<string, unknown>)];
}
