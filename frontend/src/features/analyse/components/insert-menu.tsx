// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import type { ReactElement } from "react";
import { Menu } from "@base-ui/react/menu";
import { LuLibrary, LuListFilter, LuSlidersHorizontal, LuStickyNote } from "react-icons/lu";
import { blankCustomItem } from "../lib/blank-inspection";
import { newFilterItem, newNoteItem, type WidgetSetItem } from "../lib/widget-sets";

const itemClassName =
  "flex cursor-pointer items-center gap-2 px-3 py-1.5 outline-none data-[highlighted]:bg-accent-600 data-[highlighted]:text-white";

/**
 * What can go into a dashboard at a place: a note, a filter, a new custom
 * widget, or one from the library, which the Widgets panel then adds there.
 */
export function InsertMenu({
  title,
  trigger,
  onAdd,
  onChooseFromLibrary,
}: {
  title: string;
  trigger: ReactElement;
  onAdd: (item: WidgetSetItem) => void;
  onChooseFromLibrary: () => void;
}) {
  return (
    <Menu.Root>
      <Menu.Trigger render={trigger} />
      <Menu.Portal>
        <Menu.Positioner className="z-50 outline-none" sideOffset={6} align="start">
          <Menu.Popup className="border-surface-600 bg-surface-800 text-surface-100 min-w-52 rounded-md border py-1 text-[12px] shadow-2xl shadow-black/50 outline-none">
            <div className="text-surface-400 px-3 pt-1 pb-1.5 text-[10px] font-medium tracking-wide uppercase">
              {title}
            </div>
            <Menu.Item onClick={() => onAdd(newNoteItem())} className={itemClassName}>
              <LuStickyNote size={13} className="shrink-0" />
              Note
            </Menu.Item>
            <Menu.Item onClick={() => onAdd(newFilterItem())} className={itemClassName}>
              <LuListFilter size={13} className="shrink-0" />
              Filter
            </Menu.Item>
            <Menu.Item onClick={() => onAdd(blankCustomItem())} className={itemClassName}>
              <LuSlidersHorizontal size={13} className="shrink-0" />
              New widget
            </Menu.Item>
            <Menu.Separator className="bg-surface-600 my-1 h-px" />
            <Menu.Item onClick={onChooseFromLibrary} className={itemClassName}>
              <LuLibrary size={13} className="shrink-0" />
              From the library…
            </Menu.Item>
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  );
}
