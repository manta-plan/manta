// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { format } from "date-fns";

const RUN_ID_LENGTH = 8;

/** The start of a run's uuid, as the backend names the run in the labels of its results. */
export function shortRunId(uuid: string): string {
  return uuid.slice(0, RUN_ID_LENGTH);
}

/** The name of a store within its project: the last segment of its URL, or undefined when it has none. */
export function storeNameOf(storeUrl: string): string | undefined {
  return storeUrl.split("/").filter(Boolean).pop();
}

export function formatRunStartedAt(startedAt: string) {
  return format(new Date(startedAt), "MMM d, HH:mm");
}

const SUBMITTED_FORMAT = new Intl.DateTimeFormat(undefined, {
  dateStyle: "medium",
  timeStyle: "long",
});

/** When a run was submitted, with the year and the viewer's time zone. */
export function formatRunSubmittedAt(createdAt: string): string {
  return SUBMITTED_FORMAT.format(new Date(createdAt));
}

/**
 * The whole seconds between a run's start and its end, or until `now` for a run that has
 * not ended. null for a run that has not started.
 */
export function runDurationSeconds(
  startTime: string | null,
  endTime: string | null,
  now: Date = new Date(),
) {
  if (startTime === null) {
    return null;
  }

  const end = endTime === null ? now : new Date(endTime);

  return Math.max(0, Math.round((end.getTime() - new Date(startTime).getTime()) / 1000));
}

export function formatRunDuration(durationSeconds: number | null) {
  if (durationSeconds === null) {
    return "-";
  }

  const minutes = Math.floor(durationSeconds / 60);
  const seconds = durationSeconds % 60;

  return `${minutes}m ${String(seconds).padStart(2, "0")}s`;
}
