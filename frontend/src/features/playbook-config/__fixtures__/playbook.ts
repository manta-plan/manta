// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import type {
  PlaybookDetail,
  PlaybookIssue,
  RunSettings,
  ValidatePlaybookConfigResponse,
} from "../../../utils/playbookTypes";
import type { DraftCheck, RunDraft } from "../../runs/types";
import detail from "./playbook-detail.json";

export const playbook = detail as unknown as PlaybookDetail;

/** What every optional input without a description or a default has. */
export const inputBase = { description: null, required: false, default: null };

export const validSettings: RunSettings = {
  cluster: { name: "seg_730", segments: 730 },
  expansion_overnight: { aggregation: { snapshot: "seg_730" } },
  expansion_myopic: { aggregation: { snapshot: "seg_730" } },
  dispatch: {
    optimize_config: { horizon_hours: 168, overlap_hours: 24 },
    preparation: { load_shedding: {} },
  },
};

export const validAnswer: ValidatePlaybookConfigResponse = {
  valid: true,
  issues: [],
  skipped_steps: ["expansion_myopic"],
  skipped_inputs: [],
  resolved_settings: {},
  resolved_select: {},
  available_properties: {},
};

export const checked: DraftCheck = { state: "checked", error: null, answer: validAnswer };

export function issue(overrides: Partial<PlaybookIssue> = {}): PlaybookIssue {
  return {
    code: "settings.invalid",
    kind: "settings",
    message: "is not a number",
    step_path: null,
    input_path: null,
    setting_path: null,
    ...overrides,
  };
}

export function runDraft(overrides: Partial<RunDraft> = {}): RunDraft {
  return {
    id: "draft-1",
    projectId: "project-1",
    playbook: playbook.id,
    dataRecord: { name: "ac-dc-meshed", revision_uuid: "rev-1" },
    scenarioId: "base",
    scenarioLabel: "Base case",
    inputs: {},
    settings: {},
    createdAt: "2026-11-01T10:00:00Z",
    ...overrides,
  };
}
