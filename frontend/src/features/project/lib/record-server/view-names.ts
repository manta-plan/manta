// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

// The views the `pypsa-eur` pack adds to a registration, which the app's SQL
// names `manta.<view>`.
const PACK = "pypsa-eur";
const PACK_VIEWS = new Set([
  "bus_location",
  "locations",
  "location_zones",
  "branches",
  "attached",
  "regions",
  "entity_geometry",
  "snapshot",
  "connection_site",
  "entity_site",
]);
// The views a registration holds beside its schemas.
const REGISTRATION_VIEWS = new Set(["attribute_summary", "ctype_attributes"]);

// A record view in `prefix`, from the name the app's SQL uses: `schema.view`,
// or `manta.<view>` for the app's own views.
export function viewName(name: string, prefix: string): string {
  const [schema, view] = name.split(/\.(.*)/s);
  if (schema !== "manta") return `${prefix}.${name}`;
  if (PACK_VIEWS.has(view)) return `${prefix}."${PACK}".${view}`;
  if (REGISTRATION_VIEWS.has(view)) return `${prefix}.${view}`;
  throw new Error(`The record has no view manta.${view}.`);
}
