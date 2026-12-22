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
import { IssueCount } from "./issue-count";
import { getIn, isObject, setIn, withKey } from "../../../utils/jsonObject";
import {
  blockedSettings,
  collectGroups,
  exclusiveGroups,
  groupLabel,
  humanize,
  isConstant,
  resolveSchema,
  seedDefaults,
  settingCondition,
  type SettingCondition,
} from "../../../utils/jsonSchema";
import { toSentence } from "../run-draft";
import type {
  ArrayFieldProps,
  FieldProps,
  FixedFieldProps,
  FormContext,
  GroupSectionProps,
  JsonFieldProps,
  ObjectFieldsProps,
  PlaybookConfigFormProps,
  ReadOnlyFieldProps,
} from "../../../utils/playbookFormTypes";

const inputClassName =
  "border-surface-600 bg-surface-900 text-surface-50 placeholder:text-surface-400 focus:border-accent-500 focus:ring-accent-500/20 disabled:border-surface-700 disabled:bg-surface-800 disabled:text-surface-300 h-8 w-full rounded border px-2 text-[13px] transition outline-none focus:ring-2 disabled:cursor-not-allowed";
const readOnlyClassName =
  "border-surface-700 bg-surface-800 text-surface-300 flex min-h-8 items-center rounded border px-2 py-1 text-[13px] break-all";
