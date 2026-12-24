// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import type {
  BlockConfigSchema,
  ExpressionInputs,
  PlaybookDetail,
  RunSettings,
  StepSettings,
} from "../../utils/playbookTypes";

/** A top-level step of a playbook, with the summary and settings schema of the block it runs. */
export type PlaybookStep = {
  /** The step's id, which is also the path its settings are filed under in a run. */
  id: string;
  /** null for a step that runs a nested playbook. */
  block: string | null;
  summary: string | null;
  configSchema: BlockConfigSchema | null;
  /**
   * What the playbook sets for the step, as written: the settings of its block, or the inputs of
   * its nested playbook. A value may be an expression.
   */
  with: StepSettings;
  /** The inputs read by each setting that `with` sets through an expression. */
  expressionInputs: ExpressionInputs;
};

/** The top-level steps of a playbook, in step order. The steps of a nested playbook are not listed. */
export function getPlaybookSteps(detail: PlaybookDetail): PlaybookStep[] {
  return detail.doc.steps.map((step) => {
    const block = "block" in step ? step.block : null;
    const described = block === null ? undefined : detail.blocks[block];

    return {
      id: step.id,
      block,
      summary: described?.summary ?? null,
      configSchema: described?.config_schema ?? null,
      with: step.with,
      expressionInputs: detail.expression_inputs[step.id] ?? {},
    };
  });
}

/** The settings a new run starts from: no settings for each top-level block step. */
export function getInitialSettings(detail: PlaybookDetail): RunSettings {
  const settings: RunSettings = {};

  for (const step of getPlaybookSteps(detail)) {
    if (step.block !== null) {
      settings[step.id] = {};
    }
  }

  return settings;
}
