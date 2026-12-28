// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { type ReactNode, useContext } from "react";
import { InfoTooltip } from "../../../components/info-tooltip";
import { withInlineCode } from "../../../components/inline-code";
import { toSentence } from "../../../utils/text";
import { DisabledContext } from "../../playbook-config/disabled-context";

export const inputClassName =
  "border-surface-600 bg-surface-900 text-surface-50 placeholder:text-surface-400 focus:border-accent-500 focus:ring-accent-500/20 disabled:border-surface-700 disabled:bg-surface-800 disabled:text-surface-300 h-8 w-full rounded border px-2 text-[13px] transition outline-none focus:ring-2 disabled:cursor-not-allowed";

/** A label, with `help` in a tooltip beside it when there is any. */
export function LabelWithHelp({
  name,
  help,
  children,
}: {
  /** What the tooltip is about, for a screen reader. */
  name: string;
  help: string | null;
  children: ReactNode;
}) {
  return (
    <span className="inline-flex min-w-0 items-center gap-1.5">
      {children}
      {help === null ? null : <InfoTooltip name={name} text={help} />}
    </span>
  );
}

/** A fieldset that, when `disabled`, disables every field in it, the pickers included. */
export function Fieldset({
  disabled,
  className,
  children,
}: {
  disabled: boolean;
  className: string;
  children: ReactNode;
}) {
  const isInDisabled = useContext(DisabledContext);

  return (
    <fieldset className={className} disabled={disabled}>
      <DisabledContext value={isInDisabled || disabled}>{children}</DisabledContext>
    </fieldset>
  );
}

/** The messages of the issues with a field, under it. */
export function FieldErrors({ messages }: { messages: string[] }) {
  return messages.map((message) => (
    <p className="text-[11px] leading-4 text-red-300" key={message} role="alert">
      {withInlineCode(toSentence(message))}
    </p>
  ));
}

type TextOrNumberInputProps = {
  id: string;
  kind: "string" | "number" | "integer";
  value: unknown;
  /** undefined when the field is cleared, so the default applies. */
  onChange: (value: string | number | undefined) => void;
  placeholder: string;
  min?: number | null;
  max?: number | null;
  disabled?: boolean;
};

/** A field for a text or a number; it is empty for a value of another type. */
export function TextOrNumberInput({
  id,
  kind,
  value,
  onChange,
  placeholder,
  min,
  max,
  disabled,
}: TextOrNumberInputProps) {
  const type = kind === "string" ? "text" : "number";
  const isShown = type === "text" ? typeof value === "string" : typeof value === "number";
  // A number stays a number: given "1", React replaces a half-typed "1.0" with it.
  const shown = isShown ? (value as string | number) : "";

  return (
    <input
      className={inputClassName}
      disabled={disabled}
      id={id}
      max={max ?? undefined}
      min={min ?? undefined}
      onChange={({ target }) =>
        onChange(
          target.value === "" ? undefined : type === "number" ? Number(target.value) : target.value,
        )
      }
      placeholder={placeholder}
      step={type === "text" ? undefined : kind === "integer" ? 1 : "any"}
      type={type}
      value={shown}
    />
  );
}
