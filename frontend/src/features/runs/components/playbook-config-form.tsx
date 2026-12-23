// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { type ReactNode, useEffect, useRef, useState } from "react";
import { LuChevronDown, LuChevronRight } from "react-icons/lu";
import { InfoTooltip } from "../../../components/info-tooltip";
import { plainText, withInlineCode } from "../../../components/inline-code";
import {
  applySettings,
  describeOverride,
  formatValue,
  isSetByExpression,
  writtenAt,
} from "../../playbook-config/overrides";
import type { Label } from "../../playbook-config/coordinate-labels";
import { CoordinatePicker } from "../../playbook-config/coordinate-picker";
import { chipClassName } from "../../playbook-config/multi-picker";
import { FieldErrors, inputClassName, LabelWithHelp, TextOrNumberInput } from "./field-parts";
import { IssueCount } from "./issue-count";
import { ListInput } from "./list-field";
import { getIn, isObject, setIn, withKey } from "../../../utils/jsonObject";
import {
  blockedSettings,
  collectGroups,
  describeLimits,
  exclusiveGroups,
  groupLabel,
  humanize,
  isConstant,
  resolveSchema,
  seedDefaults,
  settingCondition,
  type ResolvedSchema,
  type SettingCondition,
} from "../../../utils/jsonSchema";
import { joinParagraphs } from "../../../utils/text";
import type {
  FieldProps,
  FormContext,
  GroupSectionProps,
  JsonFieldProps,
  ListLook,
  ObjectFieldsProps,
  PlaybookConfigFormProps,
  ReadOnlyFieldProps,
} from "../../../utils/playbookFormTypes";
import type { ItemSpec, RecordMarker } from "../../../utils/playbookTypes";

const readOnlyClassName =
  "border-surface-700 bg-surface-800 text-surface-300 flex min-h-8 flex-wrap items-center gap-1 rounded border px-2 py-1 text-[13px] break-all";
const labelClassName = "text-surface-100 text-[12px] font-semibold";
const noteClassName = "text-surface-400 text-[11px] leading-4";
export const fieldGridClassName =
  "grid items-start gap-x-5 gap-y-4 @2xl:grid-cols-2 @6xl:grid-cols-3 [&>*]:min-w-0";

/**
 * Renders a form for one step's settings, from its block's JSON schema: what you
 * can edit, and with which kind of input, follows the properties the block declares.
 * A setting has three states: unset, null (only where the schema allows it) and a value; the
 * reset button returns a setting to unset, so the block's default applies. A setting that the
 * `with` of the step sets is shown and cannot be edited, whether written out or an expression.
 */
export function PlaybookConfigForm({
  schema,
  value,
  onChange,
  idPrefix,
  errors = [],
  written = {},
  expressions = {},
  resolved,
  available,
  record = null,
  selection = {},
}: PlaybookConfigFormProps) {
  const context: FormContext = {
    defs: schema.$defs ?? {},
    idPrefix,
    errors,
    written,
    expressions,
    resolved,
    settings: applySettings(written, value),
    available,
    record,
    selection,
  };
  const groups = collectGroups(schema.properties ?? {}, context.defs);
  const properties = schema.properties ?? {};

  if (Object.keys(properties).length === 0) {
    return <p className="text-surface-400 text-[12px]">This block has no settings to configure.</p>;
  }

  return (
    <div className="grid gap-4">
      <ObjectFields
        comparisons={schema}
        context={context}
        exclusive={exclusiveGroups(schema.allOf)}
        onChange={onChange}
        path={[]}
        properties={properties}
        required={schema.required ?? []}
        value={value}
      />
      {groups.map((group) => (
        <GroupSection
          context={context}
          group={group}
          key={group.path.join(".")}
          onChange={onChange}
          root={value}
        />
      ))}
    </div>
  );
}

/** Whether an expression of the playbook sets the value at `path`, and not the run. */
function followsExpression({ written, expressions }: FormContext, path: string[]): boolean {
  return writtenAt(written, path) !== undefined && isSetByExpression(expressions, path);
}

function ConditionalSetting({
  context,
  condition,
  children,
}: {
  context: FormContext;
  condition: SettingCondition | null;
  children: ReactNode;
}) {
  if (condition === null) {
    return children;
  }

  const { path, label, defaultOn } = condition;
  const value = getIn(context.settings, path);
  const enabled = followsExpression(context, path)
    ? getIn(context.resolved, path) === true
    : value === undefined
      ? defaultOn
      : value === true;

  return (
    <div className="grid gap-1">
      <fieldset className="min-w-0 disabled:opacity-50" disabled={!enabled}>
        {children}
      </fieldset>
      {enabled ? null : (
        <p className={noteClassName}>Available when {withInlineCode(label)} is on.</p>
      )}
    </div>
  );
}

