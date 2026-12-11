// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { fieldLabel } from "../../level/snapshots";
import { dimensionField, type FilterDimension } from "./inspect-filters";

// What a filter dimension is called: a snapshot field by its label
// ("investment period", "weather year"), the rest by name.

const DESCRIPTIONS: Record<"bus" | "country" | "carrier", string> = {
  bus: "bus",
  country: "bus country",
  carrier: "carrier",
};

const PLURALS: Record<"bus" | "country" | "carrier", string> = {
  bus: "buses",
  country: "countries",
  carrier: "carriers",
};

/** A bus property or a dimension of the results, for the label placeholder. */
export function dimensionDescription(dimension: FilterDimension): string {
  const field = dimensionField(dimension);
  return field === null
    ? DESCRIPTIONS[dimension as keyof typeof DESCRIPTIONS]
    : fieldLabel(field).toLowerCase();
}

export function dimensionPlural(dimension: FilterDimension): string {
  const field = dimensionField(dimension);
  return field === null
    ? PLURALS[dimension as keyof typeof PLURALS]
    : `${fieldLabel(field).toLowerCase()}s`;
}
