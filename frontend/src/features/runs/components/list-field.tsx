// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { plainText, withInlineCode } from "../../../components/inline-code";
import type { ItemSpec } from "../../../utils/playbookTypes";
import { CoordinateMultiPicker } from "../../playbook-config/coordinate-picker";
import { MultiPicker } from "../../playbook-config/multi-picker";
import type { RecordHandle } from "../../project/lib/record-server/handle";
import { inputClassName } from "./field-parts";

type ListProps = {
  id: string;
  label: string;
  value: unknown[];
  onChange: (value: unknown[]) => void;
  disabled?: boolean;
};

type ListInputProps = Omit<ListProps, "value"> & {
  items: ItemSpec;
  value: unknown;
  /** The items that show while `value` is no list. */
  defaultValue: unknown[] | null | undefined;
  /** The revision whose labels a list of coordinates offers; null while it is not known. */
  record: RecordHandle | null;
};

/** The field of a list: labels and options are picked from their list, other items typed. */
export function ListInput({ items, record, value, defaultValue, ...props }: ListInputProps) {
  const isDefault = !Array.isArray(value);
  const field = { ...props, value: isDefault ? (defaultValue ?? []) : value };
  const picker = {
    ...field,
    className: inputClassName,
    label: plainText(field.label),
  };

  if (items.type === "coordinate") {
    return (
      <CoordinateMultiPicker {...picker} dim={items.dim} isDefault={isDefault} record={record} />
    );
  }

  if (items.type === "choice") {
    return <MultiPicker {...picker} options={items.options} />;
  }

  const bounds =
    items.type === "number" || items.type === "integer"
      ? { min: items.minimum, max: items.maximum }
      : {};

  return <ListField {...field} {...bounds} kind={items.type} />;
}

type ListFieldProps = ListProps & {
  kind: "string" | "number" | "integer" | "boolean";
  min?: number | null;
  max?: number | null;
};

/** A list of plain values: one input per item, with add and remove. */
function ListField({
  id,
  label,
  kind,
  value,
  onChange,
  min,
  max,
  disabled = false,
}: ListFieldProps) {
  const isNumber = kind === "integer" || kind === "number";
  const empty = kind === "boolean" ? false : isNumber ? (min ?? 0) : "";
  const replace = (index: number, next: unknown) =>
    onChange(value.map((current, i) => (i === index ? next : current)));

  return (
    <div className="grid gap-2">
      {value.map((entry, index) => (
        <div className="flex items-center gap-2" key={index}>
          {kind === "boolean" ? (
            <input
              aria-label={`${plainText(label)} ${index + 1}`}
              checked={entry === true}
              disabled={disabled}
              id={index === 0 ? id : undefined}
              onChange={(event) => replace(index, event.target.checked)}
              type="checkbox"
            />
          ) : (
            <input
              aria-label={`${plainText(label)} ${index + 1}`}
              className={`${inputClassName} disabled:cursor-not-allowed disabled:opacity-50`}
              disabled={disabled}
              id={index === 0 ? id : undefined}
              max={max ?? undefined}
              min={min ?? undefined}
              onChange={({ target }) =>
                replace(index, isNumber ? Number(target.value) : target.value)
              }
              step={kind === "integer" ? 1 : "any"}
              type={isNumber ? "number" : "text"}
              value={String(entry ?? "")}
            />
          )}
          <button
            aria-label={`Remove ${plainText(label)} ${index + 1}`}
            className="text-surface-400 hover:text-surface-50 shrink-0 text-[12px] disabled:pointer-events-none disabled:opacity-50"
            disabled={disabled}
            onClick={() => onChange(value.filter((_, i) => i !== index))}
            type="button"
          >
            Remove
          </button>
        </div>
      ))}
      <button
        className="text-accent-400 hover:text-accent-300 w-fit text-[12px] font-semibold disabled:pointer-events-none disabled:opacity-50"
        disabled={disabled}
        onClick={() => onChange([...value, empty])}
        type="button"
      >
        Add {withInlineCode(label)}
      </button>
    </div>
  );
}
