// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { renderToString } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { RunNameEditor } from "../components/run-name-editor";

vi.mock("../api", () => ({
  cancelRun: vi.fn(),
  createRun: vi.fn(),
  getProjectRun: vi.fn(),
  getRun: vi.fn(),
  getRunLogs: vi.fn(),
  getRunSteps: vi.fn(),
  getRunSummary: vi.fn(),
  listRuns: vi.fn(),
  publishRunResults: vi.fn(),
  renameRun: vi.fn(),
}));

describe("RunNameEditor", () => {
  it("shows the run's title and a rename button", () => {
    const html = renderToString(
      <RunNameEditor
        customName={null}
        displayName="capacity-expansion"
        editing={false}
        onEditingChange={() => {}}
        runId="run-1"
        variant="heading"
      />,
    );

    expect(html).toContain("capacity-expansion");
    expect(html).toContain('aria-label="Rename run capacity-expansion"');
  });

  it("seeds the input with the playbook's name while the run has none of its own", () => {
    const html = renderToString(
      <RunNameEditor
        customName={null}
        displayName="capacity-expansion"
        editing={true}
        onEditingChange={() => {}}
        runId="run-1"
        variant="inline"
      />,
    );

    expect(html).toContain('aria-label="Run name"');
    expect(html).toContain('value="capacity-expansion"');
    expect(html).toContain('aria-label="Save run name"');
  });

  it("seeds the input with the run's own name", () => {
    const html = renderToString(
      <RunNameEditor
        customName="Base case"
        displayName="Base case"
        editing={true}
        onEditingChange={() => {}}
        runId="run-1"
        variant="inline"
      />,
    );

    expect(html).toContain('value="Base case"');
  });
});
