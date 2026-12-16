// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import { formatRunDuration, runDurationSeconds, runName, shortRunId } from "../utils";

describe("runDurationSeconds", () => {
  const now = new Date("2026-11-01T10:01:00Z");

  it("is the time between the start and the end of a finished run", () => {
    expect(runDurationSeconds("2026-11-01T10:00:05Z", "2026-11-01T10:02:10.4Z", now)).toBe(125);
  });

  it("is the time so far for a run that has not ended", () => {
    expect(runDurationSeconds("2026-11-01T10:00:05Z", null, now)).toBe(55);
  });

  it("is null for a run that has not started", () => {
    expect(runDurationSeconds(null, null, now)).toBeNull();
  });

  it("is not negative when the browser's clock is behind the start", () => {
    expect(runDurationSeconds("2026-11-01T10:01:30Z", null, now)).toBe(0);
  });
});

describe("formatRunDuration", () => {
  it("shows minutes and seconds, and a dash for no duration", () => {
    expect(formatRunDuration(125)).toBe("2m 05s");
    expect(formatRunDuration(null)).toBe("-");
  });
});

describe("runName", () => {
  it("names a numbered run by its number, then its playbook", () => {
    expect(runName("Capacity expansion", 4)).toBe("Run #4 · Capacity expansion");
  });

  it("names a run without a number by its playbook alone", () => {
    expect(runName("Capacity expansion", null), "no number is made up").toBe("Capacity expansion");
  });
});

describe("shortRunId", () => {
  it("is the first 8 characters of the uuid, as the result labels show it", () => {
    expect(shortRunId("43ccfdca-ffe8-41e7-bf70-917741cf081b")).toBe("43ccfdca");
  });
});
