// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { format } from "date-fns";

const RUN_ID_LENGTH = 8;

/** The start of a run's uuid, as the backend names the run in the labels of its results. */
export function shortRunId(uuid: string): string {
  return uuid.slice(0, RUN_ID_LENGTH);
}

/**
 * How the Run tab names a run: "Run #4 · Capacity expansion", by the number Inspect gives its
 * results, then its playbook. A run without a number, such as a draft or a run whose scenario
 * its data record no longer has, keeps the playbook name alone.
 */
export function runName(playbook: string, number: number | null): string {
  return number === null ? playbook : `Run #${number} · ${playbook}`;
}

export function formatRunStartedAt(startedAt: string) {
  return format(new Date(startedAt), "MMM d, HH:mm");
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
