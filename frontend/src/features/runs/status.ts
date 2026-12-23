// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import type { IconType } from "react-icons";
import {
  FiActivity,
  FiCheckCircle,
  FiClock,
  FiRefreshCw,
  FiRepeat,
  FiSkipForward,
  FiSlash,
  FiXCircle,
} from "react-icons/fi";
import { LuCircleDashed } from "react-icons/lu";
import type { CachedFrom, RunStatus } from "./types";

// Manta starts every run at once, never at a set time. A run Prefect holds as SCHEDULED is
// therefore waiting: at most so many playbook runs execute at once, and it starts when a slot
// frees up. "Scheduled" would say the wrong thing, so it is shown as queued.
const queuedStatus = "SCHEDULED";
// Not a Prefect state: the backend reports it for a failed run that exceeded its timeout, so
// that it can be told from a run that failed for another reason.
const timedOutStatus = "TIMED_OUT";

// Not Prefect states either: the backend reports them for a step that has no block run.
const skippedStatus = "SKIPPED";
const notStartedStatus = "NOT_STARTED";

/** The pseudo status of a draft. The backend knows nothing of it. */
export const draftStatus = "DRAFT";

// The Prefect states, and the one status the backend adds to them.
export const runStatusOptions = [
  "SCHEDULED",
  "PENDING",
  "RUNNING",
  "COMPLETED",
  "FAILED",
  timedOutStatus,
  "CRASHED",
  "CANCELLING",
  "CANCELLED",
  "PAUSED",
] satisfies RunStatus[];

export const statusOptions = runStatusOptions.map((status) => ({
  label: formatRunStatus(status),
  value: status,
}));

export function normalizeRunStatus(status: string): RunStatus {
  return status.trim().toUpperCase() || "UNKNOWN";
}

/** A finished run: its status will not change again, so there is nothing left to poll. */
export function isRunFinished(status: string) {
  return ["COMPLETED", "FAILED", timedOutStatus, "CRASHED", "CANCELLED"].includes(
    normalizeRunStatus(status),
  );
}

/**
 * A run the user can stop: queued, claimed or running. Not one that is already being
 * cancelled, and not one whose status is unknown.
 */
export function isRunStoppable(status: string) {
  return ["SCHEDULED", "PENDING", "RUNNING"].includes(normalizeRunStatus(status));
}

/** A run or step that ended in failure: its message says why. */
export function isRunFailed(status: string) {
  return ["FAILED", timedOutStatus, "CRASHED"].includes(normalizeRunStatus(status));
}

/** A step the run leaves out, as its condition is false for the run's settings. */
export function isStepSkipped(status: string) {
  return normalizeRunStatus(status) === skippedStatus;
}

/** Whether any of the runs can still change status, so the list is worth asking for again. */
export function hasUnfinishedRun(runs: { status: string }[]) {
  return runs.some((run) => !isRunFinished(run.status));
}

export function formatRunStatus(status: string) {
  const normalized = normalizeRunStatus(status);

  if (normalized === queuedStatus) {
    return "Queued";
  }

  if (normalized === draftStatus) {
    return "Draft - Not Started";
  }

  return normalized
    .toLowerCase()
    .replaceAll("_", " ")
    .replace(/\b\w/g, (character) => character.toUpperCase());
}

const statusHints: Record<string, string> = {
  [queuedStatus]: "Waiting for a free slot. The run starts once another run finishes.",
  [timedOutStatus]: "The run took longer than allowed, so Manta cancelled it.",
  CANCELLING: "Cancelling. It still counts toward your run limit until it is cancelled.",
  CANCELLED: "Cancelled before it finished.",
  [skippedStatus]: "Its condition is false for this run's settings, so it does not run.",
  [notStartedStatus]: "Waiting for the steps before it, or left out because one of them failed.",
};

const reusedStepHint =
  "Reused the output of an earlier run with the same block, settings and input, so no block ran.";

function reusedStepSourceHint({ run_uuid, step }: CachedFrom) {
  return `Reused the output of step ${step} in run ${run_uuid.slice(0, 8)}, which ran the same block on the same input with the same settings.`;
}

/** What a status means, for the ones that are not clear from their name; null for the others. */
export function getRunStatusHint(status: string): string | null {
  return statusHints[normalizeRunStatus(status)] ?? null;
}

function getStatusBadgeMeta(status: RunStatus): {
  badgeClassName: string;
  icon: IconType;
  iconClassName?: string;
} {
  switch (normalizeRunStatus(status)) {
    case "COMPLETED":
      return { badgeClassName: "bg-ok-500/10 text-ok-500", icon: FiCheckCircle };
    case "FAILED":
    case "CRASHED":
      return { badgeClassName: "bg-danger-500/10 text-danger-500", icon: FiXCircle };
    case timedOutStatus:
      return { badgeClassName: "bg-danger-500/10 text-danger-500", icon: FiClock };
    case "RUNNING":
      return {
        badgeClassName: "bg-accent-500/10 text-accent-400",
        icon: FiRefreshCw,
        iconClassName: "animate-spin",
      };
    case "CANCELLING":
      return {
        badgeClassName: "bg-surface-700 text-surface-300",
        icon: FiRefreshCw,
        iconClassName: "animate-spin",
      };
    case "CANCELLED":
      return { badgeClassName: "bg-surface-700 text-surface-400", icon: FiSlash };
    case skippedStatus:
      return { badgeClassName: "bg-surface-700 text-surface-400", icon: FiSkipForward };
    case draftStatus:
      return { badgeClassName: "bg-surface-700 text-surface-300", icon: LuCircleDashed };
    case "SCHEDULED":
    case "PENDING":
    case notStartedStatus:
      return { badgeClassName: "bg-surface-700 text-surface-300", icon: FiClock };
    default:
      return { badgeClassName: "bg-surface-700 text-surface-300", icon: FiActivity };
  }
}

/**
 * A status badge's look, label and hint. A step that reused an earlier run's output is
 * COMPLETED like any other, but labelled as reused, as its block did not run. Its hint names
 * the run that computed the output, when that run is known.
 */
export function getStatusBadge(
  status: RunStatus,
  cached = false,
  cachedFrom: CachedFrom | null = null,
) {
  const meta = getStatusBadgeMeta(status);
  return cached
    ? {
        ...meta,
        icon: FiRepeat,
        label: "Reused",
        hint: cachedFrom === null ? reusedStepHint : reusedStepSourceHint(cachedFrom),
      }
    : { ...meta, label: formatRunStatus(status), hint: getRunStatusHint(status) };
}
