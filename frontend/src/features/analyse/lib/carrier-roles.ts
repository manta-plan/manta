// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { useSyncExternalStore } from "react";

// Which carriers play a part the dashboards depend on: the variable ones
// (wind, solar, run of river: residual load, curtailment, firm capacity) and
// the one that stands for load shedding. PyPSA-Eur names them one way and other
// models another, so they are a setting of the project, not names in the SQL.
// The setting lives in the browser, per project, and is read into the SQL of
// every computed table through the markers `@variable_carriers` and
// `@shedding_carrier` (see compileQuerySql).

export interface CarrierRoles {
  /** Carriers whose output follows the weather. */
  variable: string[];
  /** The carrier of the generators that stand for load shedding. */
  shedding: string;
}

export const DEFAULT_CARRIER_ROLES: CarrierRoles = {
  variable: [
    "onwind",
    "offwind-ac",
    "offwind-dc",
    "offwind-float",
    "solar",
    "solar-hsat",
    "solar rooftop",
    "ror",
  ],
  shedding: "load",
};

const STORAGE_KEY = "manta.analyse.carrier-roles";

const listeners = new Set<() => void>();
const snapshots = new Map<string, CarrierRoles>();

function readAll(): Record<string, Partial<CarrierRoles>> {
  if (typeof localStorage === "undefined") return {};
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "{}");
    return typeof parsed === "object" && parsed !== null
      ? (parsed as Record<string, Partial<CarrierRoles>>)
      : {};
  } catch {
    return {};
  }
}

/** The names of a comma-separated list, trimmed, without empty or repeated ones. */
export function parseCarrierList(text: string): string[] {
  return [
    ...new Set(
      text
        .split(",")
        .map((name) => name.trim())
        .filter((name) => name !== ""),
    ),
  ];
}

/** A stored setting made whole: what is missing or malformed reads as the default. */
export function completeCarrierRoles(stored: Partial<CarrierRoles> | undefined): CarrierRoles {
  const variable =
    Array.isArray(stored?.variable) && stored.variable.every((name) => typeof name === "string")
      ? stored.variable
      : DEFAULT_CARRIER_ROLES.variable;
  const shedding =
    typeof stored?.shedding === "string" && stored.shedding.trim() !== ""
      ? stored.shedding.trim()
      : DEFAULT_CARRIER_ROLES.shedding;
  return { variable, shedding };
}

/** The roles of a project's carriers; the same object until they change, so React can compare it. */
export function carrierRoles(project: string | null): CarrierRoles {
  if (project === null) return DEFAULT_CARRIER_ROLES;
  const next = completeCarrierRoles(readAll()[project]);
  const known = snapshots.get(project);
  if (known && JSON.stringify(known) === JSON.stringify(next)) return known;
  snapshots.set(project, next);
  return next;
}

export function setCarrierRoles(project: string, roles: CarrierRoles) {
  if (typeof localStorage !== "undefined")
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...readAll(), [project]: roles }));
  listeners.forEach((listener) => listener());
}

export function useCarrierRoles(project: string | null): CarrierRoles {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => carrierRoles(project),
  );
}

const quote = (name: string) => `'${name.replaceAll("'", "''")}'`;

/** `sql` with the carrier markers written out: `@shedding_carrier` as a string, `@variable_carriers` as a list to follow IN. */
export function resolveCarrierRoles(sql: string, roles: CarrierRoles): string {
  const list = roles.variable.length === 0 ? "(NULL)" : `(${roles.variable.map(quote).join(", ")})`;
  return sql
    .replaceAll("@variable_carriers", list)
    .replaceAll("@shedding_carrier", quote(roles.shedding));
}
