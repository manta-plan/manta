// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { Combobox } from "@base-ui/react/combobox";
import { useEffect } from "react";
import useSWR from "swr";
import type { RecordHandle } from "../project/lib/record-server/handle";
import {
  loadCoordinateLabels,
  matchLabel,
  type CoordinateLabels,
  type Label,
} from "./coordinate-labels";

const itemClassName =
  "text-surface-200 data-[highlighted]:bg-surface-700 data-[selected]:text-surface-50 flex h-8 cursor-default items-center rounded px-2 text-[12px] outline-none";

type CoordinatePickerProps = {
  id: string;
  /** The dimension whose labels it offers. */
  dim: string;
  /** The revision the labels are read from; null while it is not known. */
  record: RecordHandle | null;
  value: unknown;
  /** undefined removes the input, so its default applies. */
  onChange: (value: unknown) => void;
  placeholder: string;
  className: string;
  disabled?: boolean;
  /** The id of the text that explains the field, such as why it is disabled. */
  describedBy?: string;
};

function useLabels(record: RecordHandle | null, dim: string) {
  return useSWR(
    record === null
      ? null
      : ["coordinate-labels", record.project, record.store, record.revision, dim],
    () => loadCoordinateLabels(record!, dim),
  );
}

function noLabelsMessage(loaded: CoordinateLabels | undefined, dim: string) {
  if (loaded === undefined || loaded.labels.length > 0) return null;
  return loaded.unpickableType === null
    ? `The data record has no ${dim} labels.`
    : `Labels of type ${loaded.unpickableType} cannot be picked yet.`;
}

/**
 * A field that offers the labels of `dim` in the data record, filtered by what is typed, and
 * gives the picked label as the record holds it: 2030, not "2030". A value stored as the text of
 * a label becomes that label once the labels are read.
 */
export function CoordinatePicker({
  id,
  dim,
  record,
  value,
  onChange,
  placeholder,
  className,
  disabled = false,
  describedBy,
}: CoordinatePickerProps) {
  const { data: loaded, error } = useLabels(record, dim);
  const labels = loaded?.labels;
  const matched = labels === undefined ? value : matchLabel(value, labels);

  useEffect(() => {
    if (matched !== value) onChange(matched);
  }, [matched, value, onChange]);

  const message = noLabelsMessage(loaded, dim);

  return (
    <>
      <Combobox.Root<Label>
        disabled={disabled || labels === undefined}
        itemToStringLabel={String}
        items={labels ?? []}
        onValueChange={(next) => onChange(next ?? undefined)}
        value={typeof matched === "string" || typeof matched === "number" ? matched : null}
      >
        <Combobox.Input
          aria-describedby={describedBy}
          className={`${className} disabled:cursor-not-allowed disabled:opacity-50`}
          id={id}
          placeholder={placeholder}
        />
        <Combobox.Portal>
          <Combobox.Positioner align="start" className="z-50" side="bottom" sideOffset={4}>
            <Combobox.Popup className="border-surface-600 bg-surface-800 max-h-64 w-[var(--anchor-width)] overflow-y-auto rounded border p-1 shadow-xl outline-none">
              <Combobox.Empty className="text-surface-400 px-2 py-1.5 text-[12px] empty:hidden">
                No label matches.
              </Combobox.Empty>
              <Combobox.List>
                {(label: Label) => (
                  <Combobox.Item className={itemClassName} key={String(label)} value={label}>
                    {String(label)}
                  </Combobox.Item>
                )}
              </Combobox.List>
            </Combobox.Popup>
          </Combobox.Positioner>
        </Combobox.Portal>
      </Combobox.Root>
      {message === null ? null : <p className="text-surface-400 text-[11px]">{message}</p>}
      {error === undefined ? null : (
        <p className="text-danger-400 text-[11px]" role="alert">
          The labels of {dim} could not be read:{" "}
          {error instanceof Error ? error.message : String(error)}
        </p>
      )}
    </>
  );
}
