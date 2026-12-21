// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { checkInstance, forgetInstance } from "../instance";
import { getDeploymentNotice, resetDeploymentNotice, showDeploymentNotice } from "../notice";
import { watchForDeployment } from "../watch";

const fetchMock = vi.fn<typeof fetch>();
const page = Object.assign(new EventTarget(), { visibilityState: "visible" });
const browser = new EventTarget();
let stopWatching = () => {};

function answer(instanceId: string) {
  return Response.json({ status: "ok" }, { headers: { "X-Manta-Instance-Id": instanceId } });
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("fetch", fetchMock);
  vi.stubGlobal("navigator", { onLine: true });
  vi.stubGlobal("document", page);
  vi.stubGlobal("window", browser);
  page.visibilityState = "visible";
  forgetInstance();
  resetDeploymentNotice();
  fetchMock.mockReset();
  checkInstance(answer("instance-1"));
});

afterEach(() => {
  stopWatching();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("watchForDeployment", () => {
  it("tells an idle tab that the instance was reset, without any request of the page", async () => {
    fetchMock.mockResolvedValue(answer("instance-2"));

    stopWatching = watchForDeployment();
    await vi.advanceTimersByTimeAsync(60_000);

    expect(fetchMock.mock.calls[0]?.[0], "the watch asks the health check").toBe("/v1/health");
    expect(getDeploymentNotice(), "the reset is shown while the tab is idle").toBe(
      "instance-reset",
    );
  });

  it("asks again when the page comes back into view", async () => {
    fetchMock.mockResolvedValue(answer("instance-2"));
    stopWatching = watchForDeployment();

    page.dispatchEvent(new Event("visibilitychange"));
    await vi.advanceTimersByTimeAsync(0);

    expect(getDeploymentNotice(), "returning to the tab checks at once").toBe("instance-reset");
  });

  it("says that Manta is restarting when the health check gets no answer", async () => {
    fetchMock.mockRejectedValue(new TypeError("Failed to fetch"));

    stopWatching = watchForDeployment();
    await vi.advanceTimersByTimeAsync(60_000);

    expect(getDeploymentNotice()).toBe("restarting");
  });

  it("asks nothing while the page is hidden", async () => {
    page.visibilityState = "hidden";

    stopWatching = watchForDeployment();
    await vi.advanceTimersByTimeAsync(180_000);

    expect(fetchMock, "a hidden tab sends no request").not.toHaveBeenCalled();
  });

  it("asks nothing while a banner already shows", async () => {
    showDeploymentNotice("new-version");

    stopWatching = watchForDeployment();
    await vi.advanceTimersByTimeAsync(180_000);

    expect(fetchMock, "the banner already asks for a refresh").not.toHaveBeenCalled();
  });

  it("stops asking once cleaned up", async () => {
    fetchMock.mockResolvedValue(answer("instance-1"));

    watchForDeployment()();
    page.dispatchEvent(new Event("visibilitychange"));
    await vi.advanceTimersByTimeAsync(180_000);

    expect(fetchMock).not.toHaveBeenCalled();
  });
});
