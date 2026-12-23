// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import { qualify } from "../../../../analyse/lib/result-queries";
import { viewName } from "../view-names";

const PREFIX = 'manta."v1"';

describe("viewName", () => {
  it("keeps a record schema's view in the registration", () => {
    expect(viewName("properties.entity", PREFIX)).toBe('manta."v1".properties.entity');
  });

  it("reads the map and topology views from the pypsa-eur pack", () => {
    expect(viewName("manta.locations", PREFIX)).toBe('manta."v1"."pypsa-eur".locations');
    expect(viewName("manta.bus_location", PREFIX)).toBe('manta."v1"."pypsa-eur".bus_location');
  });

  it("reads the summaries from the registration itself", () => {
    expect(viewName("manta.attribute_summary", PREFIX)).toBe('manta."v1".attribute_summary');
    expect(viewName("manta.ctype_attributes", PREFIX)).toBe('manta."v1".ctype_attributes');
  });

  it("names the view a record lacks in the error", () => {
    expect(() => viewName("manta.scenario_changes", PREFIX)).toThrow("manta.scenario_changes");
  });
});

describe("qualify", () => {
  it("puts every record view in the registration, and leaves strings alone", () => {
    const sql = "SELECT 'attributes.p', x FROM attributes.p JOIN manta.locations USING (location)";

    expect(qualify(sql, PREFIX)).toBe(
      `SELECT 'attributes.p', x FROM ${PREFIX}.attributes.p JOIN ${PREFIX}."pypsa-eur".locations USING (location)`,
    );
  });
});
