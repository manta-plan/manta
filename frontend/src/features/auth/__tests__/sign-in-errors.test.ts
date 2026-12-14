// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import { ApiError } from "../../../api/manta";
import { getGuestSignInErrorMessage } from "../sign-in-errors";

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
