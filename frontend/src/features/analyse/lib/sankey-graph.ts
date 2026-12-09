// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import type { QueryResult } from "./custom-query";

// A Sankey diagram from a query of edges: `source` on the X axis, `target` as
// the series. ECharts refuses a graph with a cycle (AC → electrolysis → H2 →
// fuel cell → AC), so each edge that closes a cycle ends at a second copy of
// its target instead: the loop is drawn out of the node and back into a node
// of the same name on the far side.

export interface SankeyEdge {
  source: string;
  target: string;
  value: number;
}

export interface SankeyNode {
  /** Unique within the diagram; a copy's id differs from its label. */
  id: string;
  label: string;
}

export interface SankeyGraph {
  nodes: SankeyNode[];
  links: SankeyEdge[];
  /** How many edges were redirected to a copy to break a cycle. */
  loops: number;
}

const RETURN_SUFFIX = " ↩";

/** The edges a result holds: every positive value of source (X label) to target (series). */
export function edgesOf(result: QueryResult): SankeyEdge[] {
  return result.series.flatMap((series) =>
    result.xLabels.flatMap((source, index) => {
      const value = series.values[index];
      return value !== null && value !== undefined && value > 0 && source !== series.name
        ? [{ source, target: series.name, value }]
        : [];
    }),
  );
}

/** The nodes and links of a diagram without cycles. */
export function sankeyGraph(edges: SankeyEdge[]): SankeyGraph {
  const outgoing = new Map<string, SankeyEdge[]>();
  const incoming = new Set<string>();
  const names = new Set<string>();
  for (const edge of edges) {
    names.add(edge.source).add(edge.target);
    incoming.add(edge.target);
    outgoing.set(edge.source, [...(outgoing.get(edge.source) ?? []), edge]);
  }
  const order = [...names].sort();
  const roots = [...order.filter((name) => !incoming.has(name)), ...order];

  const state = new Map<string, "open" | "done">();
  const copies = new Map<string, string>();
  const copyId = (name: string) => {
    const known = copies.get(name);
    if (known !== undefined) return known;
    let id = `${name}${RETURN_SUFFIX}`;
    while (names.has(id) || [...copies.values()].includes(id)) id += RETURN_SUFFIX;
    copies.set(name, id);
    return id;
  };
  const links: SankeyEdge[] = [];
  let loops = 0;
  const visit = (name: string) => {
    state.set(name, "open");
    const edgesOut = [...(outgoing.get(name) ?? [])].sort((a, b) =>
      a.target.localeCompare(b.target),
    );
    for (const edge of edgesOut) {
      if (state.get(edge.target) === "open") {
        links.push({ ...edge, target: copyId(edge.target) });
        loops++;
      } else {
        links.push(edge);
        if (!state.has(edge.target)) visit(edge.target);
      }
    }
    state.set(name, "done");
  };
  for (const name of roots) if (!state.has(name)) visit(name);

  const nodes: SankeyNode[] = [
    ...order.map((name) => ({ id: name, label: name })),
    ...[...copies]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([name, id]) => ({ id, label: name })),
  ];
  return { nodes, links, loops };
}
