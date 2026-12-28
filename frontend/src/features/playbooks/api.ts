// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { getJson, postJson } from "../../api/manta";
import type {
  ListPlaybooksResponse,
  PlaybookDetail,
  ValidatePlaybookConfigRequest,
  ValidatePlaybookConfigResponse,
} from "../../utils/playbookTypes";

export async function listPlaybooks() {
  return getJson<ListPlaybooksResponse>("/v1/playbooks");
}

export async function getPlaybook(playbookId: string) {
  return getJson<PlaybookDetail>(`/v1/playbooks/${encodeURIComponent(playbookId)}`);
}

export async function validatePlaybookConfig(
  playbookId: string,
  request: ValidatePlaybookConfigRequest,
  signal?: AbortSignal,
) {
  return postJson<ValidatePlaybookConfigResponse>(
    `/v1/playbooks/${encodeURIComponent(playbookId)}/validate`,
    request,
    signal,
  );
}
