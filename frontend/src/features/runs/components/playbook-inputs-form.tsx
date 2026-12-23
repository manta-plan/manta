// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import type { ReactNode } from "react";
import { FormSelect } from "../../../components/form-select";
import { isObject, withKey } from "../../../utils/jsonObject";
import { describeLimits, humanize } from "../../../utils/jsonSchema";
import type { EntrySpec, InputSpec, ItemSpec, RunInputs } from "../../../utils/playbookTypes";
import { CoordinateMultiPicker, CoordinatePicker } from "../../playbook-config/coordinate-picker";
import { MultiPicker } from "../../playbook-config/multi-picker";
import { formatValue } from "../../playbook-config/overrides";
import type { RecordHandle } from "../../project/lib/record-server/handle";
import { joinParagraphs } from "../../../utils/text";
import { FieldErrors, inputClassName, LabelWithHelp, TextOrNumberInput } from "./field-parts";
import { ListField } from "./list-field";

const labelClassName = "text-surface-400 text-[11px] font-medium";

type PlaybookInputsFormProps = {
  /** The playbook's inputs, by name. */
  specs: Record<string, InputSpec>;
  value: RunInputs;
  onChange: (value: RunInputs) => void;
  /** The revision of the run's data record, whose labels a coordinate input offers; null while it is not known. */
  record: RecordHandle | null;
  /** Keeps element ids unique between the forms on a page. */
  idPrefix: string;
  /** The message of the issue with an input, by its name, or `name.entry` for an entry of a dict. */
  issues?: Map<string, string>;
  /** The inputs that a run does not use with these values, which have no field. */
  skipped?: string[];
  /** Lays the fields out: one column in a drawer, several in a card. */
  className?: string;
  /** Shows the description of an input, with its limits, in a tooltip and not under its field. */
  helpInTooltip?: boolean;
};

/**
 * A form with one field for each input of a playbook, of the kind its type asks for; nothing for
 * a playbook without inputs. A skipped input keeps its value in `value`. An input with no value in
 * `value` takes its default: a cleared field removes the input, but a list without items stays an
 * empty list.
 */
export function PlaybookInputsForm({
  specs,
  value,
  onChange,
  record,
  idPrefix,
  issues = new Map(),
  skipped = [],
  className = "grid gap-3",
  helpInTooltip = false,
}: PlaybookInputsFormProps) {
  const shown = Object.entries(specs).filter(([name]) => !skipped.includes(name));

  if (shown.length === 0) {
    return null;
  }

  return (
    <div className={className}>
      {shown.map(([name, spec]) => {
        const field = {
          helpInTooltip,
          id: `${idPrefix}.${name}`,
          issue: issues.get(name) ?? null,
          name,
          onChange: (next: unknown) => onChange(withKey(value, name, next)),
          record,
          value: value[name],
        };

        return spec.type === "dict" ? (
          <DictField
            {...field}
            className={className}
            issues={issuesBelow(issues, name)}
            key={name}
            spec={spec}
          />
        ) : (
          <InputField {...field} key={name} spec={spec} />
        );
      })}
    </div>
  );
}

/** The issues with the entries of the dict input `name`, by the entry's name. */
function issuesBelow(issues: Map<string, string>, name: string): Map<string, string> {
  const prefix = `${name}.`;

  return new Map(
    [...issues]
      .filter(([field]) => field.startsWith(prefix))
      .map(([field, message]) => [field.slice(prefix.length), message]),
  );
}

type InputFieldProps = {
  id: string;
  name: string;
  spec: EntrySpec;
  value: unknown;
  /** undefined removes the input, so its default applies. */
  onChange: (value: unknown) => void;
  record: RecordHandle | null;
  issue: string | null;
  helpInTooltip: boolean;
};

type DictFieldProps = Omit<InputFieldProps, "spec"> & {
  spec: Extract<InputSpec, { type: "dict" }>;
  issues: Map<string, string>;
  className: string;
};

