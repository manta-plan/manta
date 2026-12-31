// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

/** Proposals as the API answers with them, for the tests. */
export const runProposal = {
  uuid: "proposal-run",
  kind: "start_run",
  source: "mcp",
  source_name: "Laptop",
  project_uuid: "project-1",
  project_name: "Croatia",
  status: "pending",
  error: null as string | null,
  result_uuid: null as string | null,
  created_at: "2026-12-29T10:00:00Z",
  expires_at: "2026-12-30T10:00:00Z",
  decided_at: null as string | null,
  change: {
    playbook_id: "long-term-planning",
    playbook_name: "Long-term planning",
    store: "example",
    scenario: "base" as string | null,
    revision_uuid: "revision-1",
    inputs: { years: [2030, 2050], label: "1", count: 1 } as Record<string, unknown>,
    settings: { "solve/dispatch": { solver: "highs", threads: 4 } } as Record<
      string,
      Record<string, unknown>
    >,
  } as Record<string, unknown>,
};

export type ProposalBody = typeof runProposal;

export const dashboardProposal: ProposalBody = {
  ...runProposal,
  uuid: "proposal-dashboard",
  kind: "create_dashboard",
  source: "rai",
  source_name: null as unknown as string,
  change: {
    name: "Costs",
    result: "latest:base",
    tabs: [
      {
        label: "Overview",
        elements: [
          { id: "total-cost", title: "Total cost" },
          { id: "load", title: "Load" },
        ],
      },
    ],
  },
};
