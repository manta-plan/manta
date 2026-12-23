// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { Combobox } from "@base-ui/react/combobox";
import { LuCheck, LuX } from "react-icons/lu";
import { inOptionOrder, type Label } from "./coordinate-labels";
import { formatValue } from "./overrides";
import { itemClassName, popupClassName } from "./picker-classes";

type MultiPickerProps = {
  id: string;
  /** What is picked, for a screen reader. */
  label: string;
  options: Label[];
  value: unknown[];
  onChange: (value: Label[]) => void;
  placeholder: string;
  /** The look of the field, which grows with the picked values. */
  className: string;
  disabled?: boolean;
};

/**
 * A field that offers `options`, filtered by what is typed, of which any number can be picked.
 * A value that is not an option shows as well, so the user can remove it. Escape closes the list
 * and keeps the picked values, which the combobox would otherwise clear once the list is closed.
 */
export function MultiPicker({
  id,
  label,
  options,
  value,
  onChange,
  placeholder,
  className,
  disabled = false,
}: MultiPickerProps) {
  const picked = value as Label[];

  return (
    <Combobox.Root<Label, true>
      disabled={disabled}
      itemToStringLabel={formatValue}
      items={options}
      multiple
      onValueChange={(next, { reason }) => {
        if (reason !== "escape-key") onChange(inOptionOrder(next, options));
      }}
      value={picked}
    >
      <Combobox.InputGroup
        className={`${className} flex h-auto min-h-8 flex-wrap items-center gap-1 py-1 data-[disabled]:cursor-not-allowed data-[disabled]:opacity-50`}
      >
        <Combobox.Chips className="contents">
          {picked.map((item) => (
            <Combobox.Chip
              aria-label={formatValue(item)}
              className="bg-surface-700 text-surface-100 flex items-center gap-1 rounded px-1.5 text-[12px]"
              key={`${typeof item}:${item}`}
            >
              {formatValue(item)}
              <Combobox.ChipRemove
                aria-label={`Remove ${formatValue(item)} from ${label}`}
                className="text-surface-400 hover:text-surface-50"
              >
                <LuX aria-hidden="true" size={11} />
              </Combobox.ChipRemove>
            </Combobox.Chip>
          ))}
          <Combobox.Input
            className="min-w-16 flex-1 bg-transparent outline-none disabled:cursor-not-allowed"
            id={id}
            placeholder={picked.length === 0 ? placeholder : ""}
          />
        </Combobox.Chips>
      </Combobox.InputGroup>
      <Combobox.Portal>
        <Combobox.Positioner align="start" className="z-50" side="bottom" sideOffset={4}>
          <Combobox.Popup className={popupClassName}>
            <Combobox.Empty className="text-surface-500 px-2 py-1.5 text-[12px] empty:hidden">
              Nothing matches.
            </Combobox.Empty>
            <Combobox.List>
              {(option: Label) => (
                <Combobox.Item
                  className={`${itemClassName} justify-between`}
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
    </Combobox.Root>
  );
}
