// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { deleteRequest, getJson, patchJson, postJson } from "../../api/manta";
import type { CreateProjectResponse } from "../runs/types";

export type ProjectResponse = CreateProjectResponse & { updated_at: string };

export type ListProjectsResponse = {
  items: ProjectResponse[];
  total: number;
  limit: number;
  offset: number;
};

export type PersonalToken = {
  uuid: string;
  name: string;
  token_end: string;
  created_at: string;
  expires_at: string;
  last_used_at: string | null;
  /** Whether an assistant with the token may propose changes, which the user then accepts. */
  can_propose: boolean;
};

/** A token as its creation returns it, the only time the backend sends `token` itself. */
export type CreatedPersonalToken = PersonalToken & { token: string };

export function getMcpStatus() {
  return getJson<{ enabled: boolean; changes_enabled: boolean }>("/v1/mcp/status");
}

export function listPersonalTokens() {
  return getJson<{ items: PersonalToken[] }>("/v1/personal-tokens");
}

/** `canPropose` is sent only when it is on, as the backend refuses it where changes are off. */
export function createPersonalToken(name: string, canPropose: boolean) {
  return postJson<CreatedPersonalToken>("/v1/personal-tokens", {
    name,
    ...(canPropose && { can_propose: true }),
  });
}

export function revokePersonalToken(tokenUuid: string) {
  return deleteRequest(`/v1/personal-tokens/${encodeURIComponent(tokenUuid)}`);
}

export function getProject(projectUuid: string) {
  return getJson<ProjectResponse>(`/v1/projects/${encodeURIComponent(projectUuid)}`);
}

// The backend allows at most 100 projects per page.
export function listProjects(limit = 100, offset = 0) {
  const params = new URLSearchParams({ limit: String(limit), offset: String(offset) });
  return getJson<ListProjectsResponse>(`/v1/projects?${params.toString()}`);
}

const MAX_PROJECT_NAME_LENGTH = 128;

export function limitProjectName(name: string) {
  return Array.from(name).slice(0, MAX_PROJECT_NAME_LENGTH).join("");
}

export function projectNameError(name: string) {
  const length = Array.from(name.trim()).length;
  if (length < 3) return "Project names must be at least 3 characters long.";
  if (length > MAX_PROJECT_NAME_LENGTH)
    return `Project names must be at most ${MAX_PROJECT_NAME_LENGTH} characters long.`;
  return null;
}

export function updateProject(projectUuid: string, name: string, description: string) {
  return patchJson<ProjectResponse>(`/v1/projects/${projectUuid}`, {
    name,
    // The backend clears the description when it is sent as null.
    description: description.trim() || null,
  });
}

export function deleteProject(projectUuid: string) {
  return deleteRequest(`/v1/projects/${projectUuid}`);
}

export function createProject(name: string, description: string) {
  return postJson<CreateProjectResponse>("/v1/projects", {
    name,
    // An empty box means no description, which the backend stores as null.
    description: description.trim() || null,
  });
}
