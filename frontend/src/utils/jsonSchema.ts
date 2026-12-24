// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import type { Defs, JsonSchemaProperty, SettingsComparisons, SettingsRule } from "./playbookTypes";
import { listText } from "./text";

export type SchemaKind =
  | "integer"
  | "number"
  | "boolean"
  | "string"
  | "enum"
  | "object"
  | "array"
  | "json";

export type ResolvedSchema = {
  kind: SchemaKind;
  /** The schema with `$ref` followed and `X | None` unwrapped to `X`. */
  schema: JsonSchemaProperty;
  nullable: boolean;
  label: string;
  description: string | null;
  defaultValue: unknown;
  hasDefault: boolean;
  /** The title of the `$defs` entry the property points at ("Solver Interface"), if it does. */
  defTitle: string | null;
};

/** `expansion_mode` -> "Expansion Mode". */
export function humanize(key: string): string {
  return key
    .split("_")
    .filter((word) => word.length > 0)
    .map((word) => word[0].toUpperCase() + word.slice(1))
    .join(" ");
}

function followRef(property: JsonSchemaProperty, defs: Defs): JsonSchemaProperty {
  if (property.$ref === undefined) {
    return property;
  }

  const target = defs[property.$ref.split("/").pop() ?? ""];
  const { $ref: _ref, ...rest } = property;

  return target === undefined ? rest : { ...target, ...rest };
}

// "#/$defs/_Foo" -> "Foo". Leading underscores are Python's "private", not a name.
function refName(ref: string): string {
  return (ref.split("/").pop() ?? "").replace(/^_+/, "");
}

// The title of the def a property points at, directly or as the one non-null branch of
// `X | None`, else the def's name.
function defTitleOf(property: JsonSchemaProperty, defs: Defs): string | null {
  if (property.$ref !== undefined) {
    return defs[property.$ref.split("/").pop() ?? ""]?.title ?? (refName(property.$ref) || null);
  }

  const branches = (property.anyOf ?? []).filter((variant) => !isNullSchema(variant));

  return branches.length === 1 ? defTitleOf(branches[0], defs) : null;
}

/** What a nested group of settings is called: its def's title ("Solver Interface"), else its label. */
export function groupLabel(resolved: ResolvedSchema): string {
  return resolved.defTitle ?? resolved.label;
}

function isNullSchema(property: JsonSchemaProperty): boolean {
  return property.type === "null";
}

/**
 * Works out how to edit one property of a block's config schema: which kind of
 * input it needs, whether it can be null, and what it is called. `key` is the
 * config key (`n_hours`), the title is only a label ("N Hours"), which may put an
 * attribute name between backticks ("Clip `p_max_pu`").
 */
export function resolveSchema(
  key: string,
  property: JsonSchemaProperty,
  defs: Defs,
): ResolvedSchema {
  let schema = followRef(property, defs);
  let nullable = false;
  let unsupported = false;

  if (schema.anyOf !== undefined) {
    const variants = schema.anyOf.map((variant) => followRef(variant, defs));
    const nonNull = variants.filter((variant) => !isNullSchema(variant));
    nullable = nonNull.length < variants.length;

    if (nonNull.length === 1) {
      schema = { ...nonNull[0], ...omitAnyOf(schema) };
    } else {
      unsupported = true;
    }
  }

  let type = Array.isArray(schema.type) ? undefined : schema.type;

  // `["string", "null"]` is a nullable string, the same as `anyOf: [string, null]`.
  if (Array.isArray(schema.type)) {
    const nonNullTypes = schema.type.filter((entry) => entry !== "null");

    if (nonNullTypes.length === 1) {
      type = nonNullTypes[0];
      nullable = nullable || nonNullTypes.length < schema.type.length;
    }
  }
  let kind: SchemaKind;

  if (unsupported) {
    kind = "json";
  } else if (schema.enum !== undefined) {
    kind = "enum";
  } else if (type === "integer" || type === "number" || type === "boolean" || type === "string") {
    kind = type;
  } else if (type === "object" && schema.properties !== undefined) {
    kind = "object";
  } else if (type === "array" && isScalarItems(schema.items)) {
    kind = "array";
  } else {
    kind = "json";
  }

  return {
    kind,
    schema,
    nullable,
    label: property.title ?? humanize(key),
    description: property.description ?? schema.description ?? null,
    defaultValue: "default" in property ? property.default : schema.default,
    hasDefault: "default" in property || "default" in schema,
    defTitle: defTitleOf(property, defs),
  };
}

function omitAnyOf(property: JsonSchemaProperty): JsonSchemaProperty {
  const { anyOf: _anyOf, ...rest } = property;
  return rest;
}

// A list of plain values gets one input per item; anything else (`items: {}`,
// nested objects) stays a JSON field.
function isScalarItems(items: JsonSchemaProperty | undefined): boolean {
  const type = items?.type;
  return type === "integer" || type === "number" || type === "string" || type === "boolean";
}

