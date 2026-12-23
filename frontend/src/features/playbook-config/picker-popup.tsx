// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { Combobox } from "@base-ui/react/combobox";
import { LuCheck } from "react-icons/lu";
import type { Label } from "./coordinate-labels";
import { formatValue } from "./overrides";

/** The list under a combobox of labels, with a check mark on each picked one. */
export function PickerPopup() {
  return (
    <Combobox.Portal>
      <Combobox.Positioner align="start" className="z-50" side="bottom" sideOffset={4}>
        <Combobox.Popup className="border-surface-600 bg-surface-800 max-h-64 w-[var(--anchor-width)] overflow-y-auto rounded border p-1 shadow-xl outline-none">
          <Combobox.Empty className="text-surface-500 px-2 py-1.5 text-[12px] empty:hidden">
            Nothing matches.
          </Combobox.Empty>
          <Combobox.List>
            {(option: Label) => (
              <Combobox.Item
                className="text-surface-200 data-[highlighted]:bg-surface-700 data-[selected]:text-surface-50 flex h-8 cursor-default items-center justify-between rounded px-2 text-[12px] outline-none"
                key={String(option)}
                value={option}
              >
                {formatValue(option)}
                <Combobox.ItemIndicator className="text-accent-400">
                  <LuCheck aria-hidden="true" size={13} />
                </Combobox.ItemIndicator>
              </Combobox.Item>
            )}
          </Combobox.List>
        </Combobox.Popup>
      </Combobox.Positioner>
    </Combobox.Portal>
  );
}
