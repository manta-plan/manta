// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { useSyncExternalStore } from "react";

import { ApiError } from "../../api/api-error";
import { clearStoredChats } from "../chat/storage";
import { checkInstance, getInstanceId } from "../deployment/instance";
import { getDeploymentNotice } from "../deployment/notice";
import { checkVersion } from "../deployment/version";
import { clearPersistedResults } from "../project/lib/persisted-results";
import type { RefreshResponse, TokenResponse } from "./types";

// Access token, refresh token and their expiries live under one key so another
// tab never sees a new access token paired with an old refresh token.
const sessionStorageKey = "manta.session";
// Refresh this long before the access token expires, so a request doesn't
// leave with a token that expires in flight.
const accessTokenRefreshLeewayMs = 30_000;
const refreshLockName = "manta.refresh";
// Kept per tab, so the sign-in page still explains itself after a reload.
const sessionExpiredKey = "manta.sessionExpired";

export type TokenClaims = {
  sub: string;
  iss: string;
  exp?: number;
  preferred_username?: string;
  email?: string;
};

export type SessionUser = {
  username: string;
  claims: TokenClaims;
};

type SignInMethod = "password" | "guest";

type StoredSession = {
  signInMethod?: SignInMethod;
  /** The instance the user signed in to; absent from a session stored before this was kept. */
  instanceId?: string | null;
  accessToken: string;
  refreshToken: string;
  accessExpiresAt: number;
  // null when the refresh token doesn't expire (Keycloak sends
  // refresh_expires_in: 0 for offline tokens).
  refreshExpiresAt: number | null;
};

export function decodeTokenClaims(accessToken: string): TokenClaims | null {
  const payload = accessToken.split(".")[1];

  if (payload === undefined) {
    return null;
  }

  try {
    const base64 = payload.replace(/-/g, "+").replace(/_/g, "/");
    const bytes = Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
    const claims = JSON.parse(new TextDecoder().decode(bytes)) as Partial<TokenClaims>;

    if (typeof claims.sub !== "string" || typeof claims.iss !== "string") {
      return null;
    }

    return claims as TokenClaims;
  } catch {
    return null;
  }
}

// Returns an access token that isn't about to expire, refreshing it first if
// needed. Returns null when there is no session or it can no longer be
// refreshed. Throws if the refresh fails for any other reason (network, 5xx),
// leaving the session in place, and for a session that keepSessionAfterReset
// kept, without asking the backend again.
export async function getValidAccessToken(): Promise<string | null> {
  const stored = readStoredSession();

  if (stored === null) {
    return null;
  }

  if (isSessionRefused()) {
    throw resetError();
  }

  const { accessToken, accessExpiresAt } = stored.session;

  return expiresWithin(accessExpiresAt, accessTokenRefreshLeewayMs)
    ? refreshAccessToken(accessToken)
    : accessToken;
}

/**
 * getValidAccessToken's token with the expiry it is refreshed by, read
 * together from storage (which may by then hold another tab's newer token).
 */
export async function getValidAccess(): Promise<{
  accessToken: string;
  expiresAt: number;
} | null> {
  if ((await getValidAccessToken()) === null) return null;
  const stored = readStoredSession();
  if (stored === null) return null;
  return { accessToken: stored.session.accessToken, expiresAt: stored.session.accessExpiresAt };
}

let inFlightRefresh: Promise<string | null> | null = null;

// Swaps the refresh token for a new token set and returns the new access
// token. staleAccessToken is the token the caller found expired or had
// rejected: if storage already holds a different one, another request or tab
// has refreshed in the meantime and that token is returned instead.
export function refreshAccessToken(staleAccessToken: string): Promise<string | null> {
  // Concurrent requests in this tab share one refresh call.
  inFlightRefresh ??= withRefreshLock(() => runRefresh(staleAccessToken)).finally(() => {
    inFlightRefresh = null;
  });

  return inFlightRefresh;
}

export function getRefreshToken(): string | null {
  return readStoredSession()?.session.refreshToken ?? null;
}

