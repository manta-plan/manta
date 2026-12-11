// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import type { Revision } from "../../project/lib/record-server/types";

/** The scenario a draft starts from: the one shown, or for a run result the scenario it ran; null when none is listed. */
export function draftParent(revisions: readonly Revision[], shownName: string | null) {
  const shown = revisions.find((revision) => revision.name === shownName);
  const parent =
    shown?.kind === "result" && shown.parent
      ? revisions.find((revision) => revision.name === shown.parent)
      : shown;
  return parent?.kind === "scenario" ? parent : null;
}
