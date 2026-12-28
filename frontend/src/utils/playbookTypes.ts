// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

// ── GET /v1/playbooks ───────────────────────────────────────────────────────

export type PlaybookStepSummary = {
  /** The step's id within its playbook; the key its settings are filed under in a run. */
  id: string;
  kind: "block" | "playbook";
  /** Block the step runs. null for a step that runs a nested playbook. */
  block: string | null;
};

export type PlaybookSummary = {
  /** The stem of the playbook's filename, e.g. "capacity-expansion": what POST /v1/runs takes. */
  id: string;
  /** The name to show people, e.g. "Long-term planning". */
  name: string;
  /** One sentence on what the playbook does. Empty when the playbook has none. */
  description: string;
  steps: PlaybookStepSummary[];
};

export type ListPlaybooksResponse = {
  items: PlaybookSummary[];
  total: number;
};

// ── GET /v1/playbooks/{id} ──────────────────────────────────────────────────

/** The subset of JSON Schema that Pydantic emits for a block's config. */
export type JsonSchemaType =
  | "string"
  | "integer"
  | "number"
  | "boolean"
  | "null"
  | "object"
  | "array";

/** A rule between settings. One that takes exactly one of several settings has `oneOf`. */
export type SettingsRule = {
  description?: string;
  oneOf?: { required?: string[] }[];
};

/** Pairs of settings, each with the setting that is its upper limit. */
export type SettingsComparisons = {
  "x-less-than"?: Record<string, string>;
  "x-at-most"?: Record<string, string>;
};

/** What of the data record a setting names: an existing property or label, or a new property. */
export type RecordMarker = { kind: "property" | "coordinate" | "creates"; dim: string };

export type JsonSchemaProperty = SettingsComparisons & {
  "x-record"?: RecordMarker;
  "x-enabled-by"?: string;
  /** Rules between settings, each with the message of a broken rule as `description`. */
  allOf?: SettingsRule[];
  type?: JsonSchemaType | JsonSchemaType[];
  /** e.g. `int | None` is [{ type: "integer" }, { type: "null" }]. */
  anyOf?: JsonSchemaProperty[];
  /** A reference into the block schema's `$defs`, e.g. "#/$defs/LinopyModelSchema". */
  $ref?: string;
  enum?: (string | number | boolean | null)[];
  const?: unknown;
  default?: unknown;
  /**
   * Display name, e.g. "N Hours", or "Clip `p_max_pu`" with an attribute name between
   * backticks. The config key is the property's key, e.g. `n_hours`.
   */
  title?: string;
  description?: string;
  minimum?: number;
  maximum?: number;
  exclusiveMinimum?: number;
  exclusiveMaximum?: number;
  items?: JsonSchemaProperty;
  properties?: Record<string, JsonSchemaProperty>;
  required?: string[];
};

/** A block schema's `$defs`: def name -> its schema. */
export type Defs = Record<string, JsonSchemaProperty>;

export type BlockConfigSchema = SettingsComparisons & {
  title?: string;
  type?: "object";
  properties?: Record<string, JsonSchemaProperty>;
  required?: string[];
  allOf?: SettingsRule[];
  $defs?: Defs;
};

type InputBase = {
  description: string | null;
  /** A run must give a required input: it has no default to fall back on. */
  required: boolean;
};

type NumberLimits = {
  /** An integer takes only whole numbers, its bounds included. */
  type: "number" | "integer";
  /** The least value a run may give, inclusive; null for no bound. */
  minimum: number | null;
  /** The greatest value a run may give, inclusive; null for no bound. */
  maximum: number | null;
};

/** What each entry of a list input is. */
export type ItemSpec =
  | { type: "string" | "boolean" }
  | NumberLimits
  | { type: "choice"; options: (string | number)[] }
  | { type: "coordinate"; dim: string };

/** An input of one value or a list of them, which a dict input can have as an entry. */
export type EntrySpec =
  | (InputBase & { type: "string"; default: string | null })
  | (InputBase & NumberLimits & { default: number | null })
  | (InputBase & { type: "boolean"; default: boolean | null })
  | (InputBase & {
      type: "choice";
      options: (string | number)[];
      default: string | number | null;
    })
  | (InputBase & {
      /** A label of the dimension `dim` of the run's data record, such as 2050 of `period`. */
      type: "coordinate";
      dim: string;
      default: string | number | null;
    })
  | (InputBase & { type: "list"; items: ItemSpec; default: unknown[] | null });

