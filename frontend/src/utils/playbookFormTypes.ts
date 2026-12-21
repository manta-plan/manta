// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import type { FieldError } from "../features/playbook-config/validation";
import type { ResolvedSchema, SchemaGroup } from "./jsonSchema";
import type { BlockConfigSchema, Defs, JsonSchemaProperty } from "./playbookTypes";

export type JsonObject = Record<string, unknown>;

/** What every field needs to know about the step it belongs to. */
export type FormContext = {
  defs: Defs;
  idPrefix: string;
  /** The step's settings in the playbook's default settings, to spot edits. */
  defaults: JsonObject;
  errors: FieldError[];
  /** Groups of top-level settings of which exactly one may be set. */
  exclusive: string[][];
  /** The `with` of the step, as written: a value may be an expression. */
  written: JsonObject;
  /**
   * The settings the step receives as the backend's check resolved them: block defaults, the
   * playbook's default settings and `with`, expressions evaluated. undefined while no check
   * gave it.
   */
  resolved: JsonObject | undefined;
  /** The settings the step receives: the form's value merged into `written`. */
  settings: JsonObject;
  /** The run has started, so its inputs can no longer change. */
  started: boolean;
};

export type PlaybookConfigFormProps = {
  schema: BlockConfigSchema;
  value: JsonObject;
  onChange: (value: JsonObject) => void;
  /** Keeps element ids unique between steps. */
  idPrefix: string;
  defaults?: JsonObject;
  errors?: FieldError[];
  exclusive?: string[][];
  written?: JsonObject;
  resolved?: JsonObject;
  /** The run has started, so its inputs can no longer change. */
  started?: boolean;
};

export type ObjectFieldsProps = {
  context: FormContext;
  path: string[];
  properties: Record<string, JsonSchemaProperty>;
  required: string[];
  value: JsonObject;
  onChange: (value: JsonObject) => void;
  /** Leave out nested groups: each is rendered as its own dropdown. */
  flat?: boolean;
};

export type ReadOnlyFieldProps = {
  id: string;
  label: string;
  value: string;
  title?: string;
  note?: string;
  /** Help text for the setting, shown in a tooltip beside the label. */
  description?: string;
};

export type FixedFieldProps = {
  id: string;
  label: string;
  /** The value that `with` sets, as written. */
  written: unknown;
  /** What the expression evaluates to; undefined while no check gave it. */
  resolved: unknown;
  /** The run has started, so its inputs can no longer change. */
  started: boolean;
  /** Help text for the setting, shown in a tooltip beside the label. */
  description?: string;
};

export type FieldProps = {
  context: FormContext & {
    blocked: Map<string, string>;
    properties: Record<string, JsonSchemaProperty>;
  };
  id: string;
  name: string;
  path: string[];
  isRequired: boolean;
  resolved: ResolvedSchema;
  value: unknown;
  /** Another setting it excludes is set: reset that one first. */
  isBlocked?: boolean;
  /** undefined removes the setting, so the block's default applies. */
  onChange: (value: unknown) => void;
};

export type ArrayFieldProps = {
  id: string;
  item: ResolvedSchema;
  value: unknown[];
  onChange: (value: unknown) => void;
};

export type GroupSectionProps = {
  context: FormContext;
  group: SchemaGroup;
  root: JsonObject;
  /** Receives the whole settings of the step, with this group changed. */
  onChange: (root: JsonObject) => void;
};

export type JsonFieldProps = {
  id: string;
  value: unknown;
  cleared: undefined;
  onChange: (value: unknown) => void;
};
