// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { firstUnseenTour, markTourSeen, nextProjectFirstUseTour, seenTours } from "../first-use";

vi.mock("../../../utils/toasts", () => ({ showToast: vi.fn() }));

describe("first-use tours", () => {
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

  it("shows each page's tour until the user has had it", () => {
    expect(firstUnseenTour("alice", ["home"])).toBe("home");

    markTourSeen("alice", "home");

    expect(firstUnseenTour("alice", ["home"]), "a seen tour does not come back").toBeNull();
    expect(firstUnseenTour("alice", ["run"]), "other pages keep their own tour").toBe("run");
  });

  it("keeps each user's seen tours apart", () => {
    markTourSeen("alice", "home");
    markTourSeen("alice", "build");

    expect(seenTours("alice")).toEqual(["home", "build"]);
    expect(seenTours("bob"), "a new user on the same browser gets every tour").toEqual([]);
    expect(firstUnseenTour("bob", ["home"])).toBe("home");
  });

  it("keeps manual tours available when history cannot be read or saved", () => {
    entries.set("manta.seen-tours.alice", "{");
    expect(firstUnseenTour("alice", ["build"])).toBeNull();
    vi.spyOn(window.localStorage, "setItem").mockImplementation(() => {
      throw new Error("Storage full");
    });
    expect(() => markTourSeen("bob", "project")).not.toThrow();
  });

  it("records a page once", () => {
    markTourSeen("alice", "inspect");
    markTourSeen("alice", "inspect");

    expect(seenTours("alice")).toEqual(["inspect"]);
  });

  it("reads a stored value that is not a list of pages as none seen", () => {
    entries.set("manta.seen-tours.alice", JSON.stringify({ home: true }));

    expect(seenTours("alice")).toEqual([]);
  });

  it("welcomes the user to a project before the tab's tour, each once", () => {
    expect(nextProjectFirstUseTour("alice", "run")).toBe("project");

    markTourSeen("alice", "project");
    expect(nextProjectFirstUseTour("alice", "run")).toBe("run");

    markTourSeen("alice", "run");
    expect(nextProjectFirstUseTour("alice", "run")).toBeNull();
    expect(nextProjectFirstUseTour("alice", "analyse")).toBe("analyse");
    expect(nextProjectFirstUseTour("bob", "analyse")).toBe("project");
  });
});
