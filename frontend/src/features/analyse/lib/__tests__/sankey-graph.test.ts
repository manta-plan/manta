// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import type { QueryResult } from "../custom-query";
import { edgesOf, sankeyGraph } from "../sankey-graph";

const edge = (source: string, target: string, value = 1) => ({ source, target, value });

describe("sankeyGraph", () => {
  it("keeps the edges of a graph without cycles as they are", () => {
    const graph = sankeyGraph([edge("gas", "AC", 3), edge("solar", "AC", 2), edge("AC", "demand")]);
    expect(graph.loops).toBe(0);
    expect(graph.links).toHaveLength(3);
    expect(graph.nodes.map((node) => node.id)).toEqual(["AC", "demand", "gas", "solar"]);
  });

  it("sends the edge that closes a cycle to a copy of its target", () => {
    const graph = sankeyGraph([
      edge("wind", "AC"),
      edge("AC", "electrolysis"),
      edge("electrolysis", "H2"),
      edge("H2", "fuel cell"),
      edge("fuel cell", "AC"),
    ]);
    expect(graph.loops).toBe(1);
    const back = graph.links.find((link) => link.source === "fuel cell");
    expect(back?.target).not.toBe("AC");
    const copy = graph.nodes.find((node) => node.id === back?.target);
    expect(copy?.label).toBe("AC");
    expect(graph.nodes.filter((node) => node.label === "AC")).toHaveLength(2);
  });

  it("leaves no cycle behind, however the edges loop", () => {
    const graph = sankeyGraph([
      edge("a", "b"),
      edge("b", "c"),
      edge("c", "a"),
      edge("c", "b"),
      edge("b", "a"),
    ]);
    const into = new Map<string, string[]>();
    for (const link of graph.links)
      into.set(link.source, [...(into.get(link.source) ?? []), link.target]);
    const visiting = new Set<string>();
    const acyclic = (name: string): boolean => {
      if (visiting.has(name)) return false;
      visiting.add(name);
      const ok = (into.get(name) ?? []).every(acyclic);
      visiting.delete(name);
      return ok;
    };
    expect(graph.nodes.every((node) => acyclic(node.id))).toBe(true);
    expect(graph.links).toHaveLength(5);
  });

  it("shares one copy between the edges that return to the same node", () => {
    const graph = sankeyGraph([edge("a", "b"), edge("b", "a"), edge("b", "c"), edge("c", "a")]);
    expect(graph.loops).toBe(2);
    expect(graph.nodes.filter((node) => node.label === "a")).toHaveLength(2);
  });
});

describe("edgesOf", () => {
  it("reads the X labels as sources and the series as targets, leaving out empty and self edges", () => {
    const result = {
      xLabels: ["gas", "AC"],
      series: [
        { name: "AC", values: [4, 9] },
        { name: "demand", values: [null, 4] },
        { name: "H2", values: [0, 1] },
      ],
    } as QueryResult;
    expect(edgesOf(result)).toEqual([
      edge("gas", "AC", 4),
      edge("AC", "demand", 4),
      edge("AC", "H2", 1),
    ]);
  });

  it("gives a copy an id no original node has", () => {
    const graph = sankeyGraph([edge("A", "B"), edge("B", "A"), edge("x", "A ↩")]);
    const ids = graph.nodes.map((node) => node.id);
    expect(new Set(ids).size, "node ids stay unique").toBe(ids.length);
  });
});
