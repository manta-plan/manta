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
import { MultiPicker } from "./multi-picker";
import { itemClassName, popupClassName } from "./picker-classes";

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

/** Why a field has no labels to offer, if it has none. */
function LabelNotes({
  dim,
  loaded,
  error,
}: {
  dim: string;
  loaded: CoordinateLabels | undefined;
  error: unknown;
}) {
  const message = noLabelsMessage(loaded, dim);

  return (
    <>
      {message === null ? null : <p className="text-surface-500 text-[11px]">{message}</p>}
      {error === undefined ? null : (
        <p className="text-[11px] text-red-300" role="alert">
          The labels of {dim} could not be read:{" "}
          {error instanceof Error ? error.message : String(error)}
        </p>
      )}
    </>
  );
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
}: CoordinatePickerProps) {
  const { data: loaded, error } = useLabels(record, dim);
  const labels = loaded?.labels;
  const matched = labels === undefined ? value : matchLabel(value, labels);

  useEffect(() => {
    if (matched !== value) onChange(matched);
  }, [matched, value, onChange]);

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
          className={`${className} disabled:cursor-not-allowed disabled:opacity-50`}
          id={id}
          placeholder={placeholder}
        />
        <Combobox.Portal>
          <Combobox.Positioner align="start" className="z-50" side="bottom" sideOffset={4}>
            <Combobox.Popup className={popupClassName}>
              <Combobox.Empty className="text-surface-500 px-2 py-1.5 text-[12px] empty:hidden">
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
      <LabelNotes dim={dim} error={error} loaded={loaded} />
    </>
  );
}

type CoordinateMultiPickerProps = Omit<CoordinatePickerProps, "value" | "onChange"> & {
  label: string;
  value: unknown[];
  onChange: (value: Label[]) => void;
};

/** A field that offers the labels of `dim` in the data record, of which any number can be picked. */
export function CoordinateMultiPicker({
  dim,
  record,
  value,
  disabled = false,
  ...field
}: CoordinateMultiPickerProps) {
  const { data: loaded, error } = useLabels(record, dim);
  const labels = loaded?.labels;

  return (
    <>
      <MultiPicker
        {...field}
        disabled={disabled || labels === undefined}
        options={labels ?? []}
        value={value.map((item) => matchLabel(item, labels ?? []))}
      />
      <LabelNotes dim={dim} error={error} loaded={loaded} />
    </>
  );
}
