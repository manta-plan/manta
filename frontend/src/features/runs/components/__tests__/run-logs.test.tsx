// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { ExpandedRunState } from "../../types";
import { RunLogsSection } from "../run-logs";

const loaded: ExpandedRunState = {
  isLoading: false,
  error: null,
  detail: null,
  logs: { uuid: "r1", logs: ["12:00:00 started"], run_status: "RUNNING" },
  stepLogs: {},
  steps: null,
  stepsError: null,
};

/** The log section's markup for a run in `status`, with `state` over the loaded one. */
function html(status: string | undefined, state: Partial<ExpandedRunState> = {}) {
  return renderToStaticMarkup(
    <RunLogsSection
      logClassName=""
      onRefresh={() => {}}
      state={{ ...loaded, ...state }}
      status={status}
    />,
  );
}

const refreshButton = 'aria-label="Refresh run details"';

describe("RunLogsSection", () => {
  it.each(["COMPLETED", "FAILED", "TIMED_OUT", "CRASHED", "CANCELLED"])(
    "hides Refresh for a %s run",
    (status) => {
      expect(html(status), "a finished run's log is complete").not.toContain(refreshButton);
    },
  );

  it.each(["SCHEDULED", "PENDING", "RUNNING", "CANCELLING", "PAUSED", undefined])(
    "shows Refresh for a %s run",
    (status) => {
      expect(html(status), "a run that can still change can be read again").toContain(
        refreshButton,
      );
    },
  );

  it("shows Refresh for a finished run whose last read failed", () => {
    expect(
      html("COMPLETED", { error: "Could not read the log." }),
      "a failed read can be retried",
    ).toContain(refreshButton);
  });
});
