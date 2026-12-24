// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import { ApiError } from "../../../api/manta";
import { feedbackErrorMessage } from "./send-feedback";

describe("feedbackErrorMessage", () => {
  it("says feedback is not available when the server has none set up", () => {
    const message = feedbackErrorMessage(
      new ApiError(503, "Feedback is not configured on this server"),
    );
    expect(message, "a 503 is not the user's connection").toBe(
      "Feedback isn't available on this server.",
    );
  });

  it.each<[unknown, RegExp]>([
    [new ApiError(422, "screenshot is not valid base64"), /screenshot couldn't be sent/],
    [new ApiError(422, "message is too long"), /Messages must be under 2000 characters/],
    [new ApiError(502, "Could not store the feedback"), /Check your connection/],
    [new TypeError("Failed to fetch"), /Check your connection/],
  ])("explains %o", (err, expected) => {
    expect(feedbackErrorMessage(err)).toMatch(expected);
  });
});
