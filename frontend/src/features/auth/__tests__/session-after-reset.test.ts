// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

// @vitest-environment happy-dom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { getJson as GetJson, postStream as PostStream } from "../../../api/manta";
import type * as Notice from "../../deployment/notice";
import type { login as Login, logout as Logout } from "../api";
import type * as Session from "../session";

/** The modules of one page load, which remember the instance, the notice and the refusal. */
type Page = typeof Session &
  typeof Notice & {
    getJson: typeof GetJson;
    postStream: typeof PostStream;
    login: typeof Login;
    logout: typeof Logout;
  };

const refreshUrl = "/v1/auth/refresh";
const accessLifeMs = 300_000;
const refreshLifeMs = 1_800_000;

let instance: string;
/** The tokens the backend accepts, access and refresh alike. */
let accepted: Set<string>;
let issued: number;
let requests: string[];

function issueTokens() {
  issued += 1;
  const tokens = {
    access_token: `access-${issued}`,
    refresh_token: `refresh-${issued}`,
    expires_in: accessLifeMs / 1000,
    refresh_expires_in: refreshLifeMs / 1000,
    token_type: "bearer" as const,
  };
  accepted.add(tokens.access_token).add(tokens.refresh_token);

  return tokens;
}

/** A backend that signs anyone in and answers 401 to a token it does not know. */
async function backend(input: RequestInfo | URL, init?: RequestInit) {
  const url = String(input);
  requests.push(url);
  const headers = { "X-Manta-Instance-Id": instance };
  const refused = new Response(null, { status: 401, headers });

  if (url === "/v1/health" || url === "/v1/auth/logout") {
    return new Response(null, { status: 200, headers });
  }

  if (url === "/v1/auth/login") {
    return Response.json(issueTokens(), { headers });
  }

  if (url === refreshUrl) {
    const { refresh_token } = JSON.parse(String(init?.body)) as { refresh_token: string };

    return accepted.has(refresh_token) ? Response.json(issueTokens(), { headers }) : refused;
  }

  const token = new Headers(init?.headers).get("Authorization")?.replace("Bearer ", "") ?? "";

  return accepted.has(token) ? Response.json({ ok: true }, { headers }) : refused;
}

/** Loads the page anew, as Refresh does: the storage stays and the modules forget. */
async function loadPage(): Promise<Page> {
  vi.resetModules();

  return {
    ...(await import("../session")),
    ...(await import("../../deployment/notice")),
    ...(await import("../../../api/manta")),
    ...(await import("../api")),
  };
}

const credentials = { username: "user", password: crypto.randomUUID(), remember: true };

async function signedInPage() {
  const page = await loadPage();
  await page.login(credentials);
  await page.getJson("/v1/runs");

  return page;
}

function reset({ keepAccounts = false } = {}) {
  instance = `${instance}-reset`;
  requests = [];
  if (!keepAccounts) accepted.clear();
}

const refusedByReset = { status: 401, message: expect.stringContaining("Manta was reset") };

