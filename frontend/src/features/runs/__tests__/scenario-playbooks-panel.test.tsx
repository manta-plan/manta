// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { PlaybookButton } from "../components/scenario-playbooks-panel";

const playbook = {
  id: "capacity-expansion",
  name: "Capacity expansion",
  description: "Decide what to build.",
  steps: [],
};

const render = (description: string) =>
  renderToString(
    <PlaybookButton
      isSelected={false}
      onClick={() => {}}
      playbook={{ ...playbook, description }}
    />,
  );

const html = render(playbook.description);

describe("PlaybookButton", () => {
  it("names the playbook by its name, not its id", () => {
    expect(html).toMatch(/>Capacity expansion</);
    expect(html, "the id is only the lookup key").not.toContain("capacity-expansion");
  });

  it("describes nothing for a playbook without a description", () => {
    expect(render("")).not.toContain("aria-describedby");
  });

  it("describes the button with the playbook's description", () => {
    const describedBy = html.match(/aria-describedby="([^"]+)"/)?.[1];
    expect(describedBy, "the button points at its description").toBeDefined();
    expect(html).toContain(`id="${describedBy}">Decide what to build.</span>`);
  });
});
