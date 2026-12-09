// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { RunDebugFiles } from "../components/run-debug-files";
import type { RunDebugFilesListing } from "../types";

function render(status: string, listing: RunDebugFilesListing | undefined) {
  return renderToStaticMarkup(
    <RunDebugFiles
      listing={listing}
      runId="run-1"
      step={{
        name: "solve",
        block: "solve_network",
        status,
        start_time: null,
        end_time: null,
        message: null,
        output: null,
        debug: true,
      }}
    />,
  );
}

const files = [{ name: "model.lp.gz", size: 2048 }];

describe("RunDebugFiles", () => {
  it("opens a menu for a step that kept files", () => {
    const html = render("FAILED", { files, error: null });

    expect(html).toContain('aria-label="Debug files of solve"');
    expect(html).toContain('aria-haspopup="menu"');
    expect(html).not.toContain("aria-disabled");
    expect(html).not.toContain("title=");
  });

  it("is greyed out, with the reason as its title, for a step that kept no files", () => {
    const html = render("COMPLETED", { files: [], error: null });

    expect(html).toContain('aria-label="Debug files of solve"');
    expect(html).toContain('aria-disabled="true"');
    expect(html).toContain('title="This step kept no debug files"');
    expect(html).not.toContain('aria-haspopup="menu"');
  });
});
