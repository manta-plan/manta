// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { chatStorageKey, loadStoredChat, saveStoredChat } from "../../chat/storage";
import { checkInstance, forgetInstance } from "../../deployment/instance";
import { getDeploymentNotice, resetDeploymentNotice } from "../../deployment/notice";
import { login, loginAsGuest, requestLogout } from "../api";
import {
  clearSession,
  expireSession,
  getSignedInAccessToken,
  isGuestSession,
  isSessionExpired,
  refreshAccessToken,
  startSession,
} from "../session";

// sessionStorage and localStorage in memory, as the tests run without a browser.
function memoryStorage(): Storage {
  const items = new Map<string, string>();

  return {
    get length() {
      return items.size;
    },
    clear: () => items.clear(),
    getItem: (key) => items.get(key) ?? null,
    key: (index) => [...items.keys()][index] ?? null,
    removeItem: (key) => void items.delete(key),
    setItem: (key, value) => void items.set(key, value),
  };
}

const tokens = {
  access_token: "access",
  refresh_token: "refresh",
  expires_in: 300,
  refresh_expires_in: 1800,
  token_type: "bearer" as const,
};

const chat = {
  run: null,
  messages: [
    {
      id: "u-1",
      role: "user" as const,
      text: "Why did this run fail?",
      status: "complete" as const,
      tools: [],
      citations: [],
      proposals: [],
      note: null,
    },
  ],
};

beforeEach(() => {
  vi.stubGlobal("window", {
    sessionStorage: memoryStorage(),
    localStorage: memoryStorage(),
    addEventListener: () => {},
    removeEventListener: () => {},
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("guest logout", () => {
  it.each([
    ["guest-0123456789abcdef@guest.manta.invalid", true],
    ["person@example.org", false],
  ] as const)(
    "checks the generated identity for sessions predating sign-in methods (%s)",
    (email, guest) => {
      const claims = { sub: "a", iss: "test", preferred_username: "guest-0123456789abcdef", email };
      const session = {
        accessToken: `header.${btoa(JSON.stringify(claims))}.signature`,
        refreshToken: "refresh",
        accessExpiresAt: Date.now() + 300000,
        refreshExpiresAt: Date.now() + 600000,
      };
      window.localStorage.setItem("manta.session", JSON.stringify(session));
      expect(isGuestSession()).toBe(guest);
    },
  );

  it("still requires confirmation after a reload and token refresh", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(Response.json(tokens))
      .mockResolvedValueOnce(Response.json({ ...tokens, access_token: "renewed" }))
      .mockResolvedValueOnce(new Response(null, { status: 204 }));
    vi.stubGlobal("fetch", fetchMock);
    const showConfirmation = vi.fn();

    await loginAsGuest();
    vi.resetModules();
    const restored = await import("../session");
    const auth = await import("../api");
    await restored.refreshAccessToken("access");

    await expect(auth.requestLogout(showConfirmation)).resolves.toBeUndefined();
    expect(showConfirmation).toHaveBeenCalledOnce();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(restored.getSignedInAccessToken()).toBe("renewed");

    await auth.logout();
    expect(fetchMock).toHaveBeenLastCalledWith("/v1/auth/logout", expect.anything());
    expect(restored.getSignedInAccessToken()).toBeNull();
  });

  it.each([true, false])("does not warn a password user (remember = %s)", async (remember) => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json(tokens)),
    );
    const showConfirmation = vi.fn();
    await loginAsGuest();
    await login({ username: "guest-0123456789abcdef", password: crypto.randomUUID(), remember });

    await requestLogout(showConfirmation);

    expect(showConfirmation).not.toHaveBeenCalled();
    expect(getSignedInAccessToken()).toBeNull();
  });
});

