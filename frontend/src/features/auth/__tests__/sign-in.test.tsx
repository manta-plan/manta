// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ApiError } from "../../../api/manta";
import { AuthTextField } from "../components/auth-text-field";
import { getGuestSignInErrorMessage } from "../sign-in-errors";

it.each([false, true])("only toggles the password field (visible: %s)", (visible) => {
  const fields = renderToStaticMarkup(
    <form>
      <AuthTextField
        label="Username"
        name="username"
        type="text"
        autoComplete="username"
        placeholder="Username"
      />
      <AuthTextField
        label="Password"
        name="password"
        type="password"
        visible={visible}
        onToggle={() => {}}
        autoComplete="current-password"
        placeholder="Password"
      />
    </form>,
  );
  expect(fields.match(/<button\b/g)).toHaveLength(1);
  expect(fields).toContain('type="button"');
  expect(fields).toContain(`aria-label="${visible ? "Hide" : "Show"} password"`);
  const input = fields.match(/<input[^>]*name="password"[^>]*>/)?.[0];
  expect(input).toContain(`type="${visible ? "text" : "password"}"`);
  expect(input).toContain('autoComplete="current-password"');
  expect(input).toContain(`id="${fields.match(/aria-controls="([^"]+)"/)?.[1]}"`);
});

describe("getGuestSignInErrorMessage", () => {
  it.each([
    [45, "in 45 seconds"],
    [60, "in 1 minute"],
    [61, "in 2 minutes"],
    [3566, "in 60 minutes"],
    [3600, "in 1 hour"],
  ])("rounds a wait of %i seconds up: %s", (retryAfterSeconds, wait) => {
    const error = new ApiError(429, "Too many guest logins", retryAfterSeconds);

    expect(getGuestSignInErrorMessage(error)).toBe(`Too many guest sign-ins. Try again ${wait}.`);
  });

  it("names no wait when the server gives none", () => {
    const error = new ApiError(429, "Too many guest logins");

    expect(getGuestSignInErrorMessage(error)).toBe("Too many guest sign-ins. Try again later.");
  });

  it("does not blame the guest limit for another failure", () => {
    const error = new ApiError(500, "Internal Server Error");

    expect(getGuestSignInErrorMessage(error)).toBe(
      "Unable to continue as guest right now. Please try again.",
    );
  });
});
