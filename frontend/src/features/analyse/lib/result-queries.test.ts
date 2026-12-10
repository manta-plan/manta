// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import {
  BUILT_IN_QUERIES,
  builtInQuery,
  checkOutput,
  compileQuerySql,
  normalisedUnit,
  queryColumns,
  resolveSnapshotParts,
} from "./result-queries";

const FIELDS = [[[]], [["period"]], [["planning_horizon"]], [["period", "weather_year"]]] as [
  string[],
][];

describe("resolveSnapshotParts", () => {
  it.each<[string[], Record<string, string>]>([
    [
      [],
      {
        "@field_selects(s.snapshot)": "",
        "@field_columns(t)": "",
        "@fields_equal(a, t)": "true",
        "@fields_label(snapshot)": "''",
        "@period_num(snapshot)": "NULL::DOUBLE",
        "@timestep(snapshot)": "snapshot",
      },
    ],
    [
      ["period"],
      {
        "@field_selects(s.snapshot)": 'CAST(s.snapshot."period" AS VARCHAR) AS "period",',
        "@field_columns(t)": 't."period",',
        "@fields_equal(a, t)": 'a."period" = t."period"',
        "@fields_label(snapshot)": `CAST(snapshot."period" AS VARCHAR) || ' · '`,
        "@period_num(snapshot)": "snapshot.period",
        "@timestep(snapshot)": "snapshot.timestep",
      },
    ],
    [
      ["planning_horizon"],
      {
        "@field_selects(s.snapshot)":
          'CAST(s.snapshot."planning_horizon" AS VARCHAR) AS "planning_horizon",',
        "@field_columns(t)": 't."planning_horizon",',
        "@fields_equal(a, t)": 'a."planning_horizon" = t."planning_horizon"',
        "@fields_label(snapshot)": `CAST(snapshot."planning_horizon" AS VARCHAR) || ' · '`,
        "@period_num(snapshot)": "NULL::DOUBLE",
        "@timestep(snapshot)": "snapshot.timestep",
      },
    ],
    [
      ["period", "weather_year"],
      {
        "@field_selects(s.snapshot)":
          'CAST(s.snapshot."period" AS VARCHAR) AS "period", CAST(s.snapshot."weather_year" AS VARCHAR) AS "weather_year",',
        "@field_columns(t)": 't."period", t."weather_year",',
        "@fields_equal(a, t)": 'a."period" = t."period" AND a."weather_year" = t."weather_year"',
        "@fields_label(snapshot)": `CAST(snapshot."period" AS VARCHAR) || ' · ' || CAST(snapshot."weather_year" AS VARCHAR) || ' · '`,
        "@period_num(snapshot)": "snapshot.period",
        "@timestep(snapshot)": "snapshot.timestep",
      },
    ],
  ])("writes the markers out for the fields %j", (fields, expected) => {
    const written = Object.keys(expected).map((marker) => [
      marker,
      resolveSnapshotParts(marker, fields),
    ]);
    expect(Object.fromEntries(written)).toEqual(expected);
  });
});

describe("built-in queries", () => {
  it.each(FIELDS)("compile with every marker written out for the fields %j", (fields) => {
    for (const query of BUILT_IN_QUERIES) {
      const sql = compileQuerySql(`SELECT * FROM ${query.name}`, "rec", fields);
      expect(sql, query.name).not.toContain("@");
      if (fields.length === 0) expect(sql, query.name).not.toMatch(/snapshot\.(\w+|"\w+")/);
    }
  });

  it.each(FIELDS)("put the fields %j first in their columns, in struct order", (fields) => {
    expect(queryColumns(builtInQuery("supply")!, fields)).toEqual([
      ...fields,
      "snapshot",
      "bus",
      "carrier",
    ]);
    expect(queryColumns(builtInQuery("capacity")!, fields)).toEqual([
      ...fields,
      "bus",
      "component",
      "carrier",
    ]);
  });

  it.each<[string[], string]>([
    [[], " NULL::DOUBLE AS period_num FROM"],
    [["period"], `CAST(snapshot."period" AS VARCHAR) AS "period", snapshot.period AS period_num`],
    [["planning_horizon"], `AS "planning_horizon", NULL::DOUBLE AS period_num`],
    [["period", "weather_year"], `AS "weather_year", snapshot.period AS period_num`],
  ])(
    "count what is active per field combination, by build year only with a period field: %j",
    (fields, combinations) => {
      const sql = compileQuerySql("SELECT * FROM capacity", "rec", fields);
      expect(sql).toContain(combinations);
      expect(sql, "the build-year check is skipped where period_num is NULL").toContain(
        "y.period_num IS NULL",
      );
      expect(sql, "`active` always applies").toContain("AND coalesce(a.value, true)");
    },
  );
});

describe("normalisedUnit", () => {
  it.each<[string, boolean]>([
    ["€/MWh", true],
    ["t/MWh", true],
    ["MW", false],
    ["TWh", false],
    ["bn €/a", false],
  ])("reads %s as normalised: %s", (unit, normalised) => {
    expect(normalisedUnit(unit)).toBe(normalised);
  });
});

describe("checkOutput", () => {
  it.each(["STRUCT(planning_horizon BIGINT, timestep TIMESTAMP)", "TIMESTAMP"])(
    "takes a snapshot of %s",
    (type) => {
      const check = checkOutput(
        [
          { name: "snapshot", type },
          { name: "value", type: "FLOAT" },
        ],
        "energy",
        [],
        "years",
      );
      expect(check.problems).toEqual([]);
    },
  );

  it.each([
    ["planning_horizon", "years", "all of them."],
    ["period", "years", "all of them (periods weighted by years)."],
    ["period", "objective", "all of them (periods discounted)."],
    ["period", "none", "all of them (periods unweighted)."],
  ] as const)("notes the snapshot field %s, weighting periods by %s", (field, weighting, end) => {
    const check = checkOutput(
      [
        { name: field, type: "VARCHAR" },
        { name: "value", type: "DOUBLE" },
      ],
      "static",
      [field, "weather_year"],
      weighting,
    );
    expect(check.notes[0]).toMatch(new RegExp(`^\`${field}\`: snapshot fields`));
    expect(check.notes[0].endsWith(end)).toBe(true);
  });
});
