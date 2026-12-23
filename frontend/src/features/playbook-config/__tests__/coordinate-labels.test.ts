// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it, vi } from "vitest";
import { RecordHandle } from "../../project/lib/record-server/handle";
import { inOptionOrder, loadCoordinateLabels, matchLabel, toLabel } from "../coordinate-labels";

const api = vi.hoisted(() => ({
  putRegistration: vi.fn(),
  onSessionOpened: vi.fn(() => () => {}),
}));
vi.mock("../../project/lib/record-server/api", () => api);

async function load(
  revision: string,
  dimensions: string[] | undefined,
  type: string | null,
  labels: unknown[],
) {
  const handle = new RecordHandle("project", "store", revision, new Map());
  api.putRegistration.mockResolvedValue({
    name: revision,
    prefix: handle.prefix,
    kind: "view",
    views: dimensions === undefined ? {} : { dimensions },
    manifest: { schema: {} },
  });
  const sqls: string[] = [];
  vi.spyOn(RecordHandle.prototype, "serverQuery").mockImplementation(async (sql: string) => {
    sqls.push(sql);
    if (sql.includes("typeof")) return type === null ? [] : [{ type }];
    return labels.map((label) => ({ label }));
  });
  return { loaded: await loadCoordinateLabels(handle, "period"), sqls };
}

describe("loadCoordinateLabels", () => {
  it.each([
    ["without-dim", ["bus"], "BIGINT"],
    ["without-dimension-views", undefined, "BIGINT"],
    ["empty-dim", ["period"], null],
  ])("offers no labels for a record %s", async (revision, dimensions, type) => {
    const { loaded } = await load(revision, dimensions, type, [2030]);
    expect(loaded).toEqual({ labels: [], unpickableType: null });
  });

  it.each([
    ["BIGINT", [2030, 2040]],
    ["VARCHAR", ["2030", "2040"]],
    ["ENUM('2030', '2040')", ["2030", "2040"]],
    ["TIMESTAMP", ["2030-01-01T00:00:00"]],
  ])("reads labels of type %s as they are", async (type, labels) => {
    const { loaded } = await load(type, ["period"], type, labels);
    expect(loaded).toEqual({ labels, unpickableType: null });
  });

  it("reads timestamps as ISO 8601 text", async () => {
    const { sqls } = await load("timestamp-sql", ["period"], "TIMESTAMP", []);
    expect(sqls.at(-1)).toContain(`strftime("period", '%Y-%m-%dT%H:%M:%S')`);
  });

  it.each(["DATE", "DOUBLE", "INTEGER", "TIMESTAMP WITH TIME ZONE", "TIMESTAMP_NS"])(
    "offers no labels of type %s",
    async (type) => {
      const { loaded, sqls } = await load(type, ["period"], type, [2030]);
      expect(loaded).toEqual({ labels: [], unpickableType: type });
      expect(sqls).toHaveLength(1);
    },
  );
});

describe("toLabel", () => {
  it.each([
    [2030, 2030],
    ["DE0 1", "DE0 1"],
  ])("keeps %s as %j", (value, expected) => {
    expect(toLabel(value)).toBe(expected);
  });

  it.each([null, true, 0.5, 2030n, { period: 2030 }])("refuses %s", (value) => {
    expect(() => toLabel(value)).toThrow("neither a whole number nor text");
  });
});

describe("inOptionOrder", () => {
  it("orders what is picked as the options are, after what is none of them", () => {
    expect(inOptionOrder([2050, 1999, 2030], [2030, 2040, 2050])).toEqual([1999, 2030, 2050]);
  });
});

describe("matchLabel", () => {
  it.each([
    ["2030", [2030, 2040], 2030],
    ["DE0 1", ["DE0 1"], "DE0 1"],
    ["2035", [2030, 2040], "2035"],
    [2030, [2030], 2030],
    [undefined, [2030], undefined],
  ])("turns %j among %j into %j", (value, labels, expected) => {
    expect(matchLabel(value, labels)).toBe(expected);
  });
});
