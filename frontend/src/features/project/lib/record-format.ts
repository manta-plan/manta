// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import type { AttributeSpec } from "./record-server/types";

// Display text for record ids and values.

// Entity ids are PyPSA-Eur strings that start with their location:
// "way/87779917-380 0 onwind-2030". Under a location the rest says what it
// is ("0 onwind-2030"); ids that don't start with it (pipelines, loads named
// after their bus) stay whole.
export function entityLabel(entity: string, location: string | null): string {
  if (location && entity.startsWith(`${location} `)) return entity.slice(location.length + 1);
  return entity;
}

// Buses at a location are named "<location> <carrier>"; the AC bus is the
// location itself, so it reads as its carrier.
export function busLabel(bus: string, location: string, carrier: string): string {
  if (bus === location) return carrier;
  return bus.startsWith(`${location} `) ? bus.slice(location.length + 1) : bus;
}

/** A region code's English name ("HR" is "Croatia"); the code itself when Intl doesn't know it. */
export function countryName(code: string): string {
  try {
    return new Intl.DisplayNames(["en"], { type: "region" }).of(code) ?? code;
  } catch {
    return code;
  }
}

const NUMBER = new Intl.NumberFormat("en-GB", { maximumFractionDigits: 4 });

const YEAR = new Intl.NumberFormat("en-GB", { maximumFractionDigits: 4, useGrouping: false });

export function formatNumber(value: number): string {
  return NUMBER.format(value);
}

/** Whether the attribute holds a year (build_year), shown as 2020, not 2,020. */
export function isYearAttribute(name: string | undefined): boolean {
  return name?.endsWith("_year") ?? false;
}

export function isWkt(text: string): boolean {
  return /^\s*(MULTI)?(POLYGON|LINESTRING|POINT)\s*\(/i.test(text);
}

// A stored value (as text) by the manifest's dtype, with its unit; `name`
// is the attribute's, when known.
export function formatValue(
  text: string | null,
  spec?: Pick<AttributeSpec, "dtype" | "unit"> & { name?: string },
): string {
  if (text === null || text === "") return "—";
  if (isWkt(text)) {
    const points = (text.match(/-?\d+(?:\.\d+)?\s+-?\d+(?:\.\d+)?/g) ?? []).length;
    return `${text.trim().split(/\s|\(/)[0].toLowerCase()}, ${points} points`;
  }
  const dtype = spec?.dtype;
  let shown = text;
  if (
    dtype === "float" ||
    dtype === "int" ||
    (dtype === undefined && /^-?\d+(\.\d+)?(e[-+]?\d+)?$/i.test(text))
  ) {
    const number = Number(text);
    if (Number.isFinite(number))
      shown = isYearAttribute(spec?.name) ? YEAR.format(number) : formatNumber(number);
    else if (text === "inf" || text === "Infinity") shown = "∞";
  }
  return spec?.unit && shown !== "—" ? `${shown} ${spec.unit}` : shown;
}

// Arrow returns timestamps as epoch milliseconds.
const hasRatio = (ratio: number | null): ratio is number =>
  ratio !== null && Number.isFinite(ratio);

// A scenario's after / before, as ×1.3.
export function formatRatio(ratio: number | null): string {
  return hasRatio(ratio) ? `×${Number(ratio.toPrecision(3))}` : "—";
}

/** The hover text of a ratio shown as "—": why there is none. */
export function ratioTitle(ratio: number | null): string | undefined {
  return hasRatio(ratio)
    ? undefined
    : "No ratio: no changed value had a number before it to compare with. That happens when a time series is replaced by one value, or when the value was 0 or not set before.";
}