beforeEach(() => {
  vi.useFakeTimers();
  window.localStorage.clear();
  window.sessionStorage.clear();
  instance = "instance";
  accepted = new Set();
  issued = 0;
  requests = [];
  vi.stubGlobal("fetch", vi.fn(backend));
  // happy-dom's `navigator.locks` is null, where a browser has none at all or a lock manager.
  Object.defineProperty(navigator, "locks", { value: undefined, configurable: true });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("a session refused after a reset", () => {
  it("stays when the refusal is what reveals the reset", async () => {
    const page = await signedInPage();
    reset();

    await expect(page.getJson("/v1/runs")).rejects.toMatchObject(refusedByReset);

    expect(page.getDeploymentNotice()).toBe("instance-reset");
    expect(page.getSignedInAccessToken(), "the user stays on the page").toBe("access-1");
  });

  it("stays when the health check revealed the reset first", async () => {
    const page = await signedInPage();
    reset();
    const { checkInstance } = await import("../../deployment/instance");
    checkInstance(await fetch("/v1/health"));
    expect(page.getDeploymentNotice()).toBe("instance-reset");

    await expect(page.getJson("/v1/runs")).rejects.toMatchObject(refusedByReset);

    expect(page.getSignedInAccessToken()).toBe("access-1");
  });

  it("stays when the request is refused again after a refresh that worked", async () => {
    const page = await signedInPage();
    reset();
    accepted.add("refresh-1");
    vi.mocked(fetch).mockImplementation(async (input, init) => {
      const response = await backend(input, init);
      accepted.delete("access-2");

      return response;
    });

    await expect(page.getJson("/v1/runs")).rejects.toMatchObject(refusedByReset);

    expect(requests).toEqual(["/v1/runs", refreshUrl, "/v1/runs"]);
    expect(page.getSignedInAccessToken()).toBe("access-2");
  });

  it("asks the backend nothing more, and fails what the user does with the reason", async () => {
    const page = await signedInPage();
    reset();
    await expect(page.getJson("/v1/runs")).rejects.toMatchObject(refusedByReset);
    requests = [];

    await expect(page.getJson("/v1/runs")).rejects.toMatchObject(refusedByReset);
    await expect(page.postStream("/v1/chat/x", {})).rejects.toMatchObject(refusedByReset);

    expect(requests, "a request that can only fail is not sent").toEqual([]);
  });

  it("stays when its refresh token expires while the notice shows", async () => {
    const page = await signedInPage();
    reset();
    page.showDeploymentNotice("instance-reset");
    const { checkInstance } = await import("../../deployment/instance");
    checkInstance(await fetch("/v1/health"));
    requests = [];

    vi.advanceTimersByTime(refreshLifeMs + 1);

    expect(page.getSignedInAccessToken()).toBe("access-1");
    await expect(page.getJson("/v1/runs")).rejects.toMatchObject(refusedByReset);
    expect(page.getSignedInAccessToken()).toBe("access-1");
    expect(requests).toEqual([]);
  });

  it("ends once the page is loaded anew", async () => {
    const page = await signedInPage();
    reset();
    await expect(page.getJson("/v1/runs")).rejects.toMatchObject(refusedByReset);

    const refreshed = await loadPage();
    await expect(refreshed.getJson("/v1/runs")).rejects.toMatchObject({ status: 401 });

    expect(refreshed.getDeploymentNotice()).toBeNull();
    expect(refreshed.getSignedInAccessToken(), "Refresh leads to the sign-in page").toBeNull();
    expect(window.localStorage.getItem("manta.session")).toBeNull();
  });

  it("ends when the user logs out", async () => {
    const page = await signedInPage();
    reset();
    await expect(page.getJson("/v1/runs")).rejects.toMatchObject(refusedByReset);

    await page.logout();

    expect(page.getSignedInAccessToken()).toBeNull();
    expect(requests.at(-1)).toBe("/v1/auth/logout");
  });

  it("does not hold a session started after the reset", async () => {
    const page = await signedInPage();
    reset();
    await expect(page.getJson("/v1/runs")).rejects.toMatchObject(refusedByReset);
    await page.logout();

    await page.login(credentials);
    await expect(page.getJson("/v1/runs")).resolves.toEqual({ ok: true });
    accepted.clear();
    await expect(page.getJson("/v1/runs")).rejects.toMatchObject({ status: 401 });

    expect(page.getDeploymentNotice(), "the old banner still shows").toBe("instance-reset");
    expect(page.getSignedInAccessToken(), "a real expiry signs out").toBeNull();
  });

  it("gives way to the session that another tab started after the reset", async () => {
    const heldTab = await signedInPage();
    reset();
    await expect(heldTab.getJson("/v1/runs")).rejects.toMatchObject(refusedByReset);

    const otherTab = await loadPage();
    await expect(otherTab.getJson("/v1/runs")).rejects.toMatchObject({ status: 401 });
    expect(heldTab.getSignedInAccessToken(), "the session ends in every tab").toBeNull();

    await otherTab.login(credentials);
    await expect(heldTab.getJson("/v1/runs")).resolves.toEqual({ ok: true });
    accepted.clear();
    await expect(heldTab.getJson("/v1/runs")).rejects.toMatchObject({ status: 401 });
    expect(heldTab.getSignedInAccessToken()).toBeNull();
  });

  it("keeps working when the reset kept the accounts", async () => {
    const page = await signedInPage();
    reset({ keepAccounts: true });

    await expect(page.getJson("/v1/runs")).resolves.toEqual({ ok: true });
    expect(page.getDeploymentNotice()).toBe("instance-reset");
    vi.advanceTimersByTime(accessLifeMs);
    await expect(page.getJson("/v1/runs")).resolves.toEqual({ ok: true });

    expect(page.getSignedInAccessToken()).toBe("access-2");
  });
});

describe("a session refused without a reset", () => {
  it.each([null, "restarting", "new-version"] as const)(
    "ends at once while the notice is %s",
    async (notice) => {
      const page = await signedInPage();
      if (notice !== null) page.showDeploymentNotice(notice);
      accepted.clear();

      await expect(page.getJson("/v1/runs")).rejects.toMatchObject({ status: 401 });

      expect(page.getSignedInAccessToken()).toBeNull();
    },
  );

  it.each([null, "restarting", "new-version"] as const)(
    "ends when its refresh token expires while the notice is %s",
    async (notice) => {
      const page = await signedInPage();
      if (notice !== null) page.showDeploymentNotice(notice);

      vi.advanceTimersByTime(refreshLifeMs + 1);

      expect(page.getSignedInAccessToken()).toBeNull();
    },
  );
});
