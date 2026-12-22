// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { getJson, postJson } from "../../api/manta";
import { clearSession, getRefreshToken, isGuestSession, startSession } from "./session";
import type { AuthConfig, LoginResponse } from "./types";

type LoginParams = {
  username: string;
  password: string;
  remember: boolean;
};

export async function login({ username, password, remember }: LoginParams) {
  const tokens = await postJson<LoginResponse>("/v1/auth/login", {
    username,
    password,
  });
  startSession(tokens, remember, "password");
}

// What the backend allows at sign-in. Read at runtime, so one frontend build
// serves instances with and without guest login.
export function getAuthConfig() {
  return getJson<AuthConfig>("/v1/auth/config");
}

// Creates a fresh guest account on the backend and signs into it.
export async function loginAsGuest() {
  const tokens = await postJson<LoginResponse>("/v1/auth/guest", {});
  startSession(tokens, true, "guest");
}

export async function requestLogout(showGuestConfirmation: () => void) {
  if (isGuestSession()) {
    showGuestConfirmation();
    return;
  }
  return logout();
}

export async function logout() {
  const refreshToken = getRefreshToken();

  // Sign out locally first, so the UI never waits on the network and the user
  // is signed out even if the request below fails.
  clearSession();

  if (refreshToken === null) {
    return;
  }

  try {
    await postJson<void>("/v1/auth/logout", { refresh_token: refreshToken });
  } catch {
    // The Keycloak session stays active until its refresh token expires, but
    // this browser no longer holds any token for it.
  }
}
