// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../../utils/toasts", () => ({ showToast: vi.fn() }));

/** A fresh copy of the module, as a new visit to the app loads it. */
async function newVisit() {
  vi.resetModules();
  return import("../beta-limits-seen");
}

describe("beta limits seen", () => {
  let entries: Map<string, string>;

  beforeEach(() => {
    entries = new Map();
    vi.stubGlobal("window", {
      localStorage: {
        getItem: (key: string) => entries.get(key) ?? null,
        setItem: (key: string, value: string) => entries.set(key, value),
      },
    });
  });

  afterEach(() => vi.unstubAllGlobals());

  it("is due at a user's first sign-in and not after they dismiss it", async () => {
    const { betaLimitsDue, markBetaLimitsSeen } = await newVisit();
    expect(betaLimitsDue("alice"), "a new user sees the limits").toBe(true);

    markBetaLimitsSeen("alice");

    expect(betaLimitsDue("alice"), "dismissed limits close").toBe(false);
    expect((await newVisit()).betaLimitsDue("alice"), "dismissed limits stay closed").toBe(false);
  });

  it("keeps each user's dismissal apart", async () => {
    const { betaLimitsDue, markBetaLimitsSeen } = await newVisit();
    markBetaLimitsSeen("alice");

    expect(betaLimitsDue("bob"), "a new user on the same browser sees the limits").toBe(true);
  });

  it("closes when the dismissal cannot be saved, and shows again on the next visit", async () => {
    const { betaLimitsDue, markBetaLimitsSeen } = await newVisit();
    vi.spyOn(window.localStorage, "setItem").mockImplementation(() => {
      throw new Error("Storage full");
    });

    expect(() => markBetaLimitsSeen("alice")).not.toThrow();
    expect(betaLimitsDue("alice"), "the dialog closes for this visit").toBe(false);
    expect((await newVisit()).betaLimitsDue("alice")).toBe(true);
  });

  it("is not due when storage cannot be read", async () => {
    const { betaLimitsDue } = await newVisit();
    vi.spyOn(window.localStorage, "getItem").mockImplementation(() => {
      throw new Error("Storage disabled");
    });

    expect(betaLimitsDue("alice"), "unreadable storage does not show the dialog each visit").toBe(
      false,
    );
  });
});