/** The settings among `properties` that are not groups: each group has its own dropdown. */
function ObjectFields({
  context: form,
  path,
  properties,
  required,
  exclusive,
  comparisons,
  value,
  onChange,
}: ObjectFieldsProps) {
  const entries = Object.entries(properties).filter(
    ([key, property]) =>
      isConstant(property) || resolveSchema(key, property, form.defs).kind !== "object",
  );

  if (entries.length === 0) {
    return null;
  }

  const blocked = blockedSettings(exclusive, (key) => {
    const fieldPath = [...path, key];

    return getIn(followsExpression(form, fieldPath) ? form.resolved : form.settings, fieldPath);
  });
  const context = { ...form, blocked, properties };

  return (
    <div className={fieldGridClassName}>
      {entries.map(([key, property]) => {
        const fieldPath = [...path, key];
        const id = `${context.idPrefix}.${fieldPath.join(".")}`;
        const written = writtenAt(context.written, fieldPath);
        const resolved = resolveSchema(key, property, context.defs);
        const limits = describeLimits(key, resolved.schema, comparisons, properties);
        const description = joinParagraphs(resolved.description, limits);

        if (written !== undefined) {
          return (
            <ReadOnlyField
              description={description}
              errors={errorsAt(context, fieldPath)}
              id={id}
              key={key}
              label={resolved.label}
              list={listLook(context, key, resolved)}
              lockedBy={describeOverride(context.expressions, fieldPath)}
              title={formatValue(written)}
              value={fixedValue(context, fieldPath, written)}
            />
          );
        }

        if (isConstant(property)) {
          return (
            <ReadOnlyField
              description={resolved.description}
              id={id}
              key={key}
              label={resolved.label}
              value={property.const}
            />
          );
        }

        return (
          <ConditionalSetting
            condition={settingCondition(resolved, properties, context.defs, fieldPath)}
            context={context}
            key={key}
          >
            <Field
              context={context}
              id={id}
              isBlocked={blocked.has(key)}
              isRequired={required.includes(key)}
              name={key}
              onChange={(next) => onChange(withKey(value, key, next))}
              path={fieldPath}
              resolved={{ ...resolved, description }}
              value={value[key]}
            />
          </ConditionalSetting>
        );
      })}
    </div>
  );
}

/** The messages of the issues with the setting at `path`. */
function errorsAt(context: FormContext, path: string[]): string[] {
  const at = path.join("/");

  const messages = context.errors
    .filter((error) => error.path === at)
    .map((error) => error.message);

  return [...new Set(messages)];
}

/** A value that cannot be edited, laid out as the field that would edit it. */
function ReadOnlyValue({
  labelId,
  value,
  list,
  title,
}: Pick<ReadOnlyFieldProps, "value" | "list" | "title"> & { labelId: string }) {
  const items = list !== undefined && Array.isArray(value) ? value : null;

  if (items !== null && list === "rows" && items.length > 0) {
    return (
      <div aria-labelledby={labelId} className="grid gap-2" role="group" title={title}>
        {items.map((item, index) => (
          <span className={readOnlyClassName} key={index}>
            {formatValue(item)}
          </span>
        ))}
      </div>
    );
  }

  return (
    <span aria-labelledby={labelId} className={readOnlyClassName} title={title}>
      {items === null
        ? value === null
          ? "None"
          : formatValue(value)
        : items.map((item, index) => (
            <span className={chipClassName} key={index}>
              {formatValue(item)}
            </span>
          ))}
    </span>
  );
}

/**
 * A value shown with its label that cannot be edited, with a lock that gives the reason. A list
 * without items is an empty field.
 */
export function ReadOnlyField({
  id,
  label,
  value,
  list,
  title,
  lockedBy,
  errors = [],
  description = null,
}: ReadOnlyFieldProps) {
  const isBoolean = typeof value === "boolean";

  return (
    <div className="grid gap-1.5">
      <div className="flex items-center gap-x-1.5">
        {isBoolean ? (
          <input
            aria-labelledby={id}
            checked={value}
            className="accent-primary mr-1.5 size-3.5 shrink-0 cursor-not-allowed"
            disabled
            readOnly
            title={title}
            type="checkbox"
          />
        ) : null}
        <LabelWithHelp help={description} name={label}>
          <span className={labelClassName} id={id}>
            {withInlineCode(label)}
          </span>
          {lockedBy === undefined ? null : <InfoTooltip icon="lock" name={label} text={lockedBy} />}
        </LabelWithHelp>
      </div>
      {isBoolean ? null : <ReadOnlyValue labelId={id} list={list} title={title} value={value} />}
      <FieldErrors messages={errors} />
    </div>
  );
}

