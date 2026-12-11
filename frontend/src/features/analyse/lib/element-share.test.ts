// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import { ELEMENT_STRING_PREFIX, encodeElement, parseImport } from "./element-share";
import type { CustomQuery } from "./custom-query";
import { newCustomItem, type CustomItem } from "./element-sets";

const EMPTY_ERROR = "Paste an element string or a SQL query first.";
const UNREADABLE_ERROR = "This isn’t an element string or a SQL query Manta can read.";

const query: CustomQuery = {
  table: "supply",
  aggregate: "avg",
  groupBy: ["carrier", "bus"],
  where: [
    { column: "period", placeholder: "snapshot" },
    { column: "snapshot", placeholder: "snapshot", except: ["weather_year"] },
    { column: "carrier", values: ["wind", "it's"] },
  ],
  orderBy: { by: "value", direction: "desc" },
  limit: 5,
};

const element = (title: string): CustomItem =>
  newCustomItem({
    title,
    subtitle: "Per carrier",
    query,
    chart: "stacked-bar",
    mapViewState: { longitude: 1, latitude: 2, zoom: 3, bearing: 4, pitch: 5 },
  });

const withoutId = ({ id: _id, ...rest }: CustomItem) => rest;

const stringFor = (payload: unknown) => ELEMENT_STRING_PREFIX + btoa(JSON.stringify(payload));

describe("encodeElement and parseImport", () => {
  it("round-trips an element apart from its id", () => {
    const original = element("Supply by carrier");
    const parsed = parseImport(encodeElement(original));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(withoutId(parsed.item)).toEqual(withoutId(original));
    expect(parsed.item.id, "the import gets an id of its own").not.toBe(original.id);
  });

  it("keeps SQL written in the editor, not the SQL its query would make", () => {
    const sql = "SELECT carrier, SUM(value) AS value\nFROM withdrawal\nGROUP BY carrier";
    const original = { ...element("Withdrawal"), mode: "sql" as const, sql };
    const parsed = parseImport(encodeElement(original));
    expect(parsed.ok && parsed.item.sql).toBe(sql);
    expect(parsed.ok && parsed.item.mode).toBe("sql");
  });

  it("starts the string with the versioned prefix and leaves out ids", () => {
    const original = element("Supply");
    const encoded = encodeElement(original);
    expect(encoded.startsWith("manta-element:v1:")).toBe(true);
    expect(atob(encoded.slice(ELEMENT_STRING_PREFIX.length))).not.toContain(original.id);
  });

  it.each(["Électricité — 風力 ⚡", "naïve 日本語 😀"])("keeps a unicode title: %s", (title) => {
    const parsed = parseImport(encodeElement(element(title)));
    expect(parsed.ok && parsed.item.title).toBe(title);
  });

  it("reads a legacy period placeholder as following the period field", () => {
    const good = JSON.parse(atob(encodeElement(element("A")).slice(ELEMENT_STRING_PREFIX.length)));
    const legacy = {
      ...good,
      query: { ...good.query, where: [{ column: "period", placeholder: "period" }] },
    };
    const parsed = parseImport(stringFor(legacy));
    expect(parsed.ok && parsed.item.query.where).toEqual([
      { column: "period", placeholder: "snapshot" },
    ]);
  });

  it("reads the fields a condition on every snapshot field leaves out lower-cased", () => {
    const good = JSON.parse(atob(encodeElement(element("A")).slice(ELEMENT_STRING_PREFIX.length)));
    const except = { column: "snapshot", placeholder: "snapshot", except: [" Weather_Year"] };
    const parsed = parseImport(stringFor({ ...good, query: { ...good.query, where: [except] } }));
    expect(parsed.ok && parsed.item.query.where).toEqual([{ ...except, except: ["weather_year"] }]);
  });

  it("tolerates whitespace around the string", () => {
    expect(parseImport(`\n  ${encodeElement(element("A"))}  \n`).ok).toBe(true);
  });
});

describe("parseImport of SQL", () => {
  it("makes a custom element in SQL mode from a plain query", () => {
    const sql = "SELECT carrier, SUM(value) AS value\nFROM supply\nGROUP BY carrier";
    const parsed = parseImport(`  ${sql}\n`);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.item).toMatchObject({
      kind: "custom",
      mode: "sql",
      sql,
      title: "Query of supply",
    });
    expect(parsed.item.id).toBeTruthy();
  });

  it("names a query with no readable table plainly", () => {
    const parsed = parseImport("select 1 from (select 2)");
    expect(parsed.ok && parsed.item.title).toBe("SQL query");
  });
});

describe("parseImport errors", () => {
  it.each(["", "   \n\t"])("refuses empty text: %j", (text) => {
    expect(parseImport(text)).toEqual({ ok: false, error: EMPTY_ERROR });
  });

  it.each([
    "hello world",
    "DROP TABLE supply",
    "manta-element:v2:abcd",
    `${ELEMENT_STRING_PREFIX}!!!not base64!!!`,
    `${ELEMENT_STRING_PREFIX}${btoa("{not json")}`,
    `${ELEMENT_STRING_PREFIX}${btoa("\xff\xfe")}`,
    `${ELEMENT_STRING_PREFIX}${btoa("[]")}`,
    `${ELEMENT_STRING_PREFIX}x`,
  ])("refuses unreadable text: %s", (text) => {
    expect(parseImport(text)).toEqual({ ok: false, error: UNREADABLE_ERROR });
  });

  it("refuses a payload whose shape is wrong", () => {
    const good = JSON.parse(atob(encodeElement(element("A")).slice(ELEMENT_STRING_PREFIX.length)));
    const broken = [
      { ...good, title: 3 },
      { ...good, kind: "note" },
      { ...good, settings: { ...good.settings, chart: "pie" } },
      { ...good, settings: { ...good.settings, mapViewState: { zoom: 1 } } },
      { ...good, query: { ...good.query, aggregate: "median" } },
      { ...good, query: { ...good.query, groupBy: ["a", "b", "c"] } },
      { ...good, query: { ...good.query, where: [{ column: "x", placeholder: "nope" }] } },
      { ...good, query: { ...good.query, where: [{ column: "x", values: [1] }] } },
      ...[
        { column: "bus", placeholder: "buses", except: ["x"] },
        { column: "period", placeholder: "snapshot", except: ["weather_year"] },
        { column: "snapshot", placeholder: "snapshot", except: [] },
        { column: "snapshot", placeholder: "snapshot", except: ["timestep"] },
        { column: "snapshot", placeholder: "snapshot", except: "weather_year" },
      ].map((condition) => ({ ...good, query: { ...good.query, where: [condition] } })),
      { ...good, query: { ...good.query, limit: -1 } },
      { ...good, query: null },
    ];
    for (const payload of broken) {
      expect(parseImport(stringFor(payload)).ok, JSON.stringify(payload)).toBe(false);
    }
  });
});
