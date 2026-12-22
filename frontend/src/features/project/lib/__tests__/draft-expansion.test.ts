// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import {
  expandChanges,
  MAX_VALUES_PER_OPERATION,
  storedKey,
  type DraftBase,
} from "../draft-expansion";
import type { DraftAttributeChange, DraftChange, DraftListTarget } from "../draft-scenarios";

const filter = { kind: "filter", ctype: "Generator", carrier: null, location: null } as const;
const entity = (name: string) =>
  ({ kind: "entity", entity: name, ctype: "Generator", carrier: null, location: null }) as const;

const change = (
  id: string,
  op: DraftAttributeChange["op"],
  value: number,
  target: DraftAttributeChange["target"] = filter,
  attribute = "capital_cost",
): DraftAttributeChange => ({ id, kind: "attribute", attribute, target, op, value });

const base = (
  matches: DraftBase["matches"],
  stored: DraftBase["stored"] = {},
  periods: string[] = ["2030", "2040"],
): DraftBase => ({ matches, stored, periods });

describe("expanding the changes of a draft", () => {
  it("sets one entity with one operation at that entity", () => {
    const { operations, leftOut } = expandChanges([change("a", "set", 5, entity("g1"))], base({}));

    expect(operations).toEqual([
      { op: "set", name: "capital_cost", at: { entity: "g1" }, value: 5 },
    ]);
    expect(leftOut, "a set needs no stored value").toBe(0);
  });

  it("sets the matched entities with one operation that lists them", () => {
    const { operations } = expandChanges([change("a", "set", 5)], base({ a: ["g1", "g2"] }));

    expect(operations).toEqual([
      { op: "set", name: "capital_cost", at: { entity: ["g1", "g2"] }, value: 5 },
    ]);
  });

  it("makes no operation for a filter that matches nothing", () => {
    expect(expandChanges([change("a", "set", 5)], base({ a: [] })).operations).toEqual([]);
  });

  it("multiplies and adds constants into one operation with values aligned to the entities", () => {
    const stored = {
      [storedKey("g1", "capital_cost")]: { constant: 10 },
      [storedKey("g2", "capital_cost")]: { constant: 20 },
    };
    const { operations } = expandChanges(
      [change("a", "multiply", 1.5), change("b", "add", 1, entity("g1"))],
      base({ a: ["g1", "g2"] }, stored),
    );

    expect(operations).toEqual([
      { op: "set", name: "capital_cost", at: { entity: ["g1", "g2"] }, values: [15, 30] },
      { op: "set", name: "capital_cost", at: { entity: ["g1"] }, values: [16] },
    ]);
  });

  it("leaves out and counts the entities with no stored value", () => {
    const { operations, leftOut } = expandChanges(
      [change("a", "multiply", 2), change("b", "add", 1)],
      base(
        { a: ["g1", "g2", "g3"], b: ["g3"] },
        { [storedKey("g1", "capital_cost")]: { constant: 4 } },
      ),
    );

    expect(operations, "only g1 has a value to change").toHaveLength(1);
    expect(operations[0].values).toEqual([8]);
    expect(leftOut, "g2 and g3 once each, though g3 is in two changes").toBe(2);
  });

  it("starts a later change from what the earlier ones left", () => {
    const { operations, leftOut } = expandChanges(
      [change("a", "set", 10), change("b", "multiply", 3), change("c", "add", 1)],
      base({ a: ["g1"], b: ["g1"], c: ["g1"] }),
    );

    expect(operations.map((operation) => operation.value ?? operation.values)).toEqual([
      10,
      [30],
      [31],
    ]);
    expect(leftOut, "the set gave g1 a value to multiply").toBe(0);
  });

  it("multiplies a series value by value, one operation per entity", () => {
    const series = (values: number[]) => ({
      series: [{ period: null, timesteps: ["2030-01-01T00:00:00", "2030-01-01T01:00:00"], values }],
    });
    const { operations } = expandChanges(
      [change("a", "multiply", 2, filter, "p_max_pu")],
      base(
        { a: ["w1", "w2"] },
        {
          [storedKey("w1", "p_max_pu")]: series([0.5, 1]),
          [storedKey("w2", "p_max_pu")]: series([0.25, 0.75]),
        },
      ),
    );

    expect(operations).toEqual([
      {
        op: "set",
        name: "p_max_pu",
        at: { entity: "w1", timestep: ["2030-01-01T00:00:00", "2030-01-01T01:00:00"] },
        values: [1, 2],
      },
      {
        op: "set",
        name: "p_max_pu",
        at: { entity: "w2", timestep: ["2030-01-01T00:00:00", "2030-01-01T01:00:00"] },
        values: [0.5, 1.5],
      },
    ]);
  });

  it("splits a series by period when the record has periods", () => {
    const { operations } = expandChanges(
      [change("a", "add", 1, entity("w1"), "p_max_pu")],
      base(
        {},
        {
          [storedKey("w1", "p_max_pu")]: {
            series: [
              { period: 2030, timesteps: ["2030-01-01T00:00:00"], values: [1] },
              { period: 2040, timesteps: ["2040-01-01T00:00:00"], values: [2] },
            ],
          },
        },
      ),
    );

    expect(operations.map((operation) => operation.at)).toEqual([
      { entity: "w1", period: 2030, timestep: ["2030-01-01T00:00:00"] },
      { entity: "w1", period: 2040, timestep: ["2040-01-01T00:00:00"] },
    ]);
    expect(operations.map((operation) => operation.values)).toEqual([[2], [3]]);
  });

  it.each([
    ["multiply", 10, [20]],
    ["set", 0, [0]],
  ] as const)(
    "%s by %d active in 2040 rewrites only that period's snapshots of a series",
    (op, value, values) => {
      const active = { ...filter, periods: ["2040"], scope: "active" as const };
      const { operations } = expandChanges(
        [change("a", op, value, active, "p_max_pu")],
        base(
          { a: ["w1", "g1"] },
          {
            [storedKey("w1", "p_max_pu")]: {
              series: [
                { period: 2030, timesteps: ["2030-01-01T00:00:00"], values: [1] },
                { period: 2040, timesteps: ["2040-01-01T00:00:00"], values: [2] },
              ],
            },
            [storedKey("g1", "p_max_pu")]: { constant: 0.5 },
          },
        ),
      );

      expect(operations, "a constant changes whole; the series only in 2040").toEqual([
        {
          op: "set",
          name: "p_max_pu",
          at: { entity: ["g1"] },
          values: [op === "set" ? 0 : 5],
        },
        {
          op: "set",
          name: "p_max_pu",
          at: { entity: "w1", period: 2040, timestep: ["2040-01-01T00:00:00"] },
          values,
        },
      ]);
    },
  );

  it.each([
    ["set", 0, [{ op: "set", name: "p_max_pu", at: { entity: ["w1", "g1"] }, value: 0 }]],
    [
      "multiply",
      10,
      [
        { op: "set", name: "p_max_pu", at: { entity: ["g1"] }, values: [5] },
        {
          op: "set",
          name: "p_max_pu",
          at: { entity: "w1", period: 2030, timestep: ["2030-01-01T00:00:00"] },
          values: [10],
        },
        {
          op: "set",
          name: "p_max_pu",
          at: { entity: "w1", period: 2040, timestep: ["2040-01-01T00:00:00"] },
          values: [20],
        },
      ],
    ],
  ] as const)(
    "%s by %d for a list changes each entity whole, in every period",
    (op, value, expected) => {
      const list: DraftListTarget = {
        kind: "entities",
        entities: ["w1", "g1"],
        ctype: "Generator",
        period: "2040",
      };
      const { operations } = expandChanges(
        [change("a", op, value, list, "p_max_pu")],
        base(
          { a: ["w1", "g1"] },
          {
            [storedKey("w1", "p_max_pu")]: {
              series: [
                { period: 2030, timesteps: ["2030-01-01T00:00:00"], values: [1] },
                { period: 2040, timesteps: ["2040-01-01T00:00:00"], values: [2] },
              ],
            },
            [storedKey("g1", "p_max_pu")]: { constant: 0.5 },
          },
        ),
      );

      expect(operations, "the period the table showed narrows nothing").toEqual(expected);
    },
  );

  it.each([
    ["every period of the record", ["2030", "2040"], "active", ["2030", "2040"]],
    ["no scope stored", ["2040"], undefined, ["2030", "2040"]],
    ["the one period of the record", ["2030"], "active", ["2030"]],
    ["a record without periods", [""], "active", [""]],
  ] as const)(
    "sets a whole series to a constant for a filter of %s",
    (_, periods, scope, recordPeriods) => {
      const target = { ...filter, periods: [...periods], ...(scope ? { scope } : {}) };
      const { operations } = expandChanges(
        [change("a", "set", 0, target, "p_max_pu")],
        base(
          { a: ["w1"] },
          {
            [storedKey("w1", "p_max_pu")]: {
              series: [{ period: 2030, timesteps: ["2030-01-01T00:00:00"], values: [1] }],
            },
          },
          [...recordPeriods],
        ),
      );

      expect(operations).toEqual([{ op: "set", name: "p_max_pu", at: { entity: "w1" }, value: 0 }]);
    },
  );

  it("starts a later change from the whole series an earlier period-only change left", () => {
    const active = { ...filter, periods: ["2040"], scope: "active" as const };
    const { operations } = expandChanges(
      [change("a", "multiply", 10, active, "p_max_pu"), change("b", "add", 1, filter, "p_max_pu")],
      base(
        { a: ["w1"], b: ["w1"] },
        {
          [storedKey("w1", "p_max_pu")]: {
            series: [
              { period: 2030, timesteps: ["2030-01-01T00:00:00"], values: [1] },
              { period: 2040, timesteps: ["2040-01-01T00:00:00"], values: [2] },
            ],
          },
        },
      ),
    );

    expect(operations.map((operation) => operation.values)).toEqual([[20], [2], [21]]);
  });

  it("splits a change into operations of at most the limit, keeping values aligned", () => {
    const count = MAX_VALUES_PER_OPERATION + 5;
    const entities = Array.from({ length: count }, (_, index) => `g${index}`);
    const stored = Object.fromEntries(
      entities.map((name, index) => [storedKey(name, "capital_cost"), { constant: index }]),
    );

    const { operations } = expandChanges([change("a", "add", 1)], base({ a: entities }, stored));

    expect(operations.map((operation) => (operation.values ?? []).length)).toEqual([
      MAX_VALUES_PER_OPERATION,
      5,
    ]);
    expect(operations[1].at.entity, "the second part starts where the first stopped").toEqual(
      entities.slice(MAX_VALUES_PER_OPERATION),
    );
    expect(operations[1].values).toEqual([20001, 20002, 20003, 20004, 20005]);
  });

  it("splits a long series by snapshots", () => {
    const length = MAX_VALUES_PER_OPERATION + 1;
    const timesteps = Array.from({ length }, (_, index) => `t${index}`);
    const { operations } = expandChanges(
      [change("a", "add", 1, entity("w1"), "p_max_pu")],
      base(
        {},
        {
          [storedKey("w1", "p_max_pu")]: {
            series: [{ period: null, timesteps, values: timesteps.map(() => 0) }],
          },
        },
      ),
    );

    expect(operations.map((operation) => operation.values?.length)).toEqual([
      MAX_VALUES_PER_OPERATION,
      1,
    ]);
    expect(operations[1].at.timestep).toEqual(["t20000"]);
  });

  it("leaves out an entity whose result is not a finite number", () => {
    const { operations, leftOut } = expandChanges(
      [change("a", "multiply", Number.POSITIVE_INFINITY)],
      base({ a: ["g1"] }, { [storedKey("g1", "capital_cost")]: { constant: 1 } }),
    );

    expect(operations).toEqual([]);
    expect(leftOut, "the session refuses infinity sent as a number").toBe(1);
  });

  it("does not expand a new entity", () => {
    const added: DraftChange = {
      id: "n",
      kind: "new-entity",
      entity: "x",
      ctype: "Generator",
      carrier: null,
      buses: {},
      values: {},
    };

    expect(expandChanges([added], base({})).operations).toEqual([]);
  });
});