export function useSessionUser(): SessionUser | null {
  const accessToken = useSyncExternalStore(subscribe, getSignedInAccessToken);
  const claims = accessToken === null ? null : decodeTokenClaims(accessToken);

  if (claims === null) {
    return null;
  }

  return { username: claims.preferred_username ?? claims.sub, claims };
}

export function isGuestSession() {
  const session = readStoredSession()?.session;
  if (!session) return false;
  if (session.signInMethod !== undefined) return session.signInMethod === "guest";

  const claims = decodeTokenClaims(session.accessToken);
  const username = claims?.preferred_username;
  return Boolean(
    username &&
    /^guest-[a-f0-9]{16}$/.test(username) &&
    claims.email === `${username}@guest.manta.invalid`,
  );
}

export function startSession(tokens: TokenResponse, remember: boolean, signInMethod: SignInMethod) {
  clearSession();
  writeStoredSession(remember ? window.localStorage : window.sessionStorage, tokens, {
    signInMethod,
    instanceId: getInstanceId(),
  });
}

const signOutListeners = new Set<() => void>();

/** Calls `forget` whenever the session of this tab ends, for what a module keeps in memory of it. */
export function onSignOut(forget: () => void) {
  signOutListeners.add(forget);
}

export function clearSession() {
  endSession(false);
}

/**
 * Ends the session the backend refused, so the sign-in page can say why the
 * user is there. Does nothing unless `refusedAccessToken` is still the stored
 * one: a refusal that arrives after the user signed out, or signed in again,
 * is about a session that is already gone.
 */
export function expireSession(refusedAccessToken: string) {
  if (readStoredSession()?.session.accessToken !== refusedAccessToken) return;
  endSession(true);
}

/**
 * Whether this tab is signed out because its session ran out, either ended by
 * expireSession or left in storage with a refresh token past its expiry.
 */
export function isSessionExpired() {
  if (window.sessionStorage.getItem(sessionExpiredKey) !== null) return true;
  const stored = readStoredSession();
  return stored !== null && isRefreshTokenExpired(stored.session);
}

function endSession(expired: boolean) {
  for (const storage of [window.sessionStorage, window.localStorage]) {
    storage.removeItem(sessionStorageKey);
  }
  if (expired) {
    window.sessionStorage.setItem(sessionExpiredKey, "1");
  } else {
    window.sessionStorage.removeItem(sessionExpiredKey);
  }
  // The chat this tab keeps belongs to the user who is leaving.
  clearStoredChats();
  void clearPersistedResults();
  signOutListeners.forEach((forget) => forget());
  notifyListeners();
}

// The refresh token of the session that keepSessionAfterReset kept.
let refusedRefreshToken: string | null = null;

/**
 * Keeps the session whose access token the backend refused, when a reset of the instance is
 * the reason: throws the error for the refused request, so the caller does not end the session
 * and the user stays on the page until they click Refresh. The page then loads without a
 * notice, and the next refusal ends the session. Returns for any other session, for the caller
 * to end.
 */
export function keepSessionAfterReset(refusedAccessToken: string) {
  const session = readStoredSession()?.session;

  if (session?.accessToken !== refusedAccessToken || !isFromBeforeReset(session)) {
    return;
  }

  refusedRefreshToken = session.refreshToken;
  throw resetError();
}

/** Whether the session is one that keepSessionAfterReset kept, so that every request fails. */
export function isSessionRefused() {
  return refusedRefreshToken !== null && getRefreshToken() === refusedRefreshToken;
}

/**
 * Whether the reset that the banner tells of came after the user signed in. A session started
 * since then, in this tab or another, ends like any other.
 */
function isFromBeforeReset(session: StoredSession) {
  return getDeploymentNotice() === "instance-reset" && session.instanceId !== getInstanceId();
}

function resetError() {
  return new ApiError(
    401,
    "Manta was reset, so this page can no longer load or save anything. Refresh the page.",
  );
}

