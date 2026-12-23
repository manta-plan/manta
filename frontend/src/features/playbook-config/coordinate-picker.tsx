// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { Combobox } from "@base-ui/react/combobox";
import { useContext, useEffect } from "react";
import useSWR from "swr";
import type { RecordHandle } from "../project/lib/record-server/handle";
import {
  loadCoordinateLabels,
  matchLabel,
  type CoordinateLabels,
  type Label,
} from "./coordinate-labels";
import { DisabledContext } from "./disabled-context";
import { MultiPicker, type MultiPickerProps } from "./multi-picker";
import { PickerPopup } from "./picker-popup";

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

/** Why a field has no labels to offer, if it has none. */
function LabelNotes({
  dim,
  loaded,
  error,
}: {
  dim: string;
  loaded?: CoordinateLabels;
  error: unknown;
}) {
  if (error !== undefined) {
    return (
      <p className="text-[11px] text-red-300" role="alert">
        The labels of {dim} could not be read:{" "}
        {error instanceof Error ? error.message : String(error)}
      </p>
    );
  }

  return loaded?.labels.length === 0 ? (
    <p className="text-surface-500 text-[11px]">
      {loaded.unpickableType === null
        ? `The data record has no ${dim} labels.`
        : `Labels of type ${loaded.unpickableType} cannot be picked yet.`}
    </p>
  ) : null;
}

type MatchedLabelsOptions = Pick<CoordinatePickerProps, "dim" | "record" | "disabled"> & {
  values: unknown[];
  /** Whether `values` are a default, which shows in the field but is not stored as its value. */
  isDefault?: boolean;
  onChange: (values: unknown[]) => void;
};

/**
 * The labels of `dim`, and `values` as those labels. A value stored as the text of a label becomes
 * that label once the labels are read, unless the field is disabled or shows its default.
 */
function useMatchedLabels({
  dim,
  record,
  disabled = false,
  values,
  isDefault = false,
  onChange,
}: MatchedLabelsOptions) {
  const { data: loaded, error } = useSWR(
    record === null
      ? null
      : ["coordinate-labels", record.project, record.store, record.revision, dim],
    () => loadCoordinateLabels(record!, dim),
  );
  const isInDisabled = useContext(DisabledContext);
  const isDisabled = isInDisabled || disabled || loaded === undefined;
  const labels = loaded?.labels ?? [];
  const matched = values.map((value) => matchLabel(value, labels));
  const isOutdated =
    !isDisabled && !isDefault && matched.some((label, index) => label !== values[index]);

  useEffect(() => {
    if (isOutdated) onChange(matched);
  });

  return {
    labels,
    matched,
    isDisabled,
    notes: <LabelNotes dim={dim} error={error} loaded={loaded} />,
  };
}

/**
 * A field that offers the labels of `dim` in the data record, filtered by what is typed, and
 * gives the picked label as the record holds it: 2030, not "2030".
 */
export function CoordinatePicker({
  id,
  value,
  onChange,
  placeholder,
  className,
  ...source
}: CoordinatePickerProps) {
  const { labels, matched, isDisabled, notes } = useMatchedLabels({
    ...source,
    values: [value],
    onChange: ([label]) => onChange(label),
  });
  const [label] = matched;

  return (
    <>
      <Combobox.Root<Label>
        disabled={isDisabled}
        itemToStringLabel={String}
        items={labels}
        onValueChange={(next) => onChange(next ?? undefined)}
        value={typeof label === "string" || typeof label === "number" ? label : null}
      >
        <Combobox.Input
          className={`${className} disabled:cursor-not-allowed disabled:opacity-50`}
          id={id}
          placeholder={placeholder}
        />
        <PickerPopup />
      </Combobox.Root>
      {notes}
    </>
  );
}

type CoordinateMultiPickerProps = Omit<MultiPickerProps, "options" | "onChange"> &
  Pick<CoordinatePickerProps, "dim" | "record"> &
  Pick<MatchedLabelsOptions, "isDefault" | "onChange">;

/** A field that offers the labels of `dim` in the data record, of which any number can be picked. */
export function CoordinateMultiPicker({
  dim,
  record,
  isDefault,
  ...field
}: CoordinateMultiPickerProps) {
  const { labels, matched, isDisabled, notes } = useMatchedLabels({
    dim,
    record,
    isDefault,
    disabled: field.disabled,
    values: field.value,
    onChange: field.onChange,
  });

  return (
    <>
      <MultiPicker {...field} disabled={isDisabled} options={labels} value={matched} />
      {notes}
    </>
  );
}
