// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import type { DraftChangeTarget } from "../../project/lib/draft-scenarios";
import { useShownDraft } from "../../project/lib/use-shown-draft";
import { useProjectStore } from "../../project/store/project-store";

/** One attribute's value to change on one entity: what a pencil in a table hands up. */
export interface AttributeChangeRequest {
  attribute: string;
  value: string | null;
  series: boolean;
}

export type OpenAttributeChange = (
  target: DraftChangeTarget,
  request: AttributeChangeRequest,
) => void;

/**
 * Opens the change dialog on an entity's attribute, on Set with its current value, or on
 * Multiply with none for a series. Null where tables aren't editable (not on Build).
 */
export function useOpenAttributeChange(enabled: boolean): OpenAttributeChange | null {
  const shownDraft = useShownDraft();
  const openChangeDialog = useProjectStore((s) => s.openChangeDialog);
  if (!enabled) return null;
  return (target, { attribute, value, series }) =>
    openChangeDialog({
      draftId: shownDraft?.id,
      target,
      attribute,
      op: series ? "multiply" : "set",
      value: value ?? "",
    });
}
