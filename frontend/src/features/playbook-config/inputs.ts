// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import type { PlaybookDetail, RunInputs } from "../../utils/playbookTypes";

/**
 * The inputs a new run starts from: the default of each input that has one.
 *
 * A run sends them, although the backend would fill them in, so its record states what it ran
 * with when the playbook's defaults change later.
 */
export function getInitialInputs(detail: PlaybookDetail): RunInputs {
  const inputs: RunInputs = {};

  for (const [name, spec] of Object.entries(detail.inputs)) {
    if (spec.default !== null) {
      inputs[name] = spec.default;
    }
  }

  return inputs;
}
