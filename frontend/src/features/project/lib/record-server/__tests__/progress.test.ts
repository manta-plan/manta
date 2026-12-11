// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { beforeEach, describe, expect, it } from "vitest";
import {
  beginProgress,
  describeCall,
  endProgress,
  updateProgress,
  useProgressStore,
} from "../progress";
import type { ProgressCall } from "../progress";

beforeEach(() => useProgressStore.setState({ calls: {} }));

const registration = (patch: Partial<ProgressCall> = {}): ProgressCall =>
  ({
    kind: "registration",
    name: "v1",
    step: null,
    done: null,
    total: null,
    ...patch,
  }) as ProgressCall;

describe("the progress store", () => {
  it("holds each call in flight under its own id", () => {
    const first = beginProgress({ kind: "session", step: null });
    const second = beginProgress(registration());
    expect(first).not.toBe(second);
    expect(Object.keys(useProgressStore.getState().calls)).toHaveLength(2);
  });

  it("updates the step and the count of one call", () => {
    const id = beginProgress(registration());
    updateProgress(id, { step: "summary", done: 12, total: 40 });
    expect(useProgressStore.getState().calls[id]).toMatchObject({
      step: "summary",
      done: 12,
      total: 40,
    });
    updateProgress(id, { step: "packs" });
    expect(useProgressStore.getState().calls[id]).toMatchObject({
      step: "packs",
      done: null,
      total: null,
    });
  });

  it("removes a call when it ends, and ignores one that is gone", () => {
    const id = beginProgress({ kind: "session", step: null });
    endProgress(id);
    endProgress(id);
    updateProgress(id, { step: "health" });
    expect(useProgressStore.getState().calls).toEqual({});
  });
});

describe("describeCall", () => {
  it("names the steps of a session start", () => {
    expect(describeCall({ kind: "session", step: "start" })).toBe("Starting the session");
    expect(describeCall({ kind: "session", step: "health" })).toBe("Waiting for the session");
  });

  it("names a registration with its step and count", () => {
    const call = registration({ step: "summary", done: 12, total: 40 });
    expect(describeCall(call)).toBe("Preparing a revision: summary 12 of 40");
  });

  it("names a registration that has not reported a step", () => {
    expect(describeCall(registration())).toBe("Preparing a revision");
    expect(describeCall(registration({ step: "views" }))).toBe("Preparing a revision: views");
  });
});
