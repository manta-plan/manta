// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import {
  formatRunDuration,
  runDisplayName,
  runDurationSeconds,
  runNameError,
  runNameMaxLength,
  runNameSubmission,
} from "../utils";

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

describe("runNameError", () => {
  it("refuses a name with no characters", () => {
    expect(runNameError("")).toBe("Enter a name for the run.");
    expect(runNameError("   "), "blanks alone are trimmed to nothing").toBe(
      "Enter a name for the run.",
    );
  });

  it("accepts a name of one character and of the longest length", () => {
    expect(runNameError("a")).toBeNull();
    expect(runNameError("a".repeat(128)), "128 characters is the limit itself").toBeNull();
  });

  it("refuses a name one character over the limit, and names the limit", () => {
    expect(runNameMaxLength).toBe(128);
    expect(runNameError("a".repeat(129))).toBe(
      "A run name can be at most 128 characters long; this one has 129.",
    );
  });

  it("counts the name as the backend does: trimmed, and by character", () => {
    expect(runNameError(`  ${"a".repeat(128)}  `), "the blanks around it do not count").toBeNull();
    expect(
      runNameError("😀".repeat(128)),
      "an emoji is one character, though two UTF-16 units",
    ).toBeNull();
  });
});

describe("runDisplayName", () => {
  it("is the name the user gave the run", () => {
    expect(runDisplayName({ name: "Base case" }, "Dispatch")).toBe("Base case");
  });

  it("is the fallback for a run that was never renamed", () => {
    expect(runDisplayName({ name: null }, "Dispatch")).toBe("Dispatch");
  });
});

describe("runNameSubmission", () => {
  it("sends the trimmed name", () => {
    expect(runNameSubmission("  Base case ", "Dispatch")).toEqual({
      kind: "rename",
      name: "Base case",
    });
  });

  it("sends nothing for the name the run already shows", () => {
    expect(runNameSubmission(" Dispatch ", "Dispatch")).toEqual({ kind: "unchanged" });
  });

  it("sends nothing for a blank name, which would clear the name", () => {
    expect(runNameSubmission("  ", "Dispatch")).toEqual({
      kind: "invalid",
      message: "Enter a name for the run.",
    });
  });

  it("sends nothing for a name over the limit", () => {
    expect(runNameSubmission("a".repeat(129), "Dispatch").kind).toBe("invalid");
  });
});
