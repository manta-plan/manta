// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { Toolbar } from "@base-ui/react/toolbar";
import { LuPackagePlus, LuPencil } from "react-icons/lu";
import { ToolbarIconButton } from "../../project/components/toolbar-icon-button";
import { useLocation } from "wouter";
import { getActiveProjectTab } from "../../project/lib/project-route";
import { useOpenRecordPageId } from "../../project/lib/use-record-page";
import { useShownDraft } from "../../project/lib/use-shown-draft";
import { useProjectStore } from "../../project/store/project-store";
import { levelOfPageId, type Level } from "../level";
import { COMING_SOON_HINT } from "./dialog-parts";
import { useLevelChangeTarget } from "./level-target";

// The open level's actions on Build, in the header's toolbar left of the
// project-wide ones: "Change…" opens the change dialog on the level (its
// entity, or the entities it groups), "Add entity…" the new entity dialog
// with the level's type and carrier (off for now: coming soon). Neither shows on Inspect, nor beside a
// comparison.

export function LevelToolbarActions() {
  // useRecordPageTab reads Run and Analyse as Build, so ask the address.
  const [location] = useLocation();
  const tab = getActiveProjectTab(location);
  const pageId = useOpenRecordPageId();
  const level = levelOfPageId(pageId);
  if (tab !== "build" || !level) return null;
  return (
    <>
      <Toolbar.Group className="flex items-center gap-0.5">
        <AddEntityButton />
        <ChangeButton level={level} />
      </Toolbar.Group>
      <Toolbar.Separator className="bg-surface-600 mx-1 h-5 w-px" />
    </>
  );
}

function ChangeButton({ level }: { level: Level }) {
  const shownDraft = useShownDraft();
  const openChangeDialog = useProjectStore((s) => s.openChangeDialog);
  const target = useLevelChangeTarget(level);
  return (
    <ToolbarIconButton
      icon={LuPencil}
      label={shownDraft ? `Change… (adds to ${shownDraft.name})` : "Change… (in a draft scenario)"}
      disabled={!target}
      onClick={() => target && openChangeDialog({ draftId: shownDraft?.id, target })}
    />
  );
}

function AddEntityButton() {
  return (
    <ToolbarIconButton
      icon={LuPackagePlus}
      label={`Add an entity… (${COMING_SOON_HINT.toLowerCase()})`}
      disabled
    />
  );
}
