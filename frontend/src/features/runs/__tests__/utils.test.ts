// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import { formatRunDuration, runDurationSeconds } from "../utils";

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
