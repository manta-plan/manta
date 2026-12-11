// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { useState } from "react";
import { Popover } from "@base-ui/react/popover";
import { LuLayers } from "react-icons/lu";
import { useLevelStore } from "./level-store";
import { fieldLabel, fieldOptions, pickSnapshot, useSnapshots } from "./snapshots";
import {
  IDLE_TRIGGER_CLASS,
  OptionHeading,
  POPUP_CLASS,
  TRIGGER_CLASS,
  WindowOption,
} from "./time-window-button";

export function SnapshotButton() {
  const loaded = useSnapshots();
  const setSnapshot = useLevelStore((s) => s.setSnapshot);
  const [open, setOpen] = useState(false);
  const { fields, snapshot } = loaded;
  if (fields.length === 0 || snapshot === null) return null;
  const name = fields.map(fieldLabel).join(", ");

  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger
        title={name}
        aria-label={`${name}: ${Object.values(snapshot).join(", ")}`}
        className={`${TRIGGER_CLASS} ${IDLE_TRIGGER_CLASS}`}
      >
        <LuLayers size={13} />
        {Object.values(snapshot).join(" · ")}
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner
          className="z-50 outline-none"
          side="bottom"
          align="start"
          sideOffset={6}
        >
          <Popover.Popup className={POPUP_CLASS}>
            {fields.map((field) => (
              <div
                key={field}
                role="group"
                aria-label={fieldLabel(field)}
                className="flex flex-col"
              >
                <OptionHeading>{fieldLabel(field)}</OptionHeading>
                {fieldOptions(loaded, snapshot, field).map((value) => (
                  <WindowOption
                    key={value}
                    label={value}
                    title={
                      field === "period"
                        ? `Show the entities active in ${value}: build_year ≤ ${value} < build_year + lifetime`
                        : undefined
                    }
                    active={snapshot[field] === value}
                    onSelect={() => (
                      setSnapshot(pickSnapshot(loaded.spans, snapshot, field, value)),
                      setOpen(false)
                    )}
                  />
                ))}
              </div>
            ))}
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}
