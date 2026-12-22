// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import type { Ajv, AnySchemaObject, ErrorObject, SchemaValidateFunction } from "ajv";
import type { DataValidateFunction } from "ajv/dist/types";
import { isObject } from "../../utils/jsonObject";

type Comparison = { keyword: string; wording: string; holds: (a: number, b: number) => boolean };

/** The keywords of `playbook.blocks.settings_rules` that compare pairs of settings. */
const comparisons: Comparison[] = [
  { keyword: "x-less-than", wording: "smaller than", holds: (a, b) => a < b },
  { keyword: "x-at-most", wording: "at most", holds: (a, b) => a <= b },
];

/** `settings` with the default of each setting of `schema` that is left out. */
function withDefaults(
  schema: AnySchemaObject | undefined,
  settings: Record<string, unknown>,
): Record<string, unknown> {
  const properties: Record<string, AnySchemaObject> = schema?.properties ?? {};
  const defaults = Object.entries(properties)
    .filter(([, property]) => "default" in property)
    .map(([name, property]) => [name, property.default]);

  return { ...Object.fromEntries(defaults), ...settings };
}

/** The check of a keyword such as `{"x-less-than": {"overlap_hours": "horizon_hours"}}`. */
function compare({ keyword, wording, holds }: Comparison): SchemaValidateFunction {
  const check: SchemaValidateFunction = (
    pairs: Record<string, string>,
    data: Record<string, unknown>,
    schema,
    context,
  ) => {
    const settings = withDefaults(schema, data);

    check.errors = Object.entries(pairs).flatMap(([name, limit]) => {
      const value = settings[name];
      const bound = settings[limit];

      if (typeof value !== "number" || typeof bound !== "number" || holds(value, bound)) {
        return [];
      }

      return {
        keyword,
        instancePath: `${context?.instancePath ?? ""}/${name}`,
        message: `\`${name}\` must be ${wording} \`${limit}\`, but they are ${value} and ${bound}.`,
        params: {},
      };
    });

    return check.errors.length === 0;
  };

  return check;
}

/** The path of the setting `error` is about, which can be one that is missing. */
function settingPath(error: ErrorObject): string {
  const { missingProperty } = error.params as { missingProperty?: string };

  return missingProperty === undefined
    ? error.instancePath
    : `${error.instancePath}/${missingProperty}`;
}

/**
 * Adds to `ajv` the rules between settings in the JSON schema of a block, as
 * `playbook.blocks.settings_rules` checks them in the backend.
 *
 * A setting that is left out counts as its default. A rule of `allOf` with a `description`
 * gives one error, with the description as its message, on the first setting at fault, since
 * the form shows an error only on a setting.
 */
export function addSettingsRules(ajv: Ajv): void {
  for (const comparison of comparisons) {
    ajv.addKeyword({
      keyword: comparison.keyword,
      type: "object",
      schemaType: "object",
      validate: compare(comparison),
    });
  }

  ajv.removeKeyword("allOf");
  ajv.addKeyword({
    keyword: "allOf",
    schemaType: "array",
    compile: (rules: AnySchemaObject[], schema, it) => {
      const { $defs } = it.schemaEnv.root.schema as AnySchemaObject;
      const checks = rules.map((rule) => ({
        description: rule.description as string | undefined,
        validate: ajv.compile({ ...rule, $defs }),
      }));

      const check: DataValidateFunction = (data, context) => {
        const settings = isObject(data) ? withDefaults(schema, data) : data;
        const base = context?.instancePath ?? "";

        check.errors = checks.flatMap(({ description, validate }): Partial<ErrorObject>[] => {
          const errors = validate(settings) ? [] : (validate.errors ?? []);

          if (description === undefined || errors.length === 0) {
            return errors.map((error) => ({
              ...error,
              instancePath: `${base}${error.instancePath}`,
            }));
          }

          const path = errors.map(settingPath).find((found) => found !== "") ?? "";

          return [
            {
              keyword: "allOf",
              instancePath: `${base}${path}`,
              message: description,
              params: {},
            },
          ];
        });

        return check.errors.length === 0;
      };

      return check;
    },
  });
}
