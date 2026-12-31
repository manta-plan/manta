// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { forgetInstance } from "../instance";
import { getDeploymentNotice, resetDeploymentNotice } from "../notice";
import { noteRequestFailed } from "../restart";

const fetchMock = vi.fn<typeof fetch>();

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("fetch", fetchMock);
  vi.stubGlobal("navigator", { onLine: true });
  forgetInstance();
  resetDeploymentNotice();
  fetchMock.mockReset();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("noteRequestFailed", () => {
  it("says that Manta is restarting until /v1/health answers, then takes the banner down", async () => {
    fetchMock
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockResolvedValueOnce(Response.json({ status: "ok" }));

    noteRequestFailed(new TypeError("Failed to fetch"));
    expect(getDeploymentNotice()).toBe("restarting");

    await vi.advanceTimersByTimeAsync(2_000);
    expect(getDeploymentNotice()).toBe("restarting");
    expect(fetchMock).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(4_000);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[1][0]).toBe("/v1/health");
    expect(getDeploymentNotice()).toBeNull();
  });

  it("keeps polling after a 503 without evidence of a replacement", async () => {
    fetchMock
      .mockResolvedValueOnce(new Response(null, { status: 503 }))
      .mockResolvedValueOnce(Response.json({ status: "ok" }));

    noteRequestFailed(new TypeError("Failed to fetch"));
    await vi.advanceTimersByTimeAsync(2_000);
    expect(getDeploymentNotice()).toBe("restarting");

    await vi.advanceTimersByTimeAsync(4_000);
    expect(getDeploymentNotice()).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it.each([200, 503])("asks for a refresh when a new version answers with %i", async (status) => {
    vi.stubGlobal("__APP_VERSION__", "2fb8604");
    fetchMock.mockResolvedValue(
      new Response(null, {
        status,
        headers: { "X-Manta-Commit": "319605aa1c3d4e5f60718293a4b5c6d7e8f90123" },
      }),
    );

    noteRequestFailed(new TypeError("Failed to fetch"));
    await vi.advanceTimersByTimeAsync(2_000);

    expect(getDeploymentNotice()).toBe("new-version");
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each([200, 503])(
    "asks for a sign-in when a reset instance answers with %i",
    async (status) => {
      const { checkInstance } = await import("../instance");
      checkInstance(new Response(null, { headers: { "X-Manta-Instance-Id": "instance-1" } }));
      fetchMock.mockResolvedValue(
        new Response(null, { status, headers: { "X-Manta-Instance-Id": "instance-2" } }),
      );

      noteRequestFailed(new TypeError("Failed to fetch"));
      await vi.advanceTimersByTimeAsync(2_000);

      expect(getDeploymentNotice()).toBe("instance-reset");
      expect(vi.getTimerCount()).toBe(0);
    },
  );

  it("asks once, however many requests fail", async () => {
    fetchMock.mockResolvedValue(Response.json({ status: "ok" }));

    noteRequestFailed(new TypeError("Failed to fetch"));
    noteRequestFailed(new TypeError("Failed to fetch"));
    await vi.advanceTimersByTimeAsync(2_000);

    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["a request that the page cancelled", () => new DOMException("aborted", "AbortError"), true],
    ["a browser that is offline", () => new TypeError("Failed to fetch"), false],
  ])("is no restart for %s", async (_, makeError, online) => {
    vi.stubGlobal("navigator", { onLine: online });

    noteRequestFailed(makeError());
    await vi.advanceTimersByTimeAsync(60_000);

    expect(getDeploymentNotice()).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