/** One input of a playbook: what a run may set, and what it gets when the run leaves it out. */
export type InputSpec =
  | EntrySpec
  | (InputBase & {
      /** Named entries, each with its own default: null in `default` for an entry without one. */
      type: "dict";
      properties: Record<string, EntrySpec>;
      default: Record<string, unknown>;
    });

/** The settings of one step: setting name -> value, as its block's schema declares them. */
export type StepSettings = Record<string, unknown>;

/**
 * The inputs read by each setting that a step sets through an expression, by the setting's path
 * joined with `.`, e.g. `{"optimize_config.solver_name": ["solver_name"]}`.
 */
export type ExpressionInputs = Record<string, string[]>;

export type BlockStepDoc = {
  id: string;
  /** An expression such as `${{ inputs.mode == 'overnight' }}`. Only the backend evaluates it. */
  if: string | null;
  block: string;
  /** Settings the playbook sets, as written: a value may be an expression. */
  with: StepSettings;
};

export type PlaybookStepDoc = {
  id: string;
  if: string | null;
  /** The backend writes a nested playbook out in place. */
  playbook: PlaybookDoc | string;
  /** The values of the nested playbook's inputs, as written. */
  with: Record<string, unknown>;
  inputs: "inherit" | null;
};

export type StepDoc = BlockStepDoc | PlaybookStepDoc;

/** A playbook as its author wrote it, with the settings the installation sets for every run. */
export type PlaybookDoc = {
  name: string;
  description?: string;
  initial_data?: { dims?: string[] };
  inputs: Record<string, InputSpec>;
  steps: StepDoc[];
};

export type PlaybookBlock = {
  /** The block's one-line description. */
  summary: string;
  config_schema: BlockConfigSchema;
};

export type PlaybookDetail = {
  /** The stem of the playbook's filename (see PlaybookSummary.id). */
  id: string;
  /** The name to show people, e.g. "Long-term planning". */
  name: string;
  /** One sentence on what the playbook does. Empty when the playbook has none. */
  description: string;
  /** The inputs a run takes, by name: the playbook's own and those its nested playbooks pass up. */
  inputs: Record<string, InputSpec>;
  doc: PlaybookDoc;
  /** Every block a step runs, by block name. */
  blocks: Record<string, PlaybookBlock>;
  /** The inputs that the expressions of each block step read, by step path. */
  expression_inputs: Record<string, ExpressionInputs>;
};

// ── POST /v1/playbooks/{id}/validate, and the playbook of POST /v1/runs ─────

/** The value of each input a run sets, by input name. One left out takes its default. */
export type RunInputs = Record<string, unknown>;

/**
 * The settings a run sets, by step path: the step's id after the ids of the nested playbook
 * steps that contain it, joined with `/`. For a top-level step that is its id.
 */
export type RunSettings = Record<string, StepSettings>;

export type ValidatePlaybookConfigRequest = {
  project_uuid: string;
  /** The revision that the inputs and settings are checked against. */
  data_record: { store_url: string; revision_uuid: string };
  inputs: RunInputs;
  settings: RunSettings;
};

export type PlaybookIssue = {
  /** The cause, as `<kind>.<name>`, e.g. "settings.required". It outlives a change of `message`. */
  code: string;
  kind: string;
  message: string;
  /** The path of the step it is about (see RunSettings); null for the playbook as a whole. */
  step_path: string | null;
  /** The input with the problem, e.g. ["expansion_mode"]. */
  input_path: string[] | null;
  /** Where in the step's settings the problem is, e.g. ["optimize_config", "horizon"]. */
  setting_path: (string | number)[] | null;
};

export type StepSelection = Record<string, string | number>;
export type StepSelections = Record<string, StepSelection>;

/** The property names a step can use, by dimension. */
export type AvailableProperties = Record<string, string[]>;

export type ValidatePlaybookConfigResponse = {
  valid: boolean;
  issues: PlaybookIssue[];
  /** The path of each step these inputs leave out. null when an input issue leaves no plan. */
  skipped_steps: string[] | null;
  /** The inputs that a run does not use. null when the playbook itself has an issue. */
  skipped_inputs: string[] | null;
  /** The settings each block step that runs receives. null when `skipped_steps` is null. */
  resolved_settings: RunSettings | null;
  /** What the settings that name a property can take, by step path. null like `resolved_settings`. */
  available_properties: Record<string, AvailableProperties> | null;
  /** The selection each step runs on. null when `skipped_steps` is null. */
  resolved_select: StepSelections | null;
};

// ── Drawer ──────────────────────────────────────────────────────────────────

export type NewRunDrawerProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
};
