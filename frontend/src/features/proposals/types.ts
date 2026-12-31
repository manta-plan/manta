// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import type { JsonObject } from "../../utils/playbookFormTypes";

export const proposalStatuses = [
  "pending",
  "applying",
  "accepted",
  "rejected",
  "failed",
  "expired",
] as const;

export type ProposalStatus = (typeof proposalStatuses)[number];

export type ProposedRun = {
  kind: "start_run";
  playbook_id: string;
  playbook_name: string;
  store: string;
  scenario: string | null;
  revision_uuid: string;
  inputs: JsonObject;
  /** The settings of each step that has any, by step path. */
  settings: Record<string, JsonObject>;
};

export type ProposedDashboard = {
  kind: "create_dashboard";
  name: string;
  /** `latest:<scenario>` or a run's id. */
  result: string;
  tabs: { label: string; elements: { id: string; title: string }[] }[];
};

export type ProposedChange = ProposedRun | ProposedDashboard;

/** A change an AI proposed. Every text in it comes from an AI, so it is shown as plain text only. */
export type Proposal = {
  uuid: string;
  source: string;
  /** The name of the access token the assistant used; null for Rai. */
  source_name: string | null;
  project_uuid: string;
  project_name: string;
  status: ProposalStatus;
  /** Why the change failed. */
  error: string | null;
  /** The run or dashboard the change made. */
  result_uuid: string | null;
  created_at: string;
  expires_at: string;
  decided_at: string | null;
  /** Null when this app cannot show the whole change, which then cannot be accepted here. */
  change: ProposedChange | null;
};

export type ProposalList = { enabled: boolean; items: Proposal[] };