// The user counts as signed in while the refresh token is live, even if the
// access token has expired: the next request refreshes it. After a reset they
// count as signed in until they refresh the page. Returns the access
// token only so callers can read the user from its claims; to send a request,
// use getValidAccessToken.
export function getSignedInAccessToken() {
  const stored = readStoredSession();

  if (
    stored === null ||
    (isRefreshTokenExpired(stored.session) && !isFromBeforeReset(stored.session))
  ) {
    return null;
  }

  return stored.session.accessToken;
}

async function runRefresh(staleAccessToken: string): Promise<string | null> {
  const stored = readStoredSession();

  if (stored === null) {
    return null;
  }

  if (stored.session.accessToken !== staleAccessToken) {
    return stored.session.accessToken;
  }

  if (isRefreshTokenExpired(stored.session)) {
    keepSessionAfterReset(staleAccessToken);
    endSession(true);
    return null;
  }

  const response = await fetch("/v1/auth/refresh", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ refresh_token: stored.session.refreshToken }),
  });

  checkInstance(response);
  checkVersion(response);

  if (response.status === 401) {
    keepSessionAfterReset(staleAccessToken);

    // The refresh token is invalid, expired or revoked. Only end the session
    // if it's still the one we tried: the user may have signed in again in
    // another tab while this request was in flight.
    if (readStoredSession()?.session.refreshToken === stored.session.refreshToken) {
      endSession(true);
    }
    return null;
  }

  if (!response.ok) {
    throw new Error(`Token refresh failed with status ${response.status}`);
  }

  const tokens = (await response.json()) as RefreshResponse;
  // Keycloak issues a new refresh token on every refresh; the old one may stop
  // working once used, so the whole set is replaced. Writing to the storage
  // the session already lives in keeps the "stay signed in" choice.
  writeStoredSession(stored.storage, tokens, stored.session);

  return tokens.access_token;
}

// Serializes refreshes across tabs, so two tabs don't spend the same refresh
// token at once. The Web Locks API only exists in secure contexts (HTTPS or
// localhost); without it, tabs can race, which Keycloak tolerates as long as
// "Revoke Refresh Token" is off.
function withRefreshLock<T>(callback: () => Promise<T>): Promise<T> {
  if (navigator.locks === undefined) {
    return callback();
  }

  return navigator.locks.request(refreshLockName, callback);
}

function readStoredSession(): { session: StoredSession; storage: Storage } | null {
  for (const storage of [window.sessionStorage, window.localStorage]) {
    const raw = storage.getItem(sessionStorageKey);

    if (raw === null) {
      continue;
    }

    try {
      const session = JSON.parse(raw) as Partial<StoredSession>;

      if (
        typeof session.accessToken === "string" &&
        typeof session.refreshToken === "string" &&
        typeof session.accessExpiresAt === "number" &&
        (typeof session.refreshExpiresAt === "number" || session.refreshExpiresAt === null)
      ) {
        return { session: session as StoredSession, storage };
      }
    } catch {
      // Treat unparseable entries as no session.
    }
  }

  return null;
}

function writeStoredSession(
  storage: Storage,
  tokens: TokenResponse,
  { signInMethod, instanceId }: Pick<StoredSession, "signInMethod" | "instanceId">,
) {
  // Expiries come from the relative lifetimes Keycloak returns, measured from
  // when the response arrived.
  const now = Date.now();
  const session: StoredSession = {
    signInMethod,
    instanceId,
    accessToken: tokens.access_token,
    refreshToken: tokens.refresh_token,
    accessExpiresAt: now + tokens.expires_in * 1000,
    refreshExpiresAt:
      tokens.refresh_expires_in === 0 ? null : now + tokens.refresh_expires_in * 1000,
  };

  storage.setItem(sessionStorageKey, JSON.stringify(session));
  notifyListeners();
}

function isRefreshTokenExpired(session: StoredSession) {
  return session.refreshExpiresAt !== null && expiresWithin(session.refreshExpiresAt, 0);
}

function expiresWithin(expiresAt: number, marginMs: number) {
  return expiresAt - marginMs <= Date.now();
}

const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  // Keep tabs in sync when another tab signs in, refreshes or signs out via
  // localStorage.
  window.addEventListener("storage", listener);

  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", listener);
  };
}

function notifyListeners() {
  listeners.forEach((listener) => listener());
}