/** What an expression that sets a setting evaluates to, or `written` while no check gave it. */
function fixedValue({ resolved }: FormContext, path: string[], written: unknown): unknown {
  const value = getIn(resolved, path);

  return value === undefined ? written : value;
}

function blockedReason(context: FieldProps["context"], name: string, label: string) {
  const blocker = context.blocked.get(name);
  if (blocker === undefined) {
    return null;
  }

  const other = context.properties[blocker]?.title ?? humanize(blocker);
  return context.written[blocker] === undefined
    ? `Reset ${other} to use ${label}.`
    : `Unavailable while ${other} is set.`;
}

/**
 * The properties that a setting marked with `marker` can name; undefined if it names no property,
 * or while no check gave them.
 */
function propertyNames(
  { available }: FormContext,
  marker: RecordMarker | undefined,
): string[] | undefined {
  return marker?.kind === "property" ? available?.[marker.dim] : undefined;
}

/** What each item of a list setting is: names in the data record are picked, others typed. */
function itemSpec(context: FormContext, { kind, schema }: ResolvedSchema): ItemSpec {
  const marker = schema["x-record"];
  const names = propertyNames(context, marker);

  if (marker?.kind === "coordinate") {
    return { type: "coordinate", dim: marker.dim };
  }

  if (names !== undefined) {
    return { type: "choice", options: names };
  }

  switch (kind) {
    case "enum":
      return { type: "choice", options: schema.enum as Label[] };
    case "integer":
    case "number":
      return { type: kind, minimum: schema.minimum ?? null, maximum: schema.maximum ?? null };
    case "string":
    case "boolean":
      return { type: kind };
    default:
      throw new Error(`A list of ${kind} items has no field.`);
  }
}

/** How the field of a setting shows the items of a list; undefined for a setting of another kind. */
function listLook(
  context: FormContext,
  name: string,
  { kind, schema }: ResolvedSchema,
): ListLook | undefined {
  if (kind !== "array") {
    return undefined;
  }

  const { type } = itemSpec(context, resolveSchema(name, schema.items ?? {}, context.defs));
  return type === "coordinate" || type === "choice" ? "pills" : "rows";
}

/** Why a setting that refers to `marker` has nothing to name on a step with a selection. */
function selectedReason(
  { selection }: FormContext,
  marker: RecordMarker | undefined,
): string | null {
  return marker !== undefined && Object.hasOwn(selection, marker.dim)
    ? `Unavailable because this step runs on ${marker.dim} ${selection[marker.dim]} only.`
    : null;
}

