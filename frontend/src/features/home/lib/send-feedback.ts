// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { ApiError, postJson } from "../../../api/manta";

/** The backend's limit on a message. */
export const MAX_MESSAGE_LENGTH = 2000;

export type FeedbackCategory = "bug_report" | "feature_request" | "pain_point" | "question";

export interface FeedbackInput {
  category: FeedbackCategory;
  message: string;
  /** Empty when the user opts out of sharing the current page. */
  page: string;
  /** Base64 PNG of the Manta page, when the user keeps it. */
  screenshot?: string;
}

/**
 * Posts feedback to the backend, which adds the username and forwards it to the
 * team's Google Sheet. Only signed-in users can send it.
 */
export async function sendFeedback(input: FeedbackInput): Promise<void> {
  await postJson("/v1/feedback", {
    category: input.category,
    message: input.message,
    page: input.page || null,
    screenshot: input.screenshot ?? null,
    user_agent: navigator.userAgent,
    window_size: `${window.innerWidth}×${window.innerHeight}`,
    app_version: __APP_VERSION__,
  });
}

/**
 * What to tell the user when sending feedback failed. The backend answers 503 only when this
 * server has no feedback sheet set up, which no retry fixes.
 */
export function feedbackErrorMessage(err: unknown): string {
  if (err instanceof ApiError && err.status === 503) {
    return "Feedback isn't available on this server.";
  }
  if (err instanceof ApiError && err.status === 422) {
    return /screenshot/i.test(err.message)
      ? "The screenshot couldn't be sent. Remove it or take another."
      : `Your feedback was not submitted. Messages must be under ${MAX_MESSAGE_LENGTH} characters.`;
  }
  return "Your feedback could not be sent. Check your connection and try again.";
}
