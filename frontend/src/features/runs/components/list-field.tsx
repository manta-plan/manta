// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { plainText, withInlineCode } from "../../../components/inline-code";
import { inputClassName } from "./field-parts";

type ListFieldProps = {
  id: string;
  label: string;
  kind: "string" | "number" | "integer" | "boolean";
  value: unknown[];
  onChange: (value: unknown[]) => void;
  min?: number | null;
  max?: number | null;
};

/** A list of plain values: one input per item, with add and remove. */
export function ListField({ id, label, kind, value, onChange, min, max }: ListFieldProps) {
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
              id={index === 0 ? id : undefined}
              onChange={(event) => replace(index, event.target.checked)}
              type="checkbox"
            />
          ) : (
            <input
              aria-label={`${plainText(label)} ${index + 1}`}
              className={inputClassName}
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
            className="text-surface-400 hover:text-surface-50 shrink-0 text-[12px]"
            onClick={() => onChange(value.filter((_, i) => i !== index))}
            type="button"
          >
            Remove
          </button>
        </div>
      ))}
      <button
        className="text-accent-400 hover:text-accent-300 w-fit text-[12px] font-semibold"
        onClick={() => onChange([...value, empty])}
        type="button"
      >
        Add {withInlineCode(label)}
      </button>
    </div>
  );
}
