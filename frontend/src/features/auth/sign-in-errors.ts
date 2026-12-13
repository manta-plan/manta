// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { formatDistanceStrict } from "date-fns";
import { ApiError } from "../../api/manta";

export function getSignInErrorMessage(error: unknown) {
  if (error instanceof ApiError && error.status === 401) {
    return "Invalid username or password.";
  }

  return "Unable to sign in right now. Please try again.";
}

export function getGuestSignInErrorMessage(error: unknown) {
  if (error instanceof ApiError && error.status === 429) {
    const wait = error.retryAfterSeconds ? `in ${formatWait(error.retryAfterSeconds)}` : "later";

    return `Too many guest sign-ins. Try again ${wait}.`;
  }

  return "Unable to continue as guest right now. Please try again.";
}

// Rounded up to whole seconds, minutes or hours, so nobody is told to come back too early.
function formatWait(seconds: number) {
  return formatDistanceStrict(0, seconds * 1000, { roundingMethod: "ceil" });
}
