// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import type { Proposal, ProposalStatus, ProposedChange } from "./types";

export const statusLabels: Record<ProposalStatus, string> = {
  pending: "Waiting for your answer",
  applying: "Being applied",
  accepted: "Accepted",
  rejected: "Rejected",
  failed: "Failed",
  expired: "Expired",
};

/**
 * `text` with its invisible characters written out, such as `\u{202e}`: control, format and
 * unassigned ones, which could hide a part of a proposal or show it in another order. Line breaks
 * and tabs stay.
 */
export function visibleText(text: string): string {
  return text.replace(
    /[^\n\t\P{C}]|[\p{Zl}\p{Zp}]/gu,
    (character) => `\\u{${character.codePointAt(0)?.toString(16)}}`,
  );
}

/** A value of an input or a setting as JSON, which tells the text "1" from the number 1. */
export function valueText(value: unknown): string {
  return visibleText(JSON.stringify(value, null, 2));
}

/** Who proposed the change: Rai, or an outside assistant by the name of its access token. */
export function proposerText({ source, source_name }: Proposal): string {
  if (source === "rai") return "Rai";
  return visibleText(
    `${source_name ?? "An assistant"}, through ${source === "mcp" ? "MCP" : source}`,
  );
}

export function changeTitle(change: ProposedChange | null): string {
  if (change === null) return "A change that cannot be shown here";
  return visibleText(
    change.kind === "start_run"
      ? `Start a run of ${change.playbook_name}`
      : `Create the dashboard “${change.name}”`,
  );
}

/** The run a dashboard shows, from its reference: see `Dashboard`. */
export function shownRunText(result: string): string {
  const prefix = "latest:";
  return visibleText(
    result.startsWith(prefix)
      ? `The latest run of the scenario “${result.slice(prefix.length)}”`
      : `The run ${result}`,
  );
}

export function pendingText(count: number): string {
  return count === 1 ? "1 change waits for your answer" : `${count} changes wait for your answer`;
}

export function shownDate(timestamp: string): string {
  return new Date(timestamp).toLocaleString();
}
