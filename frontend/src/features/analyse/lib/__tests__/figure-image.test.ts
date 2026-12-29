// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { waitUntil, wrapText } from "../figure-image";

/** Every character is one unit wide. */
const wrap = (text: string, maxWidth: number) => wrapText(text, maxWidth, (part) => part.length);

describe("wrapText", () => {
  it.each([
    ["Installed capacity", 40, ["Installed capacity"]],
    ["Installed capacity by carrier", 18, ["Installed capacity", "by carrier"]],
    ["  two   spaces  ", 40, ["two spaces"]],
    ["", 10, []],
    ["abcdefgh", 3, ["abc", "def", "gh"]],
    ["a bcdefgh ij", 4, ["a", "bcde", "fgh", "ij"]],
    ["ab", 0, ["a", "b"]],
  ])("breaks %j at %i", (text, maxWidth, lines) => {
    expect(wrap(text, maxWidth)).toEqual(lines);
  });
});

describe("waitUntil", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it("does not wait for what is already done", async () => {
    await expect(waitUntil(() => true)).resolves.toBe(true);
  });

  it("answers once it is done", async () => {
    let isDone = false;
    const waiting = waitUntil(() => isDone, 1000, 100);
    await vi.advanceTimersByTimeAsync(250);
    isDone = true;
    await vi.advanceTimersByTimeAsync(100);
    await expect(waiting).resolves.toBe(true);
  });

  it("gives up after the timeout", async () => {
    const waiting = waitUntil(() => false, 1000, 100);
    await vi.advanceTimersByTimeAsync(1000);
    await expect(waiting).resolves.toBe(false);
  });
});
