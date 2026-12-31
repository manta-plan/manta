// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import type { ReactNode } from "react";
import { FormSelect } from "../../../components/form-select";
import { withKey } from "../../../utils/jsonObject";
import { humanize } from "../../../utils/jsonSchema";
import type { InputSpec, RunInputs } from "../../../utils/playbookTypes";
import { CoordinatePicker } from "../../playbook-config/coordinate-picker";
import { boundProblem } from "../../playbook-config/inputs";
import { formatValue } from "../../playbook-config/overrides";
import type { RecordHandle } from "../../project/lib/record-server/handle";
import { toSentence } from "../run-draft";

const labelClassName = "text-surface-400 text-[11px] font-medium";
const inputClassName =
  "border-surface-600 bg-surface-900 text-surface-50 placeholder:text-surface-400 focus:border-accent-500 h-8 w-full rounded border px-2 text-[13px] outline-none disabled:cursor-not-allowed disabled:opacity-50";

type PlaybookInputsFormProps = {
  /** The playbook's inputs, by name. */
  specs: Record<string, InputSpec>;
  value: RunInputs;
  onChange: (value: RunInputs) => void;
  /** The revision of the run's data record, whose labels a coordinate input offers; null while it is not known. */
  record: RecordHandle | null;
  /** Keeps element ids unique between the forms on a page. */
  idPrefix: string;
  /** The message of the issue with an input, by the input's name. */
  issues?: Record<string, string>;
  /** Why an input can't be set, by the input's name: its field is disabled and says so. */
  disabledReasons?: Record<string, string>;
  /** Lays the fields out: one column in a drawer, several in a card. */
  className?: string;
};

/**
 * A form with one field for each input of a playbook, of the kind its type asks for; nothing for
 * a playbook without inputs. An input with no value in `value` takes its default: a cleared field
 * removes the input.
 */
export function PlaybookInputsForm({
  specs,
  value,
  onChange,
  record,
  idPrefix,
  issues = {},
  disabledReasons = {},
  className = "grid gap-3",
}: PlaybookInputsFormProps) {
  if (Object.keys(specs).length === 0) {
    return null;
  }

  return (
    <div className={className}>
      {Object.entries(specs).map(([name, spec]) => (
        <InputField
          disabledReason={disabledReasons[name] ?? null}
          id={`${idPrefix}.${name}`}
          issue={issues[name] ?? boundProblem(spec, value[name])}
          key={name}
          name={name}
          onChange={(next) => onChange(withKey(value, name, next))}
          record={record}
          spec={spec}
          value={value[name]}
        />
      ))}
    </div>
  );
}

type InputFieldProps = {
  id: string;
  name: string;
  spec: InputSpec;
  value: unknown;
  /** undefined removes the input, so its default applies. */
  onChange: (value: unknown) => void;
  record: RecordHandle | null;
  issue: string | null;
  disabledReason: string | null;
};

function InputField({
  id,
  name,
  spec,
  value,
  onChange,
  record,
  issue,
  disabledReason,
}: InputFieldProps) {
  const label = humanize(name);
  const disabled = disabledReason !== null;
  const reasonId = `${id}-disabled-reason`;
  const describedBy = disabled ? reasonId : undefined;
  const placeholder = spec.default === null ? "" : formatValue(spec.default);
  const mark = spec.required ? <span className="ml-2 font-normal">required</span> : null;
  const footer = (
    <>
      {disabledReason === null ? null : (
        <p className="text-surface-300 text-[11px]" id={reasonId}>
          {disabledReason}
        </p>
      )}
      {spec.description === null ? null : (
        <p className="text-surface-400 text-[11px]">{spec.description}</p>
      )}
      {issue === null ? null : (
        <p className="text-danger-400 text-[11px]" role="alert">
          {toSentence(issue)}
        </p>
      )}
    </>
  );

  if (spec.type === "boolean") {
    return (
      <div className="flex min-w-0 flex-col gap-1">
        <div className="flex items-center gap-2">
          <input
            aria-describedby={describedBy}
            checked={typeof value === "boolean" ? value : spec.default === true}
            className="accent-primary size-3.5 shrink-0 cursor-pointer disabled:cursor-not-allowed disabled:opacity-50"
            disabled={disabled}
            id={id}
            onChange={(event) => onChange(event.target.checked)}
            type="checkbox"
          />
          <label className={`${labelClassName} cursor-pointer`} htmlFor={id}>
            {label}
            {mark}
          </label>
        </div>
        {footer}
      </div>
    );
  }

  let field: ReactNode;

  if (spec.type === "choice") {
    const chosen = value ?? spec.default;

    field = (
      <FormSelect
        ariaLabel={label}
        disabled={disabled}
        onValueChange={(next) => onChange(spec.options.find((option) => String(option) === next))}
        options={spec.options.map((option) => ({
          label: formatValue(option),
          value: String(option),
        }))}
        placeholder="Select a value"
        value={chosen === null || chosen === undefined ? null : String(chosen)}
      />
    );
  } else if (spec.type === "number" || spec.type === "integer") {
    field = (
      <input
        aria-describedby={describedBy}
        className={inputClassName}
        disabled={disabled}
        id={id}
        max={spec.maximum ?? undefined}
        min={spec.minimum ?? undefined}
        onChange={(event) =>
          onChange(event.target.value === "" ? undefined : Number(event.target.value))
        }
        placeholder={placeholder}
        step={spec.type === "integer" ? 1 : "any"}
        type="number"
        value={typeof value === "number" ? value : ""}
      />
    );
  } else if (spec.type === "coordinate") {
    field = (
      <CoordinatePicker
        className={inputClassName}
        describedBy={describedBy}
        dim={spec.dim}
        disabled={disabled}
        id={id}
        onChange={onChange}
        placeholder={placeholder}
        record={record}
        value={value}
      />
    );
  } else {
    field = (
      <input
        aria-describedby={describedBy}
        className={inputClassName}
        disabled={disabled}
        id={id}
        onChange={(event) => onChange(event.target.value === "" ? undefined : event.target.value)}
        placeholder={placeholder}
        type="text"
        value={typeof value === "string" ? value : ""}
      />
    );
  }

  return (
    <div className="flex min-w-0 flex-col gap-1">
      {spec.type === "choice" ? (
        <span className={labelClassName}>
          {label}
          {mark}
        </span>
      ) : (
        <label className={labelClassName} htmlFor={id}>
          {label}
          {mark}
        </label>
      )}
      {field}
      {footer}
    </div>
  );
}
