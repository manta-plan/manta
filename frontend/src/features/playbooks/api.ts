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

export async function getPlaybook(playbookName: string) {
  return getJson<PlaybookDetail>(`/v1/playbooks/${encodeURIComponent(playbookName)}`);
}

export async function validatePlaybookConfig(
  playbookName: string,
  request: ValidatePlaybookConfigRequest,
) {
  return postJson<ValidatePlaybookConfigResponse>(
    `/v1/playbooks/${encodeURIComponent(playbookName)}/validate`,
    request,
  );
}
