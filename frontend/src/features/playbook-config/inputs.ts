// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import type { InputSpec, PlaybookDetail, RunInputs } from "../../utils/playbookTypes";

/** The default of `spec`; of a dict input, the default of each entry that has one. */
function initialValue(spec: InputSpec): unknown {
  return spec.type === "dict"
    ? Object.fromEntries(Object.entries(spec.default).filter(([, value]) => value !== null))
    : spec.default;
}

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
      inputs[name] = initialValue(spec);
    }
  }

  return inputs;
}
