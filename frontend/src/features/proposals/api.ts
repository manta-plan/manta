// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { getJson, postJson } from "../../api/manta";
import { isObject } from "../../utils/jsonObject";
import type { JsonObject } from "../../utils/playbookFormTypes";
import {
  proposalStatuses,
  type Proposal,
  type ProposalList,
  type ProposalStatus,
  type ProposedChange,
  type ProposedDashboard,
} from "./types";

const proposalsUrl = "/v1/proposals";
const proposalUrl = (uuid: string) => `${proposalsUrl}/${encodeURIComponent(uuid)}`;

/** The user's proposals, pending ones first. One that cannot be read at all is left out. */
export async function listProposals(): Promise<ProposalList> {
  const body = await getJson<unknown>(proposalsUrl);
  if (!isObject(body) || typeof body.enabled !== "boolean" || !Array.isArray(body.items))
    throw new Error("The proposals are not in the expected form.");
  return {
    enabled: body.enabled,
    items: body.items.map(toProposal).filter((proposal) => proposal !== null),
  };
}

export async function getProposal(uuid: string): Promise<Proposal> {
  return readProposal(await getJson<unknown>(proposalUrl(uuid)));
}

/** Has the backend make the change. It also answers when the change failed: see `status`. */
export async function acceptProposal(uuid: string): Promise<Proposal> {
  return readProposal(await postJson<unknown>(`${proposalUrl(uuid)}/accept`, {}));
}

export async function rejectProposal(uuid: string): Promise<Proposal> {
  return readProposal(await postJson<unknown>(`${proposalUrl(uuid)}/reject`, {}));
}

function readProposal(body: unknown): Proposal {
  const proposal = toProposal(body);
  if (proposal === null) throw new Error("The proposal is not in the expected form.");
  return proposal;
}

const isStatus = (value: unknown): value is ProposalStatus =>
  proposalStatuses.some((status) => status === value);

const isTextOrNull = (value: unknown): value is string | null =>
  value === null || typeof value === "string";

/** The proposal in `value`, or null when what identifies it or its state is missing. */
export function toProposal(value: unknown): Proposal | null {
  if (
    !isObject(value) ||
    typeof value.uuid !== "string" ||
    typeof value.source !== "string" ||
    !isTextOrNull(value.source_name) ||
    typeof value.project_uuid !== "string" ||
    typeof value.project_name !== "string" ||
    !isStatus(value.status) ||
    !isTextOrNull(value.error) ||
    !isTextOrNull(value.result_uuid) ||
    typeof value.created_at !== "string" ||
    typeof value.expires_at !== "string" ||
    !isTextOrNull(value.decided_at)
  )
    return null;

  return {
    uuid: value.uuid,
    source: value.source,
    source_name: value.source_name,
    project_uuid: value.project_uuid,
    project_name: value.project_name,
    status: value.status,
    error: value.error,
    result_uuid: value.result_uuid,
    created_at: value.created_at,
    expires_at: value.expires_at,
    decided_at: value.decided_at,
    change: value.truncated === true ? null : toChange(value.kind, value.change),
  };
}

/** Whether `value` has only keys the review shows, so that nothing in it goes unseen. */
function hasOnly(value: JsonObject, keys: string[]) {
  return Object.keys(value).every((key) => keys.includes(key));
}

/** The change, or null unless every part of it is one the review shows. */
function toChange(kind: unknown, value: unknown): ProposedChange | null {
  if (!isObject(value)) return null;
  if (kind === "start_run") return toRun(value);
  if (kind === "create_dashboard") return toDashboard(value);
  return null;
}

function toRun(value: JsonObject): ProposedChange | null {
  const { playbook_id, playbook_name, store, scenario, revision_uuid, inputs, settings } = value;
  if (
    !hasOnly(value, [
      "playbook_id",
      "playbook_name",
      "store",
      "scenario",
      "revision_uuid",
      "inputs",
      "settings",
    ]) ||
    typeof playbook_id !== "string" ||
    typeof playbook_name !== "string" ||
    typeof store !== "string" ||
    !isTextOrNull(scenario) ||
    typeof revision_uuid !== "string" ||
    !isObject(inputs) ||
    !isObject(settings) ||
    !Object.values(settings).every(isObject)
  )
    return null;

  return {
    kind: "start_run",
    playbook_id,
    playbook_name,
    store,
    scenario,
    revision_uuid,
    inputs,
    settings: settings as Record<string, JsonObject>,
  };
}

function toDashboard(value: JsonObject): ProposedChange | null {
  const { name, result, tabs } = value;
  if (
    !hasOnly(value, ["name", "result", "tabs"]) ||
    typeof name !== "string" ||
    typeof result !== "string" ||
    !Array.isArray(tabs) ||
    !tabs.every(isTab)
  )
    return null;
  return { kind: "create_dashboard", name, result, tabs };
}

function isTab(value: unknown): value is ProposedDashboard["tabs"][number] {
  return (
    isObject(value) &&
    hasOnly(value, ["label", "elements"]) &&
    typeof value.label === "string" &&
    Array.isArray(value.elements) &&
    value.elements.every(
      (element) =>
        isObject(element) &&
        hasOnly(element, ["id", "title"]) &&
        typeof element.id === "string" &&
        typeof element.title === "string",
    )
  );
}