function Field({
  context,
  id,
  name,
  path,
  isRequired,
  isBlocked: isExcluded = false,
  resolved,
  value,
  onChange,
}: FieldProps) {
  const { kind, schema, nullable, label, description } = resolved;
  const defaultText = !resolved.hasDefault
    ? ""
    : resolved.defaultValue === null
      ? "None"
      : formatValue(resolved.defaultValue);
  const placeholder = resolved.defaultValue === null ? "Default (None)" : defaultText;
  const reset = nullable && resolved.hasDefault ? "Reset to default" : "Reset";
  const resetHelp = resolved.hasDefault
    ? `Reset restores the block default (${defaultText}).`
    : "Reset removes the setting.";
  const help = nullable
    ? joinParagraphs(description, `None sets the value to null. ${resetHelp}`)
    : description;
  const marker = schema["x-record"];
  const selected = selectedReason(context, marker ?? schema.items?.["x-record"]);
  const reason = blockedReason(context, name, label) ?? selected;
  const isBlocked = isExcluded || selected !== null;
  const isNull = value === null;

  const heading = (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <LabelWithHelp help={help} name={label}>
        <label className={`${labelClassName} cursor-pointer`} htmlFor={isNull ? `${id}.null` : id}>
          {withInlineCode(label)}
          <span className="text-surface-400 ml-1.5 text-[11px] font-normal">
            {nullable ? " optional" : isRequired && !resolved.hasDefault ? "required" : ""}
          </span>
        </label>
      </LabelWithHelp>
      <div className="flex items-center gap-3">
        {nullable ? (
          <label
            className="text-surface-200 flex cursor-pointer items-center gap-1 text-[11px]"
            htmlFor={`${id}.null`}
          >
            <input
              aria-label={`None for ${plainText(label)}`}
              checked={isNull}
              className="accent-primary size-3.5 cursor-pointer"
              disabled={isBlocked}
              id={`${id}.null`}
              onChange={(event) => onChange(event.target.checked ? null : undefined)}
              type="checkbox"
            />
            None
          </label>
        ) : null}
        {value !== undefined ? (
          <button
            aria-label={`${reset} for ${plainText(label)}`}
            className="text-accent-400 hover:text-accent-300 text-[11px] font-medium hover:underline"
            onClick={() => onChange(undefined)}
            type="button"
          >
            {reset}
          </button>
        ) : null}
      </div>
    </div>
  );
  const footer = (
    <>
      {reason !== null ? (
        <p className="text-surface-200 text-[11px] leading-4">{withInlineCode(reason)}</p>
      ) : null}
      <FieldErrors messages={errorsAt(context, path)} />
    </>
  );

  if (kind === "boolean") {
    return (
      <div className="grid gap-1.5">
        {/* The checkbox sits left of its label, which toggles it too (htmlFor). */}
        <div className="flex items-center justify-start gap-x-3">
          {isNull ? null : (
            <input
              checked={typeof value === "boolean" ? value : resolved.defaultValue === true}
              className="accent-primary size-3.5 shrink-0 cursor-pointer disabled:cursor-not-allowed"
              disabled={isBlocked}
              id={id}
              onChange={(event) => onChange(event.target.checked)}
              type="checkbox"
            />
          )}
          <div className="min-w-0 flex-1">{heading}</div>
        </div>
        {footer}
      </div>
    );
  }

  let control: ReactNode;

  const names = propertyNames(context, marker);
  const isUnknownName = typeof value === "string" && names?.includes(value) === false;
  const options =
    kind === "enum" ? (schema.enum ?? []) : isUnknownName ? [value, ...(names ?? [])] : names;

  if (marker?.kind === "coordinate") {
    control = (
      <CoordinatePicker
        className={inputClassName}
        dim={marker.dim}
        disabled={isBlocked}
        id={id}
        onChange={onChange}
        placeholder={placeholder}
        record={context.record}
        value={value}
      />
    );
  } else if (options !== undefined) {
    control = (
      <div className="relative">
        <select
          className={`${inputClassName} cursor-pointer appearance-none pr-7`}
          disabled={isBlocked}
          id={id}
          onChange={(event) =>
            onChange(
              event.target.value === ""
                ? undefined
                : options.find((option) => String(option) === event.target.value),
            )
          }
          value={
            typeof value === "string" || typeof value === "number" || typeof value === "boolean"
              ? String(value)
              : ""
          }
        >
          <option value="">{resolved.hasDefault ? `Default (${defaultText})` : "—"}</option>
          {options.map((option) => (
            <option key={String(option)} value={String(option)}>
              {formatValue(option)}
            </option>
          ))}
        </select>
        <LuChevronDown
          aria-hidden="true"
          className="text-surface-400 pointer-events-none absolute top-1/2 right-2 -translate-y-1/2"
          size={13}
        />
      </div>
    );
  } else if (kind === "integer" || kind === "number" || kind === "string") {
    control = (
      <TextOrNumberInput
        disabled={isBlocked}
        id={id}
        kind={kind}
        max={schema.maximum}
        min={schema.minimum}
        onChange={onChange}
        placeholder={placeholder}
        value={value}
      />
    );
  } else if (kind === "array") {
    control = (
      <ListInput
        disabled={isBlocked}
        id={id}
        items={itemSpec(context, resolveSchema(name, schema.items ?? {}, context.defs))}
        label={label}
        onChange={onChange}
        record={context.record}
        value={
          Array.isArray(value) ? value : ((resolved.defaultValue as unknown[] | undefined) ?? [])
        }
      />
    );
  } else {
    control = <JsonField id={id} onChange={onChange} value={value} />;
  }

  return (
    <div className="grid gap-1.5">
      {heading}
      {isNull ? null : control}
      {footer}
    </div>
  );
}

