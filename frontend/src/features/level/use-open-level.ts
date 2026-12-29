// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { useCallback } from "react";
import { useOpenRecordPage } from "../project/lib/use-record-page";
import { levelPageId, type Level } from "./level";
import { NO_SELECTION, useLevelStore, type Selection } from "./level-store";

/** Opens a level on the current tab, in place of the map's selection. */
export function useOpenLevel() {
  const openRecordPage = useOpenRecordPage();
  const setSelection = useLevelStore((s) => s.setSelection);
  return useCallback(
    (level: Level, selection: Selection = NO_SELECTION) => {
      setSelection(selection);
      openRecordPage(levelPageId(level));
    },
    [openRecordPage, setSelection],
  );
}
