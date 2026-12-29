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

/** The longest name the backend accepts for a run (RunName), counted after trimming. */
export const runNameMaxLength = 128;

/** Why the backend would refuse `name` as a run's name; null when it would accept it. */
export function runNameError(name: string): string | null {
  const length = Array.from(name.trim()).length;

  if (length === 0) {
    return "Enter a name for the run.";
  }

  if (length > runNameMaxLength) {
    return `A run name can be at most ${runNameMaxLength} characters long; this one has ${length}.`;
  }

  return null;
}

/** What a run is called: the name the user gave it, or `fallback` for a run never renamed. */
export function runDisplayName(run: { name: string | null }, fallback: string): string {
  return run.name ?? fallback;
}

export type RunNameSubmission =
  | { kind: "unchanged" }
  | { kind: "invalid"; message: string }
  | { kind: "rename"; name: string };

/**
 * What saving `text` as the name of a run shown as `current` comes to: nothing to send when it
 * is `current` again, a message when the backend would refuse it, and else the trimmed name to
 * send.
 */
export function runNameSubmission(text: string, current: string): RunNameSubmission {
  const name = text.trim();
  const message = runNameError(name);

  if (message !== null) {
    return { kind: "invalid", message };
  }

  return name === current ? { kind: "unchanged" } : { kind: "rename", name };
}