/** The entries of a dict input, each with a field of its own, under the name of the input. */
function DictField({
  id,
  name,
  spec,
  value,
  onChange,
  record,
  issue,
  issues,
  helpInTooltip,
  className,
}: DictFieldProps) {
  const label = humanize(name);

  return (
    <fieldset className="border-surface-600/60 col-span-full min-w-0 rounded border px-3 pt-1 pb-3">
      <legend className="px-1">
        <LabelWithHelp help={helpInTooltip ? spec.description : null} name={label}>
          <span className={labelClassName}>{label}</span>
        </LabelWithHelp>
      </legend>
      {helpInTooltip || spec.description === null ? null : (
        <p className="text-surface-500 mb-2 text-[11px]">{spec.description}</p>
      )}
      <PlaybookInputsForm
        className={className}
        helpInTooltip={helpInTooltip}
        idPrefix={id}
        issues={issues}
        onChange={onChange}
        record={record}
        specs={spec.properties}
        value={isObject(value) ? value : {}}
      />
      <FieldErrors messages={issue === null ? [] : [issue]} />
    </fieldset>
  );
}

/** The description of an input and the least and greatest value it may have; null without any. */
function describeInput(name: string, spec: EntrySpec): string | null {
  const limited: ItemSpec = spec.type === "list" ? spec.items : spec;
  const limits =
    limited.type === "number" || limited.type === "integer"
      ? describeLimits(name, {
          minimum: limited.minimum ?? undefined,
          maximum: limited.maximum ?? undefined,
        })
      : null;

  return joinParagraphs(spec.description, limits);
}

type ListInputProps = {
  id: string;
  label: string;
  items: ItemSpec;
  value: unknown[];
  onChange: (value: unknown) => void;
  record: RecordHandle | null;
};

/** The field of a list: labels and options are picked from their list, other items typed. */
function ListInput({ items, record, ...field }: ListInputProps) {
  const picker = { ...field, className: inputClassName, placeholder: "Select values" };

  if (items.type === "coordinate") {
    return <CoordinateMultiPicker {...picker} dim={items.dim} record={record} />;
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

function InputField({
  id,
  name,
  spec,
  value,
  onChange,
  record,
  issue,
  helpInTooltip,
}: InputFieldProps) {
  const label = humanize(name);
  const placeholder = spec.default === null ? "" : formatValue(spec.default);
  const mark = spec.required ? <span className="ml-2 font-normal">required</span> : null;
  const help = helpInTooltip ? describeInput(name, spec) : null;
  const footer = (
    <>
      {helpInTooltip || spec.description === null ? null : (
        <p className="text-surface-500 text-[11px]">{spec.description}</p>
      )}
      <FieldErrors messages={issue === null ? [] : [issue]} />
    </>
  );

  if (spec.type === "boolean") {
    return (
      <div className="flex min-w-0 flex-col gap-1">
        <LabelWithHelp help={help} name={label}>
          <input
            checked={typeof value === "boolean" ? value : spec.default === true}
            className="accent-primary size-3.5 shrink-0 cursor-pointer"
            id={id}
            onChange={(event) => onChange(event.target.checked)}
            type="checkbox"
          />
          <label className={`${labelClassName} cursor-pointer`} htmlFor={id}>
            {label}
            {mark}
          </label>
        </LabelWithHelp>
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
        onValueChange={(next) => onChange(spec.options.find((option) => String(option) === next))}
        options={spec.options.map((option) => ({
          label: formatValue(option),
          value: String(option),
        }))}
        placeholder="Select a value"
        value={chosen === null || chosen === undefined ? null : String(chosen)}
      />
    );
  } else if (spec.type === "coordinate") {
    field = (
      <CoordinatePicker
        className={inputClassName}
        dim={spec.dim}
        id={id}
        onChange={onChange}
        placeholder={placeholder}
        record={record}
        value={value}
      />
    );
  } else if (spec.type === "list") {
    field = (
      <ListInput
        id={id}
        items={spec.items}
        label={label}
        onChange={onChange}
        record={record}
        value={Array.isArray(value) ? value : (spec.default ?? [])}
      />
    );
  } else {
    const bounds = spec.type === "string" ? {} : { min: spec.minimum, max: spec.maximum };

    field = (
      <TextOrNumberInput
        {...bounds}
        id={id}
        kind={spec.type}
        onChange={onChange}
        placeholder={placeholder}
        value={value}
      />
    );
  }

  return (
    <div className="flex min-w-0 flex-col gap-1">
      <LabelWithHelp help={help} name={label}>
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
      </LabelWithHelp>
      {field}
      {footer}
    </div>
  );
}
