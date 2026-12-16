// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import { playbookName } from "../playbook-name";

const playbook = { id: "capacity-expansion", name: "Capacity expansion" };

describe("playbookName", () => {
  it.each([
    ["capacity-expansion", "Capacity expansion"],
    ["removed-from-library", "removed-from-library"],
  ])("gives %s the name %s", (id, name) => {
    expect(playbookName([playbook], id)).toBe(name);
  });
});
