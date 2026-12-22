// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it, vi } from "vitest";
import { openedSession, session, stubBrowser } from "./fake-session";

vi.mock("../api", () => ({
  openSession: async (project: string) => openedSession(project, 1),
  putRegistration: async (_project: string, name: string) => ({
    name,
    prefix: `manta."${name}"`,
    kind: "view",
    views: {},
    manifest: { schema: {} },
  }),
  onSessionOpened: () => () => {},
}));
vi.mock("@duckdb/duckdb-wasm", async () => (await import("./fake-session")).duckdb);
vi.mock("../../../../auth/session", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../../auth/session")>()),
  getValidAccess: async () => (await import("./fake-session")).access(),
}));

import { RecordHandle } from "../handle";
import { getEntity, variedAlong } from "../queries";
import type { AttributeSpec, Manifest } from "../types";

stubBrowser();

describe("getEntity", () => {
  it("retries the ctype's attributes after a lookup failed", async () => {
    let failing = true;
    session.rows = (sql) => {
      if (sql.includes("properties.entity")) return [{ ctype: "Generator" }];
      if (!sql.includes("ctype_attributes")) return [];
      if (failing) throw new Error("The query was interrupted");
      return [{ attribute: "p_nom" }];
    };
    const handle = new RecordHandle("p", "s", "base", new Map());
    const spec = { default: 0, default_by: {} } as unknown as AttributeSpec;
    const manifest = { attributes: { p_nom: spec } } as unknown as Manifest;

    await expect(getEntity(handle, "gen", manifest)).rejects.toThrow("interrupted");
    failing = false;
    const detail = await getEntity(handle, "gen", manifest);

    expect(
      detail!.attributes.map((attribute) => attribute.name),
      "a failed lookup isn't cached",
    ).toEqual(["p_nom"]);
  });
});

describe("variedAlong", () => {
  it("lists the dimensions any before_varies flags, sorted", () => {
    const varies = [
      { snapshot: true, entity: false, scenario: false },
      { snapshot: false, entity: false, scenario: true },
      { snapshot: true, entity: false, scenario: false },
    ];

    expect(variedAlong(varies)).toEqual(["scenario", "snapshot"]);
    expect(variedAlong([{ snapshot: false, entity: false }])).toEqual([]);
  });
});
