// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import {
  formatRunStatus,
  getRunStatusHint,
  getStatusBadge,
  hasUnfinishedRun,
  isRunFailed,
  isRunFinished,
  isRunStoppable,
  isStepSkipped,
  statusOptions,
} from "../status";

describe("formatRunStatus", () => {
  it("shows a run that waits for a slot as queued, not scheduled", () => {
    expect(formatRunStatus("SCHEDULED")).toBe("Queued");
    expect(formatRunStatus("scheduled")).toBe("Queued");
  });

  it("shows a run that exceeded its timeout as timed out", () => {
    expect(formatRunStatus("TIMED_OUT")).toBe("Timed Out");
    expect(statusOptions).toContainEqual({ label: "Timed Out", value: "TIMED_OUT" });
  });

  it("shows the other Prefect states by their name", () => {
    expect(formatRunStatus("RUNNING")).toBe("Running");
    expect(formatRunStatus("PENDING")).toBe("Pending");
    expect(formatRunStatus("NOT_STARTED")).toBe("Not Started");
  });

  it("labels the filter the same way, and still asks the backend for the Prefect state", () => {
    expect(statusOptions).toContainEqual({ label: "Queued", value: "SCHEDULED" });
  });
});

describe("getRunStatusHint", () => {
  it("says a queued run waits for a free slot", () => {
    expect(getRunStatusHint("SCHEDULED")).toMatch(/free slot/);
  });

  it("says a queued run starts once other runs finish", () => {
    expect(
      getRunStatusHint("SCHEDULED"),
      "the slots are shared by every user, so the run it waits for doesn't have to be from the current user",
    ).toMatch(/once other runs finish/);
  });

  it("says a timed-out run took too long, so Manta cancelled it", () => {
    expect(getRunStatusHint("TIMED_OUT")).toBe(
      "The run took longer than allowed, so Manta cancelled it.",
    );
  });

  it("says a cancelling run is cancelling and still counts toward the limit", () => {
    expect(getRunStatusHint("CANCELLING")).toMatch(/^Cancelling\./);
    expect(getRunStatusHint("CANCELLING")).toMatch(/still counts toward your run limit/);
  });

  it("says a cancelled run was cancelled, as the Cancel run button names it", () => {
    expect(getRunStatusHint("CANCELLED")).toBe("Cancelled before it finished.");
  });

  it("never says stop, so the hints match the Cancel run button", () => {
    for (const status of ["SCHEDULED", "TIMED_OUT", "CANCELLING", "CANCELLED"]) {
      expect(getRunStatusHint(status), `the hint of ${status}`).not.toMatch(/stop/i);
    }
  });

  it("has nothing to add to the other statuses", () => {
    for (const status of ["PENDING", "RUNNING", "COMPLETED", "FAILED", "CRASHED"]) {
      expect(getRunStatusHint(status)).toBeNull();
    }
  });
});

describe("isRunFinished", () => {
  it("counts a timed-out run as finished, so nothing keeps asking for it", () => {
    expect(isRunFinished("TIMED_OUT")).toBe(true);
    expect(hasUnfinishedRun([{ status: "TIMED_OUT" }])).toBe(false);
  });
});

describe("hasUnfinishedRun", () => {
  it("is true while a run is queued, pending or running", () => {
    for (const status of ["SCHEDULED", "PENDING", "RUNNING"]) {
      expect(hasUnfinishedRun([{ status: "COMPLETED" }, { status }])).toBe(true);
    }
  });

  it("is false once every run is finished, or there is none", () => {
    expect(
      hasUnfinishedRun([
        { status: "COMPLETED" },
        { status: "FAILED" },
        { status: "CRASHED" },
        { status: "CANCELLED" },
      ]),
    ).toBe(false);
    expect(hasUnfinishedRun([])).toBe(false);
  });
});

describe("step statuses", () => {
  it("tells a failed step from one that did not run", () => {
    expect(isRunFailed("FAILED")).toBe(true);
    expect(isRunFailed("crashed")).toBe(true);
    expect(isRunFailed("TIMED_OUT")).toBe(true);
    expect(isRunFailed("NOT_STARTED")).toBe(false);
    expect(isRunFailed("SKIPPED")).toBe(false);
  });

  it("marks a skipped step and says why it did not run", () => {
    expect(isStepSkipped("skipped")).toBe(true);
    expect(isStepSkipped("NOT_STARTED")).toBe(false);
    expect(formatRunStatus("SKIPPED")).toBe("Skipped");
    expect(getRunStatusHint("SKIPPED")).toContain("condition is false");
  });
});

describe("isRunStoppable", () => {
  it("is true for a run that is queued, claimed or running", () => {
    for (const status of ["SCHEDULED", "PENDING", "RUNNING", "running"]) {
      expect(isRunStoppable(status), status).toBe(true);
    }
  });

  it("is false for a run that is paused, being cancelled, finished or of unknown status", () => {
    for (const status of [
      "PAUSED",
      "CANCELLING",
      "CANCELLED",
      "COMPLETED",
      "FAILED",
      "TIMED_OUT",
      "CRASHED",
      "UNKNOWN",
      "",
    ]) {
      expect(isRunStoppable(status), status).toBe(false);
    }
  });
});

describe("getStatusBadge", () => {
  it("labels a step that reused an earlier output as reused, in the completed colour", () => {
    const completed = getStatusBadge("COMPLETED");
    const reused = getStatusBadge("COMPLETED", true);
    expect(completed.label).toBe("Completed");
    expect(reused.label).toBe("Reused");
    expect(reused.hint).toMatch(/earlier run with the same block, settings and input/);
    expect(reused.badgeClassName).toBe(completed.badgeClassName);
    expect(reused.icon).not.toBe(completed.icon);
    expect(isRunFinished("COMPLETED")).toBe(true);
  });
  it("names the step and run that computed a reused output, when they are known", () => {
    const reused = getStatusBadge("COMPLETED", true, {
      run_uuid: "1a2b3c4d-0000-4000-8000-000000000000",
      step: "cluster",
    });
    expect(reused.label).toBe("Reused");
    expect(reused.hint).toBe(
      "Reused the output of step cluster in run 1a2b3c4d, which ran the same block on the same input with the same settings.",
    );
  });
});