describe("clearSession", () => {
  it("removes the chat this tab keeps along with the tokens", () => {
    startSession(tokens, false, "password");
    saveStoredChat("user-a", chat);
    saveStoredChat("user-b", chat);
    window.sessionStorage.setItem("other.key", "kept");

    clearSession();

    expect(getSignedInAccessToken()).toBeNull();
    expect(loadStoredChat("user-a")).toBeNull();
    expect(window.sessionStorage.getItem(chatStorageKey("user-b"))).toBeNull();
    expect(window.sessionStorage.getItem("other.key")).toBe("kept");
  });

  it("leaves no chat behind for the next user who signs in", () => {
    saveStoredChat("user-a", chat);

    startSession(tokens, true, "password");

    expect(window.sessionStorage.getItem(chatStorageKey("user-a"))).toBeNull();
    expect(getSignedInAccessToken()).toBe("access");
  });
});

describe("refreshAccessToken", () => {
  it("announces a reset when Keycloak's new keys refuse the session at another instance", async () => {
    forgetInstance();
    resetDeploymentNotice();
    checkInstance(new Response(null, { headers: { "X-Manta-Instance-Id": "instance-1" } }));
    startSession(tokens, false, "password");
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(null, {
            status: 401,
            headers: { "X-Manta-Instance-Id": "instance-2" },
          }),
      ),
    );

    await expect(refreshAccessToken("access")).rejects.toThrow("Manta was reset");

    expect(getDeploymentNotice()).toBe("instance-reset");
    expect(getSignedInAccessToken(), "the page stays until the user clicks Refresh").toBe("access");
  });

  it("tells the sign-in page the session expired when the backend refuses the refresh token", async () => {
    startSession(tokens, true, "password");
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(null, { status: 401 })),
    );

    await expect(refreshAccessToken("access")).resolves.toBeNull();

    expect(isSessionExpired(), "a refused refresh is an expiry").toBe(true);
  });

  it("keeps the session and reports no expiry when the refresh fails for another reason", async () => {
    startSession(tokens, true, "password");
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(null, { status: 503 })),
    );

    await expect(refreshAccessToken("access")).rejects.toThrow();

    expect(getSignedInAccessToken()).toBe("access");
    expect(isSessionExpired(), "an outage is not an expiry").toBe(false);
  });
});

describe("expireSession", () => {
  it("ends the session whose access token was refused", () => {
    startSession(tokens, true, "password");

    expireSession("access");

    expect(getSignedInAccessToken()).toBeNull();
    expect(isSessionExpired()).toBe(true);
  });

  it("reports no expiry when the refusal arrives after the user signed out", () => {
    startSession(tokens, true, "password");
    clearSession();

    expireSession("access");

    expect(isSessionExpired(), "a late 401 does not turn a logout into an expiry").toBe(false);
  });

  it("keeps the session the user signed in to since the refused request left", () => {
    startSession(tokens, true, "password");
    startSession({ ...tokens, access_token: "newer" }, true, "password");

    expireSession("access");

    expect(getSignedInAccessToken(), "a late 401 belongs to the old session").toBe("newer");
    expect(isSessionExpired()).toBe(false);
  });
});

describe("isSessionExpired", () => {
  it("is false before any session and after the user signs out", async () => {
    expect(isSessionExpired()).toBe(false);

    startSession(tokens, true, "password");
    clearSession();

    expect(isSessionExpired(), "signing out is not an expiry").toBe(false);
  });

  it("is true when the stored refresh token ran out while the user was away", () => {
    startSession({ ...tokens, refresh_expires_in: 1 }, true, "password");
    vi.useFakeTimers();
    vi.setSystemTime(Date.now() + 5_000);

    try {
      expect(getSignedInAccessToken()).toBeNull();
      expect(isSessionExpired()).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it("is cleared by the next sign-in", async () => {
    startSession(tokens, true, "password");
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(null, { status: 401 })),
    );
    await refreshAccessToken("access");

    startSession(tokens, true, "password");

    expect(isSessionExpired()).toBe(false);
  });
});