const labelClassName = "text-surface-100 text-[12px] font-semibold";
const noteClassName = "text-surface-400 text-[11px] leading-4";
const fieldGridClassName =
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
}: PlaybookConfigFormProps) {
  const context: FormContext = {
    defs: schema.$defs ?? {},
    idPrefix,
    errors,
    written,
    expressions,
    resolved,
    settings: applySettings(written, value),
  };
  const groups = collectGroups(schema.properties ?? {}, context.defs);
  const properties = schema.properties ?? {};

  if (Object.keys(properties).length === 0) {
    return <p className="text-surface-400 text-[12px]">This block has no settings to configure.</p>;
  }

  return (
    <div className="grid gap-4">
      <ObjectFields
        context={context}
        exclusive={exclusiveGroups(schema.allOf)}
        flat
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
  const enabled = isSetByExpression(context.expressions, path)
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

function ObjectFields({
  context: form,
  path,
  properties,
  required,
  exclusive,
  value,
  onChange,
  flat = false,
}: ObjectFieldsProps) {
  const entries = Object.entries(properties).filter(
    ([key, property]) =>
      !flat || isConstant(property) || resolveSchema(key, property, form.defs).kind !== "object",
  );

  if (entries.length === 0) {
    return flat ? null : (
      <p className="text-surface-400 text-[12px]">This block has no settings to configure.</p>
    );
  }

  const blocked = blockedSettings(exclusive, (key) => {
    const fieldPath = [...path, key];

    return getIn(
      isSetByExpression(form.expressions, fieldPath) ? form.resolved : form.settings,
      fieldPath,
    );
  });
  const context = { ...form, blocked, properties };

  return (
    <div className={fieldGridClassName}>
      {entries.map(([key, property]) => {
        const fieldPath = [...path, key];
        const id = `${context.idPrefix}.${fieldPath.join(".")}`;
        const written = writtenAt(context.written, fieldPath);

        if (written !== undefined) {
          const { label, description } = resolveSchema(key, property, context.defs);

          return (
            <FixedField
              description={description ?? undefined}
              errors={errorsAt(context, fieldPath)}
              id={id}
              key={key}
              label={label}
              note={describeOverride(context.expressions, fieldPath)}
              resolved={getIn(context.resolved, fieldPath)}
              written={written}
            />
          );
        }

        if (isConstant(property)) {
          return (
            <ReadOnlyField
              description={property.description}
              id={id}
              key={key}
              label={property.title ?? humanize(key)}
              value={formatValue(property.const)}
            />
          );
        }

        const resolved = resolveSchema(key, property, context.defs);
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
              resolved={resolved}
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

  return context.errors.filter((error) => error.path === at).map((error) => error.message);
}

function FieldErrors({ messages }: { messages: string[] }) {
  return messages.map((message) => (
    <p className="text-[11px] leading-4 text-red-300" key={message} role="alert">
      {withInlineCode(toSentence(message))}
    </p>
  ));
}

/** A value shown under its label that cannot be edited, with an optional note below it. */
export function ReadOnlyField({
  id,
  label,
  value,
  title,
  note,
  errors = [],
  description,
}: ReadOnlyFieldProps) {
  return (
    <div className="grid gap-1.5">
      <div className="flex items-center gap-1.5">
        <span className={labelClassName} id={id}>
          {withInlineCode(label)}
        </span>
        {description === undefined ? null : <InfoTooltip name={label} text={description} />}
      </div>
      <span aria-labelledby={id} className={readOnlyClassName} title={title}>
        {value}
      </span>
      {note === undefined ? null : <p className={noteClassName}>{note}</p>}
      <FieldErrors messages={errors} />
    </div>
  );
}

function FixedField({ id, label, written, resolved, note, errors, description }: FixedFieldProps) {
  return (
    <ReadOnlyField
      description={description}
      errors={errors}
      id={id}
      label={label}
      note={note}
      title={formatValue(written)}
      value={formatValue(resolved === undefined ? written : resolved)}
    />
  );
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

function Field({
  context,
  id,
  name,
  path,
  isRequired,
  isBlocked = false,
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
    ? [description, `None sets the value to null. ${resetHelp}`].filter(Boolean).join("\n\n")
    : description;
  const reason = blockedReason(context, name, label);
  // Clearing an input means "use the default", never null; null is the toggle's job.
  const cleared = undefined;
  const isNull = value === null;

  const heading = (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div className="flex min-w-0 items-center gap-1.5">
        <label className={`${labelClassName} cursor-pointer`} htmlFor={isNull ? `${id}.null` : id}>
          {withInlineCode(label)}
          <span className="text-surface-400 ml-1.5 text-[11px] font-normal">
            {nullable ? " optional" : isRequired && !resolved.hasDefault ? "required" : ""}
          </span>
        </label>
        {help === null ? null : <InfoTooltip name={label} text={help} />}
      </div>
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
              onChange={(event) => onChange(event.target.checked ? null : cleared)}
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

  if (kind === "enum") {
    return (
      <div className="grid gap-1.5">
        {heading}
        {isNull ? null : (
          <div className="relative">
            <select
              className={`${inputClassName} cursor-pointer appearance-none pr-7`}
              disabled={isBlocked}
              id={id}
              onChange={(event) =>
                onChange(
                  event.target.value === ""
                    ? cleared
                    : (schema.enum ?? []).find((option) => String(option) === event.target.value),
                )
              }
              value={
                typeof value === "string" || typeof value === "number" || typeof value === "boolean"
                  ? String(value)
                  : ""
              }
            >
              <option value="">{resolved.hasDefault ? `Default (${defaultText})` : "—"}</option>
              {(schema.enum ?? []).map((option) => (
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
        )}
        {footer}
      </div>
    );
  }

  if (kind === "integer" || kind === "number") {
    return (
      <div className="grid gap-1.5">
        {heading}
        {isNull ? null : (
          <input
            className={inputClassName}
            disabled={isBlocked}
            id={id}
            max={schema.maximum}
            min={schema.minimum}
            onChange={(event) =>
              onChange(event.target.value === "" ? cleared : Number(event.target.value))
            }
            placeholder={placeholder}
            step={kind === "integer" ? 1 : "any"}
            type="number"
            value={typeof value === "number" ? value : ""}
          />
        )}
        {footer}
      </div>
    );
  }

  if (kind === "string") {
    return (
      <div className="grid gap-1.5">
        {heading}
        {isNull ? null : (
          <input
            className={inputClassName}
            disabled={isBlocked}
            id={id}
            onChange={(event) => onChange(event.target.value === "" ? cleared : event.target.value)}
            placeholder={placeholder}
            type="text"
            value={typeof value === "string" ? value : ""}
          />
        )}
        {footer}
      </div>
    );
  }

  if (kind === "array") {
    return (
      <div className="grid gap-1.5">
        {heading}
        {isNull ? null : (
          <ArrayField
            id={id}
            item={resolveSchema(name, schema.items ?? {}, context.defs)}
            onChange={onChange}
            value={
              Array.isArray(value)
                ? value
                : ((resolved.defaultValue as unknown[] | undefined) ?? [])
            }
          />
        )}
        {footer}
      </div>
    );
  }

  return (
    <div className="grid gap-1.5">
      {heading}
      {isNull ? null : <JsonField cleared={cleared} id={id} onChange={onChange} value={value} />}
      {footer}
    </div>
  );
}

// A list of plain values: one input per item, with add and remove.
function ArrayField({ id, item, value, onChange }: ArrayFieldProps) {
  const isNumber = item.kind === "integer" || item.kind === "number";
  const empty = item.kind === "boolean" ? false : isNumber ? 0 : "";

  return (
    <div className="grid gap-2">
      {value.map((entry, index) => (
        <div className="flex items-center gap-2" key={index}>
          {item.kind === "boolean" ? (
            <input
              aria-label={`${plainText(item.label)} ${index + 1}`}
              checked={entry === true}
              id={index === 0 ? id : undefined}
              onChange={(event) =>
                onChange(value.map((current, i) => (i === index ? event.target.checked : current)))
              }
              type="checkbox"
            />
          ) : (
            <input
              aria-label={`${plainText(item.label)} ${index + 1}`}
              className={inputClassName}
              id={index === 0 ? id : undefined}
              onChange={(event) => {
                const raw = event.target.value;
                const next = isNumber ? Number(raw) : raw;
                onChange(value.map((current, i) => (i === index ? next : current)));
              }}
              step={item.kind === "integer" ? 1 : "any"}
              type={isNumber ? "number" : "text"}
              value={String(entry ?? "")}
            />
          )}
          <button
            aria-label={`Remove ${plainText(item.label)} ${index + 1}`}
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
        Add {withInlineCode(item.label)}
      </button>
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
        <span className="inline-flex min-w-0 items-center gap-1.5">
          {withInlineCode(label)}
          {resolved.description === null ? null : (
            <InfoTooltip name={label} text={resolved.description} />
          )}
        </span>
        <IssueCount className="ml-auto" count={errors.length} />
      </summary>
      <div className="border-surface-700 grid gap-4 border-t p-3">
        {written !== undefined && !isObject(written) ? (
          <FixedField
            errors={errors}
            id={id}
            label={label}
            note={describeOverride(context.expressions, path)}
            resolved={getIn(context.resolved, path)}
            written={written}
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
                  context={context}
                  exclusive={exclusiveGroups(resolved.schema.allOf)}
                  flat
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
function JsonField({ id, value, cleared, onChange }: JsonFieldProps) {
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
            onChange(cleared);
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