// One dropdown per schema def, with its nested groups inside it. A nullable group has an
// on/off switch: off sends null, on seeds the group from its own defaults. A group that the
// playbook sets cannot be switched, and one it sets to a value that is no mapping is shown
// as that value.
function GroupSection({ context, group, root, onChange }: GroupSectionProps) {
  const { resolved, path, properties, required, children } = group;
  const id = `${context.idPrefix}.${path.join(".")}`;
  const label = groupLabel(resolved);
  const value = getIn(root, path);
  const isEnabled = isObject(getIn(context.settings, path));
  const { nullable } = resolved;
  const written = writtenAt(context.written, path);
  const errors = context.errors
    .filter((error) => error.path.startsWith(`${path.join("/")}/`))
    .map((error) => error.message);
  const setValue = (next: unknown) => onChange(setIn(root, path, next));

  const section = (
    <details
      className="border-surface-700 bg-surface-900/40 rounded-lg border"
      open={isEnabled && !nullable}
    >
      <summary className="text-surface-50 hover:bg-surface-700/40 focus-visible:outline-accent-400 flex cursor-pointer list-none items-center gap-2 rounded-lg px-3 py-2.5 text-[13px] font-semibold focus-visible:outline-2 [&::-webkit-details-marker]:hidden">
        <LuChevronRight
          aria-hidden="true"
          className="text-surface-400 shrink-0 transition-transform [details[open]>summary>&]:rotate-90"
          size={14}
        />
        <LabelWithHelp help={resolved.description} name={label}>
          {withInlineCode(label)}
        </LabelWithHelp>
        <IssueCount className="ml-auto" count={errors.length} />
      </summary>
      <div className="border-surface-700 grid gap-4 border-t p-3">
        {written !== undefined && !isObject(written) ? (
          <ReadOnlyField
            errors={errors}
            id={id}
            label={label}
            lockedBy={describeOverride(context.expressions, path)}
            title={formatValue(written)}
            value={fixedValue(context, path, written)}
          />
        ) : (
          <>
            {nullable && (group.condition === null || written === undefined) ? (
              <label
                className="text-surface-100 flex w-fit cursor-pointer items-center gap-2 text-[12px] font-medium"
                htmlFor={`${id}.enabled`}
              >
                <input
                  checked={isEnabled}
                  className="accent-primary size-3.5"
                  disabled={written !== undefined}
                  id={`${id}.enabled`}
                  onChange={(event) =>
                    setValue(event.target.checked ? seedDefaults(properties, context.defs) : null)
                  }
                  type="checkbox"
                />
                Enable {withInlineCode(label)}
              </label>
            ) : null}
            {isEnabled || !nullable ? (
              <>
                <ObjectFields
                  comparisons={resolved.schema}
                  context={context}
                  exclusive={exclusiveGroups(resolved.schema.allOf)}
                  onChange={setValue}
                  path={path}
                  properties={properties}
                  required={required}
                  value={isObject(value) ? value : {}}
                />
                {children.map((child) => (
                  <GroupSection
                    context={context}
                    group={child}
                    key={child.key}
                    onChange={onChange}
                    root={root}
                  />
                ))}
              </>
            ) : null}
          </>
        )}
      </div>
    </details>
  );

  return (
    <ConditionalSetting condition={group.condition} context={context}>
      {section}
    </ConditionalSetting>
  );
}

// Free-form settings are typed as JSON; only a parsable value is passed on, so a
// half-typed one never reaches the config.
function JsonField({ id, value, onChange }: JsonFieldProps) {
  const external = value === undefined || value === null ? "" : JSON.stringify(value);
  const [text, setText] = useState(external);
  const [isInvalid, setIsInvalid] = useState(false);
  // What this field last passed on, so only a change from outside (a reset) replaces the
  // text, never the user's own typing.
  const lastSent = useRef(external);

  useEffect(() => {
    if (external !== lastSent.current) {
      lastSent.current = external;
      setText(external);
      setIsInvalid(false);
    }
  }, [external]);

  return (
    <div className="grid gap-1">
      <input
        aria-invalid={isInvalid}
        className={`${inputClassName} font-mono`}
        id={id}
        onChange={(event) => {
          const nextText = event.target.value;
          setText(nextText);

          if (nextText.trim() === "") {
            setIsInvalid(false);
            lastSent.current = "";
            onChange(undefined);
            return;
          }

          try {
            const parsed = JSON.parse(nextText);
            lastSent.current = JSON.stringify(parsed);
            onChange(parsed);
            setIsInvalid(false);
          } catch {
            setIsInvalid(true);
          }
        }}
        placeholder="JSON, e.g. [1, 2]"
        type="text"
        value={text}
      />
      {isInvalid ? <p className="text-[11px] text-red-300">Not valid JSON yet.</p> : null}
    </div>
  );
}
