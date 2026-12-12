// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { ProgressCall } from "../../lib/record-server/progress";
import { ProgressIndicator } from "../progress-indicator";

const render = (calls: ProgressCall[]) => renderToStaticMarkup(<ProgressIndicator calls={calls} />);

describe("ProgressIndicator", () => {
  it("shows nothing when nothing is in flight", () => {
    expect(render([])).toBe("");
  });

  it("shows the step of a session start", () => {
    expect(render([{ kind: "session", step: "start" }])).toContain("Starting the session");
    expect(render([{ kind: "session", step: "health" }])).toContain("Waiting for the session");
  });

  it("shows nothing for a session start that has not reported a step", () => {
    expect(render([{ kind: "session", step: null }])).toBe("");
  });

  it("shows a counting step of a registration with a bar", () => {
    const html = render([
      {
        kind: "registration",
        name: "v1",
        step: "summary",
        done: 10,
        total: 40,
      },
    ]);
    expect(html).toContain("Preparing a revision: summary 10 of 40");
    expect(html).toContain("width:25%");
  });

  it("shows no bar for a step that does not count", () => {
    const html = render([
      {
        kind: "registration",
        name: "v1",
        step: "views",
        done: null,
        total: null,
      },
    ]);
    expect(html).toContain("Preparing a revision: views");
    expect(html).not.toContain("width:");
  });

  it("counts the calls beside the first", () => {
    const html = render([
      { kind: "session", step: "start" },
      { kind: "registration", name: "v1", step: null, done: null, total: null },
    ]);
    expect(html).toContain("(+1)");
  });
});
