// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Route, Router } from "wouter";
import type { ExpandedRunState, RunStep } from "../../types";
import { RunLogContent, RunLogsSection } from "../run-logs";

const loaded: ExpandedRunState = {
  isLoading: false,
  error: null,
  detail: null,
  logs: { uuid: "r1", logs: ["12:00:00 started"], run_status: "RUNNING" },
  stepLogs: {},
  steps: null,
  stepsError: null,
};

const dispatch: RunStep = {
  name: "dispatch",
  block: "solve",
  status: "RUNNING",
  cached: false,
  cached_from: null,
  start_time: null,
  end_time: null,
  message: null,
  output: null,
};

/** The log section's markup for a run in `status`, with `state` over the loaded one. */
function html(status: string | undefined, state: Partial<ExpandedRunState> = {}) {
  return renderToStaticMarkup(
    <RunLogsSection
      layout="drawer"
      onRefresh={() => {}}
      state={{ ...loaded, ...state }}
      status={status}
    />,
  );
}

const refreshButton = 'aria-label="Refresh run details"';

describe("RunLogsSection", () => {
  it("opens on the playbook log with step statuses in tab order", () => {
    const markup = html("RUNNING", {
      steps: [
        { ...dispatch, name: "cluster", status: "COMPLETED" },
        dispatch,
        { ...dispatch, name: "report", status: "CANCELLED" },
      ],
      stepLogs: { dispatch: ["solver started"] },
    });

    const tabs = markup.match(/<button[^>]*role="tab".*?<\/button>/g);
    expect(tabs).toEqual([
      expect.stringMatching(/aria-selected="true"[^>]*>Playbook/),
      expect.stringMatching(/>cluster<.*Completed/),
      expect.stringMatching(/>dispatch<.*Running/),
      expect.stringMatching(/>report<.*Cancelled/),
    ]);
    expect(markup).toMatch(/role="tabpanel".*12:00:00 started/);
    expect(markup).not.toContain("solver started");
  });

  it("keeps skipped and nested steps visible without offering their own logs", () => {
    const markup = html("COMPLETED", {
      steps: [
        { ...dispatch, name: "skip", status: "SKIPPED" },
        { ...dispatch, name: "nested", block: null, status: "UNKNOWN" },
      ],
    });

    expect(markup.match(/aria-disabled="true"/g)).toHaveLength(2);
    expect(markup).toMatch(/>skip<.*Skipped/);
    expect(markup).toMatch(/>nested<.*Unknown/);
    expect(markup).toContain("12:00:00 started");
  });

  it("shows a step warning alongside the available playbook log", () => {
    const markup = html("RUNNING", { stepsError: "Backend is down" });

    expect(markup).toContain("Could not load the blocks: Backend is down");
    expect(markup).toContain("12:00:00 started");
  });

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

describe("RunLogContent", () => {
  function stepLog(step: RunStep, state: Partial<ExpandedRunState> = {}, status = "RUNNING") {
    return renderToStaticMarkup(
      <Router ssrPath="/project/p1/run/r1">
        <Route path="/project/:projectId/run/:runId">
          <RunLogContent
            layout="drawer"
            selectedStep={step.name}
            status={status}
            state={{ ...loaded, steps: [step], ...state }}
          />
        </Route>
      </Router>,
    );
  }

  it("distinguishes a first read from an empty log", () => {
    expect(stepLog(dispatch, { isLoading: true })).toContain("Loading the log...");
    expect(stepLog(dispatch, { stepLogs: { dispatch: [] } })).toContain(
      "No logs are available yet.",
    );
  });

  it.each([
    ["FAILED", "failed"],
    ["CRASHED", "crashed"],
    ["TIMED_OUT", "timed out"],
    ["CANCELLED", "was cancelled"],
  ])("explains why a step never started on a %s run", (status, reason) => {
    const markup = stepLog(
      { ...dispatch, status: "NOT_STARTED" },
      { stepLogs: { dispatch: [] } },
      status,
    );

    expect(markup).toContain(`This step did not run because the run ${reason}.`);
    expect(markup).not.toContain("available yet");
  });

  it("does not promise logs for a finished run or claim a failed step never started", () => {
    expect(html("FAILED", { logs: { uuid: "r1", logs: [], run_status: "FAILED" } })).toContain(
      "No logs were recorded.",
    );
    expect(stepLog({ ...dispatch, status: "FAILED" }, {}, "FAILED")).toContain(
      "No logs were recorded.",
    );
  });

  it("keeps a pending step waiting and reports a read error instead of an empty log", () => {
    const step = { ...dispatch, status: "NOT_STARTED" };
    expect(stepLog(step)).toContain("No logs are available yet.");
    const markup = stepLog(step, { error: "Could not read the log." }, "FAILED");
    expect(markup).toContain("Could not read the log.");
    expect(markup).not.toContain("This step did not run");
  });

  it("shows the failed block and its message with only that step's log", () => {
    const markup = stepLog(
      { ...dispatch, status: "FAILED", message: "No solution" },
      { stepLogs: { dispatch: ["solver started"], cluster: ["cluster started"] } },
    );

    expect(markup).toContain(">solve<");
    expect(markup).toMatch(/role="alert">No solution/);
    expect(markup).toContain("solver started");
    expect(markup).not.toContain("cluster started");
    expect(markup).not.toContain("12:00:00 started");
  });

  it("links to the source run outside the reused tab and shows the output revision", () => {
    const step = {
      ...dispatch,
      status: "COMPLETED",
      cached: true,
      cached_from: { step: "original", run_uuid: "source" },
      output: { revision_uuid: "revision-id", store_url: "store" },
    };

    const markup = stepLog(step);
    const tabs = html("COMPLETED", { steps: [step] });
    expect(tabs).toContain("Reused");
    expect(tabs).not.toContain("<a ");
    expect(markup).toContain('href="/project/p1/run/source"');
    expect(markup).toContain("revision-id");
  });
});