/** A fixed value the block always uses; shown, never sent. */
export function isConstant(property: JsonSchemaProperty): boolean {
  return property.const !== undefined;
}

/** The non-null defaults of an object's settings, used when a nullable group is switched on. */
export function seedDefaults(
  properties: Record<string, JsonSchemaProperty>,
  defs: Defs,
): Record<string, unknown> {
  const seeded: Record<string, unknown> = {};

  for (const [key, property] of Object.entries(properties)) {
    if (isConstant(property)) {
      continue;
    }

    const resolved = resolveSchema(key, property, defs);

    if (resolved.hasDefault && resolved.defaultValue !== null) {
      seeded[key] = structuredClone(resolved.defaultValue);
    }
  }

  return seeded;
}

/**
 * The values the setting `key` may have, as a sentence: its own bounds, and the settings among
 * `properties` that `comparisons` make its upper limit. null when it has no limits.
 */
export function describeLimits(
  key: string,
  schema: JsonSchemaProperty,
  comparisons: SettingsComparisons = {},
  properties: Record<string, JsonSchemaProperty> = {},
): string | null {
  const labelOf = (name: string | undefined) =>
    name === undefined ? undefined : (properties[name].title ?? humanize(name));
  const limits = [
    ["at least", schema.minimum],
    ["greater than", schema.exclusiveMinimum],
    ["at most", schema.maximum],
    ["less than", schema.exclusiveMaximum],
    ["less than", labelOf(comparisons["x-less-than"]?.[key])],
    ["at most", labelOf(comparisons["x-at-most"]?.[key])],
  ].flatMap(([wording, limit]) => (limit === undefined ? [] : [`${wording} ${limit}`]));

  return limits.length === 0 ? null : `Must be ${listText(limits)}.`;
}

/** The groups of settings of which exactly one must be set, among the rules of a schema. */
export function exclusiveGroups(rules: SettingsRule[] = []): string[][] {
  return rules
    .map(({ oneOf = [] }) => oneOf.map(({ required = [] }) => required))
    .filter((options) => options.length > 1 && options.every((names) => names.length === 1))
    .map((options) => options.flat());
}

/** The settings that cannot be edited now, each with the setting of its group that is set. */
export function blockedSettings(
  groups: string[][],
  valueOf: (key: string) => unknown,
): Map<string, string> {
  const blocked = new Map<string, string>();

  for (const group of groups) {
    const setKey = group.find((key) => (valueOf(key) ?? null) !== null);

    if (setKey !== undefined) {
      group.filter((key) => key !== setKey).forEach((key) => blocked.set(key, setKey));
    }
  }

  return blocked;
}

export type SettingCondition = {
  path: string[];
  label: string;
  defaultOn: boolean;
};

export function settingCondition(
  resolved: ResolvedSchema,
  properties: Record<string, JsonSchemaProperty>,
  defs: Defs,
  fieldPath: string[],
): SettingCondition | null {
  const key = resolved.schema["x-enabled-by"];
  if (key === undefined) {
    return null;
  }

  const sibling = Object.hasOwn(properties, key) ? resolveSchema(key, properties[key], defs) : null;
  if (key === fieldPath.at(-1) || sibling?.kind !== "boolean" || sibling.nullable) {
    throw new Error(`x-enabled-by on ${resolved.label} needs a boolean sibling named ${key}.`);
  }

  return {
    path: [...fieldPath.slice(0, -1), key],
    label: sibling.label,
    defaultOn: (sibling.schema.const ?? sibling.defaultValue) === true,
  };
}

export type SchemaGroup = {
  key: string;
  condition: SettingCondition | null;
  /** Full path from the step's config root, e.g. ["optimize_config", "solver_options"]. */
  path: string[];
  resolved: ResolvedSchema;
  properties: Record<string, JsonSchemaProperty>;
  required: string[];
  /** The groups nested in this one, shown inside it. */
  children: SchemaGroup[];
};

/** The nested groups of settings, in declared order, each holding its own nested groups. */
export function collectGroups(
  properties: Record<string, JsonSchemaProperty>,
  defs: Defs,
  path: string[] = [],
): SchemaGroup[] {
  const groups: SchemaGroup[] = [];

  for (const [key, property] of Object.entries(properties)) {
    const resolved = resolveSchema(key, property, defs);

    if (isConstant(property) || resolved.kind !== "object") {
      continue;
    }

    const fieldPath = [...path, key];
    const nested = resolved.schema.properties ?? {};

    groups.push({
      key,
      condition: settingCondition(resolved, properties, defs, fieldPath),
      path: fieldPath,
      resolved,
      properties: nested,
      required: resolved.schema.required ?? [],
      children: collectGroups(nested, defs, fieldPath),
    });
  }

  return groups;
}
