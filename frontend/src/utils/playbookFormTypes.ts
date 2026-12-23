// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import type { FieldError } from "../features/playbook-config/issues";
import type { RecordHandle } from "../features/project/lib/record-server/handle";
import type { ResolvedSchema, SchemaGroup } from "./jsonSchema";
import type {
  AvailableProperties,
  BlockConfigSchema,
  Defs,
  ExpressionInputs,
  JsonSchemaProperty,
  SettingsComparisons,
  StepSelection,
} from "./playbookTypes";

export type JsonObject = Record<string, unknown>;

/** What every field needs to know about the step it belongs to. */
export type FormContext = {
  defs: Defs;
  idPrefix: string;
  errors: FieldError[];
  /** The `with` of the step, as written: a value may be an expression. */
  written: JsonObject;
  /** The inputs read by each setting that `written` sets through an expression. */
  expressions: ExpressionInputs;
  /**
   * The settings the step receives as the backend's check resolved them: block defaults and
   * `with`, expressions evaluated. undefined while no check gave it.
   */
  resolved: JsonObject | undefined;
  /** The settings the step receives: the form's value merged into `written`. */
  settings: JsonObject;
  /** The names a setting that names a property can take; undefined while no check gave them. */
  available: AvailableProperties | undefined;
  /** The revision whose labels a setting that names a label offers; null while it is not known. */
  record: RecordHandle | null;
  /** The label of each dimension that the step runs on alone, so its data has no such dimension. */
  selection: StepSelection;
};

export type PlaybookConfigFormProps = {
  schema: BlockConfigSchema;
  value: JsonObject;
  onChange: (value: JsonObject) => void;
  /** Keeps element ids unique between steps. */
  idPrefix: string;
  errors?: FieldError[];
  written?: JsonObject;
  expressions?: ExpressionInputs;
  resolved?: JsonObject;
  available?: AvailableProperties;
  record?: RecordHandle | null;
  selection?: StepSelection;
};

export type ObjectFieldsProps = {
  context: FormContext;
  path: string[];
  properties: Record<string, JsonSchemaProperty>;
  required: string[];
  /** Groups of these settings of which exactly one may be set. */
  exclusive: string[][];
  /** The rules that make one of these settings the limit of another. */
  comparisons: SettingsComparisons;
  value: JsonObject;
  onChange: (value: JsonObject) => void;
};

export type ListLook = "pills" | "rows";

export type ReadOnlyFieldProps = {
  id: string;
  label: string;
  value: unknown;
  /** How the field of a list shows its items: picked ones as pills, typed ones in a row each. */
  list?: ListLook;
  title?: string;
  /** Why the value cannot be edited, shown in a tooltip on a lock beside the label. */
  lockedBy?: string;
  errors?: string[];
  /** Help text for the setting, shown in a tooltip beside the label. */
  description?: string | null;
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
  onChange: (value: unknown) => void;
};
