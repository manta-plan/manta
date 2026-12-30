// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import type { JsonObject } from "./playbookFormTypes";

export function isObject(value: unknown): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** The value at `path` inside `value`, or undefined when a key on the way is missing. */
export function getIn(value: unknown, path: string[]): unknown {
  return path.reduce<unknown>(
    (current, key) =>
      typeof current === "object" && current !== null
        ? (current as Record<string, unknown>)[key]
        : undefined,
    value,
  );
}

/** A copy of `object` with `key` set, or removed when `value` is undefined. */
export function withKey(object: JsonObject, key: string, value: unknown): JsonObject {
  const next = { ...object };

  if (value === undefined) {
    delete next[key];
  } else {
    next[key] = value;
  }

  return next;
}

/** A copy of `object` with the value at `path` set, creating objects on the way. */
export function setIn(object: JsonObject, path: string[], value: unknown): JsonObject {
  const [head, ...rest] = path;

  if (rest.length === 0) {
    return withKey(object, head, value);
  }

  const child = object[head];

  return withKey(object, head, setIn(isObject(child) ? child : {}, rest, value));
}

/** Whether two JSON values are equal, whatever the order of the keys of their objects. */
export function isSameJson(a: unknown, b: unknown): boolean {
  if (isObject(a) && isObject(b)) {
    return [...new Set([...Object.keys(a), ...Object.keys(b)])].every((key) =>
      isSameJson(a[key], b[key]),
    );
  }

  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((item, index) => isSameJson(item, b[index]));
  }

  return a === b;
}
