// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { Segmented } from "../../../components/segmented";
import { useId, useRef, useState, type ReactNode } from "react";
import { Menu } from "@base-ui/react/menu";
import { Tooltip } from "@base-ui/react/tooltip";
import type { IconType } from "react-icons";
import {
  LuChartArea,
  LuChartColumn,
  LuChartColumnStacked,
  LuChartLine,
  LuCheck,
  LuChevronDown,
  LuHash,
  LuLock,
  LuGrid3X3,
  LuTrendingDown,
  LuChartNoAxesColumn,
  LuAudioWaveform,
  LuMap,
  LuPlay,
  LuPlus,
  LuTable2,
  LuTriangleAlert,
  LuWorkflow,
  LuX,
} from "react-icons/lu";
import {
  AGGREGATE_LABELS,
  PLACEHOLDERS,
  PLACEHOLDER_COLUMNS,
  RESOLUTION_LABELS,
  defaultQuery,
  isPlaceholderCondition,
  querySql,
  readElementSql,
  tablePlaceholders,
  type Aggregate,
  type CustomQuery,
  type Placeholder,
  type QueryCondition,
} from "../lib/custom-query";
import { useColumnValues, useResultCatalogue } from "../lib/use-result-data";
import { useShownResult } from "../lib/use-shown-result";
import { useInspectFilters } from "../lib/inspect-filters";
import { useElementItem } from "../lib/element-set-context";
import { effectiveAggregate } from "../lib/element-sql";
import type { CustomChart, CustomElementState } from "../lib/element-sets";
import { useHasMapRegions } from "../lib/map-availability";
import { FormSelect } from "../../../components/form-select";
import { TableRegistryDialog } from "./table-registry";
import { availableOptions } from "../lib/chart-options";

// The custom element's editor: a builder for the common shapes, and a SQL
// editor for the same query. The builder writes the SQL as it goes; SQL
// the builder can read switches back to it, and other SQL can be discarded.

const CHARTS: { id: CustomChart; label: string; icon: IconType }[] = [
  { id: "bar", label: "Bar", icon: LuChartColumn },
  { id: "stacked-bar", label: "Stacked bar", icon: LuChartColumnStacked },
  { id: "line", label: "Line", icon: LuChartLine },
  { id: "area", label: "Stacked area", icon: LuChartArea },
  { id: "table", label: "Table", icon: LuTable2 },
  { id: "number", label: "Single number", icon: LuHash },
  { id: "map", label: "Bus map", icon: LuMap },
  { id: "heatmap", label: "Heat map", icon: LuGrid3X3 },
  { id: "duration", label: "Duration curve", icon: LuTrendingDown },
  { id: "merit-order", label: "Merit order", icon: LuChartNoAxesColumn },
  { id: "violin", label: "Violin plot", icon: LuAudioWaveform },
  { id: "sankey", label: "Sankey diagram", icon: LuWorkflow },
];

const PLACEHOLDER_LABELS: Record<Placeholder, string> = {
  period: "Period filter",
  buses: "Bus filter",
  carriers: "Carrier filter",
  bus_carriers: "Sector filter",
  time_range: "Time filter",
  week: "Week filter",
  month: "Month filter",
  countries: "Country filter",
};

type SortValue = "none" | "value-desc" | "value-asc" | "label-asc" | "label-desc";
const SORT_OPTIONS: { value: SortValue; label: string }[] = [
  { value: "none", label: "Table order" },
  { value: "value-desc", label: "Value, high to low" },
  { value: "value-asc", label: "Value, low to high" },
  { value: "label-asc", label: "Label, A to Z" },
  { value: "label-desc", label: "Label, Z to A" },
];

const NONE = "__none__";

const NO_MAP = "this record has no bus regions to draw";
const inputClassName =
  "h-8 w-full rounded border border-surface-600 bg-surface-900 px-2 text-[13px] text-surface-50 outline-none placeholder:text-surface-500 focus-visible:border-accent-500";

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1">
      <div className="text-surface-400 text-[10px] font-medium tracking-wide uppercase">
        {label}
      </div>
      {children}
    </div>
  );
}

function IconToggle({
  icon: Icon,
  label,
  active,
  onClick,
  unavailable,
}: {
  icon: IconType;
  label: string;
  active: boolean;
  onClick: () => void;
  /** Why it can't be picked, greying it out. */ unavailable?: string;
}) {
  return (
    <Tooltip.Root>
      <Tooltip.Trigger
        render={
          <button
            type="button"
            onClick={unavailable ? undefined : onClick}
            aria-pressed={active}
            aria-label={label}
            aria-disabled={unavailable ? true : undefined}
            className={`flex h-7 flex-1 items-center justify-center rounded outline-none ${active ? "bg-accent-600 text-white" : unavailable ? "text-surface-300 cursor-not-allowed opacity-40" : "text-surface-300 hover:bg-surface-700 hover:text-surface-50"}`}
          />
        }
      >
        <Icon size={14} />
      </Tooltip.Trigger>
      <Tooltip.Portal>
        <Tooltip.Positioner sideOffset={8}>
          <Tooltip.Popup className="border-surface-600 bg-surface-950 text-surface-100 rounded border px-2 py-1 text-[11px] shadow-lg">
            {unavailable ? `${label}: ${unavailable}` : label}
          </Tooltip.Popup>
        </Tooltip.Positioner>
      </Tooltip.Portal>
    </Tooltip.Root>
  );
}

// Picks the labels a literal condition keeps.
function ValuesMenu({
  values,
  options,
  onChange,
}: {
  values: string[];
  options: string[];
  onChange: (values: string[]) => void;
}) {
  const summary =
    values.length === 0
      ? "Pick values"
      : values.length <= 2
        ? values.join(", ")
        : `${values.length} values`;
  return (
    <Menu.Root>
      <Menu.Trigger className="border-surface-600 bg-surface-900 text-surface-100 focus-visible:border-accent-500 flex h-8 min-w-0 flex-1 items-center gap-1 rounded border px-2 text-left text-[12px] outline-none">
        <span
          className={`min-w-0 flex-1 truncate ${values.length === 0 ? "text-surface-500" : ""}`}
        >
          {summary}
        </span>
        <LuChevronDown size={13} className="text-surface-400 shrink-0" />
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Positioner className="z-50 outline-none" sideOffset={4} align="start">
          <Menu.Popup className="border-surface-600 bg-surface-800 text-surface-100 max-h-72 min-w-48 overflow-y-auto rounded-md border py-1 text-[12px] shadow-2xl shadow-black/50 outline-none">
            {options.map((option) => (
              <Menu.CheckboxItem
                key={option}
                checked={values.includes(option)}
                onCheckedChange={(checked) =>
                  onChange(
                    checked ? [...values, option] : values.filter((value) => value !== option),
                  )
                }
                closeOnClick={false}
                className="data-[highlighted]:bg-surface-700 flex cursor-pointer items-center gap-2 px-3 py-1.5 outline-none"
              >
                <span className="border-surface-500 flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-sm border">
                  <Menu.CheckboxItemIndicator>
                    <LuCheck size={11} />
                  </Menu.CheckboxItemIndicator>
                </span>
                <span className="min-w-0 flex-1 truncate">{option}</span>
              </Menu.CheckboxItem>
            ))}
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  );
}

function sortValue(query: CustomQuery): SortValue {
  return query.orderBy ? (`${query.orderBy.by}-${query.orderBy.direction}` as SortValue) : "none";
}

// A condition's values: the record's buses, else the column's labels in the shown result, read when first needed.
function ConditionValues({
  queryName,
  column,
  allBuses,
  values,
  onChange,
}: {
  queryName: string;
  column: string;
  allBuses: string[];
  values: string[];
  onChange: (values: string[]) => void;
}) {
  const selectedRun = useShownResult();
  const labels = useColumnValues(queryName, column === "bus" ? null : column, selectedRun.id);
  return (
    <ValuesMenu
      values={values}
      options={column === "bus" ? allBuses : (labels ?? values)}
      onChange={onChange}
    />
  );
}

function Builder({
  state,
  onQueryChange,
  onChartChange,
}: {
  state: CustomElementState;
  onQueryChange: (query: CustomQuery, chart?: CustomChart) => void;
  onChartChange: (chart: CustomChart) => void;
}) {
  const hasMap = useHasMapRegions();
  const { allBuses } = useInspectFilters();
  const { tables } = useResultCatalogue();
  const { query } = state;
  // A saved query may name a table this result doesn't have; the element says so, and the builder offers the others.
  const table = tables.find((item) => item.name === query.table) ?? tables[0];
  const [x = null, series = null] = query.groupBy;
  // Prices of several bus carriers averaged together mean little, unless they're split by carrier.
  const pickedCarriers = query.where.flatMap((condition) =>
    !isPlaceholderCondition(condition) && condition.column === "carrier" ? [condition.values] : [],
  );
  const mixedPriceCarriers =
    table.kind === "price" &&
    table.columns.includes("carrier") &&
    !query.groupBy.includes("carrier") &&
    !pickedCarriers.some((values) => values.length === 1);
  const update = (patch: Partial<CustomQuery>) => onQueryChange({ ...query, ...patch });
  const columnOptions = table.columns.map((column) => ({
    value: column,
    label: column,
  }));
  const placeholders = tablePlaceholders(table);
  const literalConditions = query.where
    .map((condition, index) => ({ condition, index }))
    .filter(({ condition }) => !isPlaceholderCondition(condition)) as {
    condition: { column: string; values: string[] };
    index: number;
  }[];
  const literalColumns = table.columns.filter((column) => column !== "snapshot");

  const setGroupBy = (nextX: string | null, nextSeries: string | null) =>
    update({
      groupBy: [nextX, nextX ? nextSeries : null].filter(
        (column): column is string => column !== null,
      ),
    });
  const setWhere = (where: QueryCondition[]) => update({ where });
  const togglePlaceholder = (placeholder: Placeholder, on: boolean) =>
    setWhere(
      on
        ? [...query.where, { column: PLACEHOLDER_COLUMNS[placeholder], placeholder }]
        : query.where.filter(
            (condition) =>
              !(isPlaceholderCondition(condition) && condition.placeholder === placeholder),
          ),
    );

  // Some charts fix the query's shape: a number has no axis, a map has buses.
  const pickChart = (chart: CustomChart) => {
    if (chart === "number")
      onQueryChange({ ...query, groupBy: [], orderBy: null, limit: null }, chart);
    else if (chart === "map") onQueryChange({ ...query, groupBy: ["bus"] }, chart);
    else if (chart === "sankey") onQueryChange({ ...query, groupBy: ["source", "target"] }, chart);
    else if (!x)
      onQueryChange(
        {
          ...query,
          groupBy: [
            table.columns.find(
              (column) => column !== "snapshot" && column !== "bus" && column !== "period",
            ) ?? table.columns[0],
          ],
        },
        chart,
      );
    else onChartChange(chart);
  };

  return (
    <div className="flex flex-col gap-3">
      <Field label="Data">
        <FormSelect
          value={table.name}
          onValueChange={(name) => {
            // A new table starts over from its defaults, keeping the chart's shape.
            const nextTable = tables.find((item) => item.name === name);
            if (!nextTable) return;
            const next = defaultQuery(nextTable);
            const hasBus = nextTable.columns.includes("bus");
            if (state.chart === "map" && hasBus) onQueryChange({ ...next, groupBy: ["bus"] });
            else if (state.chart === "number") onQueryChange({ ...next, groupBy: [] });
            else if (state.chart === "sankey" && nextTable.columns.includes("source"))
              onQueryChange({ ...next, groupBy: ["source", "target"] });
            else
              onQueryChange(
                next,
                state.chart === "map" || state.chart === "sankey" ? "bar" : undefined,
              );
          }}
          options={tables.map((item) => ({
            value: item.name,
            label: `${item.label} [${item.unit}]`,
          }))}
          ariaLabel="Data"
        />
        <div className="text-surface-500 text-[11px] leading-4">
          {table.description}{" "}
          <span className="text-surface-400">
            Computed table <code className="font-mono">{table.name}</code>; its SQL is in the Table
            registry.
          </span>
        </div>
      </Field>
      <Field label="Chart type">
        <div className="border-surface-600 bg-surface-900 flex items-center gap-0.5 rounded border p-0.5">
          {CHARTS.map((chart) => (
            <IconToggle
              key={chart.id}
              icon={chart.icon}
              label={chart.label}
              active={state.chart === chart.id}
              onClick={() => pickChart(chart.id)}
              unavailable={chart.id === "map" && !hasMap ? NO_MAP : undefined}
            />
          ))}
        </div>
      </Field>
      <Field label="Value">
        <FormSelect
          value={effectiveAggregate(table.kind, query.aggregate)}
          onValueChange={(aggregate) => update({ aggregate: aggregate as Aggregate })}
          // A rate or a price doesn't sum over time; it averages (a rate still adds up over places).
          options={Object.entries(AGGREGATE_LABELS)
            .filter(
              ([value]) => !(value === "sum" && (table.kind === "power" || table.kind === "price")),
            )
            .map(([value, label]) => ({
              value,
              label: `${label} of ${table.valueLabel.toLowerCase()}`,
            }))}
          ariaLabel="Aggregate"
        />
        {table.kind === "power" && (
          <div className="text-surface-500 text-[11px] leading-4">
            Power adds up over places at each snapshot, then averages over time.
          </div>
        )}
      </Field>
      {mixedPriceCarriers && (
        <div className="border-warn-500/40 bg-warn-500/10 text-surface-200 flex gap-1.5 rounded border px-2 py-1.5 text-[11px] leading-4">
          <LuTriangleAlert size={12} className="text-warn-500 mt-0.5 shrink-0" />
          This averages AC and H2 bus prices together. Pick one carrier under “Only include”.
        </div>
      )}
      <div className="grid grid-cols-2 gap-2">
        <Field label="X axis">
          <FormSelect
            value={x ?? NONE}
            onValueChange={(value) =>
              setGroupBy(value === NONE ? null : value, value === series ? null : series)
            }
            options={[{ value: NONE, label: "None" }, ...columnOptions]}
            disabled={state.chart === "number" || state.chart === "map" || state.chart === "sankey"}
            ariaLabel="X axis"
          />
        </Field>
        <Field label="Split by">
          <FormSelect
            value={series ?? NONE}
            onValueChange={(value) => setGroupBy(x, value === NONE ? null : value)}
            options={[
              { value: NONE, label: "None" },
              ...columnOptions.filter((option) => option.value !== x),
            ]}
            disabled={!x || state.chart === "map" || state.chart === "sankey"}
            ariaLabel="Split by"
          />
        </Field>
      </div>
      {placeholders.length > 0 && (
        <Field label="Follows the page's">
          <div className="flex flex-col gap-1">
            {placeholders.map((placeholder) => (
              <label
                key={placeholder}
                className="text-surface-200 flex items-center gap-2 text-[12px]"
              >
                <input
                  type="checkbox"
                  checked={query.where.some(
                    (condition) =>
                      isPlaceholderCondition(condition) && condition.placeholder === placeholder,
                  )}
                  onChange={(event) => togglePlaceholder(placeholder, event.target.checked)}
                  className="accent-accent-500"
                />
                {PLACEHOLDER_LABELS[placeholder]}
                <code className="text-surface-500 ml-auto font-mono text-[10px]">{`{{${placeholder}}}`}</code>
              </label>
            ))}
          </div>
        </Field>
      )}
      <Field label="Only include">
        <div className="flex flex-col gap-1.5">
          {literalConditions.map(({ condition, index }) => (
            <div key={index} className="flex items-center gap-1.5">
              <div className="w-24 shrink-0">
                <FormSelect
                  value={condition.column}
                  onValueChange={(column) =>
                    setWhere(
                      query.where.map((item, itemIndex) =>
                        itemIndex === index ? { column, values: [] } : item,
                      ),
                    )
                  }
                  options={literalColumns.map((column) => ({
                    value: column,
                    label: column,
                  }))}
                  ariaLabel="Condition column"
                />
              </div>
              <ConditionValues
                queryName={table.name}
                column={condition.column}
                allBuses={allBuses}
                values={condition.values}
                onChange={(values) =>
                  setWhere(
                    query.where.map((item, itemIndex) =>
                      itemIndex === index ? { column: condition.column, values } : item,
                    ),
                  )
                }
              />
              <button
                type="button"
                onClick={() => setWhere(query.where.filter((_, itemIndex) => itemIndex !== index))}
                aria-label="Remove condition"
                className="text-surface-400 hover:bg-surface-700 hover:text-surface-50 flex h-6 w-6 shrink-0 items-center justify-center rounded outline-none"
              >
                <LuX size={13} />
              </button>
            </div>
          ))}
          <button
            type="button"
            onClick={() =>
              setWhere([
                ...query.where,
                {
                  column: literalColumns[literalColumns.length - 1],
                  values: [],
                },
              ])
            }
            className="text-surface-300 hover:bg-surface-700 hover:text-surface-50 flex h-7 items-center gap-1 self-start rounded px-1.5 text-[12px] outline-none"
          >
            <LuPlus size={13} />
            Add condition
          </button>
        </div>
      </Field>
      <div className="grid grid-cols-[1fr_5rem] gap-2">
        <Field label="Sort">
          <FormSelect
            value={sortValue(query)}
            onValueChange={(value) => {
              const [by, direction] = value.split("-") as ["value" | "label", "asc" | "desc"];
              update({ orderBy: value === "none" ? null : { by, direction } });
            }}
            options={SORT_OPTIONS}
            disabled={!x}
            ariaLabel="Sort"
          />
        </Field>
        <Field label="Top">
          <input
            type="number"
            min={1}
            value={query.limit ?? ""}
            placeholder="All"
            disabled={!x}
            onChange={(event) =>
              update({
                limit:
                  event.target.value === ""
                    ? null
                    : Math.max(1, Math.round(Number(event.target.value))),
              })
            }
            className={`${inputClassName} disabled:opacity-50`}
            aria-label="Keep the first N labels"
          />
        </Field>
      </div>
    </div>
  );
}

function SqlEditor({
  state,
  draft,
  onDraftChange,
  onRun,
  readOnly = false,
}: {
  state: CustomElementState;
  /** The text in the editor, run or not. */
  draft: string;
  onDraftChange: (draft: string) => void;
  onRun: (sql: string, query: CustomQuery) => void;
  readOnly?: boolean;
}) {
  const { tables } = useResultCatalogue();
  const [error, setError] = useState<string | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const isChanged = draft !== state.sql;

  const changeDraft = (next: string) => {
    setError(null);
    onDraftChange(next);
  };
  const run = () => {
    const parsed = readElementSql(draft, state.query, tables);
    if (!parsed.ok) return setError(parsed.error);
    setError(null);
    onRun(draft, parsed.query);
  };

  const insert = (text: string) => {
    const textarea = textareaRef.current;
    if (!textarea) return changeDraft(draft + text);
    const { selectionStart, selectionEnd } = textarea;
    changeDraft(draft.slice(0, selectionStart) + text + draft.slice(selectionEnd));
    requestAnimationFrame(() => {
      textarea.focus();
      textarea.setSelectionRange(selectionStart + text.length, selectionStart + text.length);
    });
  };

  return (
    <div className="flex flex-col gap-2">
      {!readOnly && <TableRegistryDialog />}
      {readOnly ? (
        // Plain text, so it can be selected and copied (a disabled textarea can't).
        <pre className="border-surface-600 bg-surface-950 text-surface-200 max-h-80 overflow-auto rounded border p-2 font-mono text-[12px] leading-5 whitespace-pre-wrap select-text">
          {state.sql}
        </pre>
      ) : (
        <textarea
          ref={textareaRef}
          value={draft}
          onChange={(event) => changeDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
              event.preventDefault();
              run();
            }
          }}
          spellCheck={false}
          rows={10}
          aria-label="SQL query"
          className="border-surface-600 bg-surface-950 text-surface-100 focus-visible:border-accent-500 w-full resize-y rounded border p-2 font-mono text-[12px] leading-5 outline-none"
        />
      )}
      <div className={`flex items-center gap-2 ${readOnly ? "hidden" : ""}`}>
        <button
          type="button"
          onClick={run}
          className={`flex h-7 items-center gap-1.5 rounded px-2.5 text-[12px] font-medium outline-none ${isChanged ? "bg-accent-600 hover:bg-accent-500 text-white" : "border-surface-600 text-surface-200 hover:bg-surface-700 border"}`}
        >
          <LuPlay size={12} />
          Run
        </button>
        <span className="text-surface-500 text-[11px]">⌘↵</span>
        {isChanged && <span className="text-surface-400 ml-auto text-[11px]">Not run yet</span>}
      </div>
      {error && (
        <div className="border-danger-500/50 bg-danger-500/10 text-danger-400 rounded border px-2 py-1.5 text-[11px] leading-4">
          {error}
        </div>
      )}
      <Field label="Page filters">
        <div className="flex flex-wrap gap-1">
          {PLACEHOLDERS.map((placeholder) => (
            <button
              key={placeholder}
              type="button"
              onClick={() => insert(`{{${placeholder}}}`)}
              title={`Insert: ${PLACEHOLDER_COLUMNS[placeholder]} IN {{${placeholder}}} follows the page's ${PLACEHOLDER_COLUMNS[placeholder]} filter`}
              className="border-surface-600 text-surface-300 hover:border-accent-500 hover:text-surface-50 rounded border px-1.5 py-0.5 font-mono text-[11px] outline-none"
            >
              {`{{${placeholder}}}`}
            </button>
          ))}
        </div>
        <div className="text-surface-500 text-[11px] leading-4">
          <code className="font-mono">bus IN {"{{buses}}"}</code> keeps the page's buses, or all of
          them with no bus filter.
        </div>
      </Field>
      <details className="text-surface-400 text-[11px]">
        <summary className="hover:text-surface-200 cursor-pointer text-[10px] font-medium tracking-wide uppercase outline-none">
          Tables
        </summary>
        <div className="mt-1.5 flex flex-col gap-1.5">
          {tables.map((table) => (
            <div key={table.name}>
              <button
                type="button"
                onClick={() => insert(table.name)}
                className="text-surface-200 hover:text-accent-400 font-mono outline-none"
              >
                {table.name}
              </button>
              <span className="text-surface-500"> · {table.unit}</span>
              <div className="text-surface-500 font-mono text-[10px]">
                {[...table.columns, "value"].join(", ")}
              </div>
            </div>
          ))}
        </div>
      </details>
      <div className="text-surface-500 text-[11px] leading-4">
        One aggregate of value from a computed table, grouped by up to two columns. It runs on the
        datarecord session against the result shown.
      </div>
    </div>
  );
}

/** The extras the chart draws over its query, and the resolution of a snapshot axis. */
function ChartOptionsField({
  state,
  onChange,
}: {
  state: CustomElementState;
  onChange: (patch: Partial<CustomElementState>) => void;
}) {
  const choices = availableOptions(state.chart, state.query);
  const hasResolution = state.chart === "line" && state.query.groupBy[0] === "snapshot";
  if (choices.length === 0 && !hasResolution) return null;
  return (
    <Field label="Chart options">
      <div className="mb-3 flex flex-col gap-1.5">
        {hasResolution && (
          <Segmented
            kind="radio"
            equal
            ariaLabel="Resolution"
            value={state.query.resolution ?? "snapshot"}
            onChange={(value) => {
              const { resolution: _unused, ...rest } = state.query;
              onChange({ query: value === "snapshot" ? rest : { ...rest, resolution: value } });
            }}
            options={(["snapshot", "day", "week"] as const).map((value) => ({
              value,
              label: RESOLUTION_LABELS[value],
            }))}
          />
        )}
        {choices.map(({ key, label }) => (
          <label key={key} className="text-surface-200 flex items-center gap-2 text-[12px]">
            <input
              type="checkbox"
              checked={state.options?.[key] === true}
              onChange={(event) =>
                onChange({
                  options: { ...state.options, [key]: event.target.checked || undefined },
                })
              }
              className="accent-accent-500"
            />
            {label}
          </label>
        ))}
      </div>
    </Field>
  );
}

export function CustomElementEditor({
  state,
  onChange,
  onClose,
  readOnly = false,
}: {
  state: CustomElementState;
  onChange: (patch: Partial<CustomElementState>) => void;
  onClose: () => void;
  readOnly?: boolean;
}) {
  const elementItem = useElementItem();
  const hasMap = useHasMapRegions();
  const { tables } = useResultCatalogue();
  const [modeError, setModeError] = useState<string | null>(null);
  // SQL typed but not run yet; null when there is none.
  const [draft, setDraft] = useState<string | null>(null);
  const sql = draft ?? state.sql;
  const tabId = useId();
  // Every builder change rewrites the SQL, so the SQL tab opens on what's drawn.
  const changeQuery = (query: CustomQuery, chart?: CustomChart) =>
    onChange({ query, sql: querySql(query), ...(chart ? { chart } : {}) });

  const changeDraft = (next: string | null) => {
    setModeError(null);
    setDraft(next);
  };
  const openBuilder = (query: CustomQuery) => {
    changeDraft(null);
    onChange({ mode: "builder", query, sql: querySql(query) });
  };
  const switchMode = (mode: CustomElementState["mode"]) => {
    if (mode === state.mode) return;
    if (mode === "sql") {
      changeDraft(null);
      return onChange({ mode });
    }
    // Back to the builder only with SQL it can read; it then takes over the SQL.
    const parsed = readElementSql(sql, state.query, tables);
    if (!parsed.ok) return setModeError(`The builder can't read this SQL: ${parsed.error}`);
    openBuilder(parsed.query);
  };
  const discardSql = () => {
    openBuilder(state.query);
    // The button that had the focus goes away with the error.
    document.getElementById(`${tabId}-builder`)?.focus();
  };

  return (
    <aside className="border-surface-700 mr-3 flex w-80 shrink-0 flex-col border-r pt-2 pr-3">
      <div className="flex shrink-0 items-center gap-2 pb-2">
        <Segmented
          kind="tabs"
          equal
          ariaLabel="Editor"
          idPrefix={tabId}
          value={state.mode}
          onChange={switchMode}
          options={[
            { value: "builder", label: "Builder" },
            { value: "sql", label: "SQL" },
          ]}
          className="flex-1"
        />
        <button
          type="button"
          onClick={onClose}
          aria-label="Close editor"
          className="text-surface-400 hover:bg-surface-700 hover:text-surface-50 flex h-6 w-6 items-center justify-center rounded outline-none"
        >
          <LuX size={14} />
        </button>
      </div>
      {modeError && state.mode === "sql" && (
        <div
          role="alert"
          className="border-danger-500/50 bg-danger-500/10 text-danger-400 mb-2 flex flex-col items-start gap-1.5 rounded border px-2 py-1.5 text-[11px] leading-4"
        >
          {modeError}
          <button
            type="button"
            onClick={discardSql}
            className="border-surface-600 text-surface-100 hover:bg-surface-700 focus-visible:border-accent-500 rounded border px-1.5 py-0.5 text-[11px] font-medium outline-none"
          >
            Discard SQL edits and go back
          </button>
        </div>
      )}
      {readOnly && (
        <div className="border-surface-600 bg-surface-800 text-surface-300 mb-2 flex items-center gap-2 rounded border px-2 py-1.5 text-[11px] leading-4">
          <LuLock size={12} className="text-surface-400 shrink-0" />
          <span className="min-w-0 flex-1">Built-in chart: how it's built, read-only.</span>
          {elementItem?.onEditCopy && (
            <button
              type="button"
              onClick={elementItem.onEditCopy}
              className="border-surface-600 text-surface-100 hover:bg-surface-700 focus-visible:border-accent-500 shrink-0 rounded border px-1.5 py-0.5 text-[11px] font-medium outline-none"
            >
              Edit a copy
            </button>
          )}
        </div>
      )}
      {/* Read-only: every control is disabled, but the SQL can still be selected and copied. */}
      <fieldset
        disabled={readOnly}
        className="min-h-0 min-w-0 flex-1 overflow-y-auto overscroll-contain border-0 p-0 pr-1 pb-2"
      >
        <div className="mb-3 flex flex-col gap-2">
          <Field label="Title">
            <input
              aria-label="Title"
              value={state.title}
              onChange={(event) => onChange({ title: event.target.value })}
              placeholder="From the query"
              className={inputClassName}
            />
          </Field>
          <Field label="Subtitle">
            <input
              aria-label="Subtitle"
              value={state.subtitle}
              onChange={(event) => onChange({ subtitle: event.target.value })}
              placeholder="From the query"
              className={inputClassName}
            />
          </Field>
        </div>
        {state.mode === "builder" ? (
          <Builder
            state={state}
            onQueryChange={changeQuery}
            onChartChange={(chart) => onChange({ chart })}
          />
        ) : (
          <>
            <Field label="Chart type">
              <div className="border-surface-600 bg-surface-900 mb-3 flex items-center gap-0.5 rounded border p-0.5">
                {CHARTS.map((chart) => (
                  <IconToggle
                    key={chart.id}
                    icon={chart.icon}
                    label={chart.label}
                    active={state.chart === chart.id}
                    onClick={() => onChange({ chart: chart.id })}
                    unavailable={chart.id === "map" && !hasMap ? NO_MAP : undefined}
                  />
                ))}
              </div>
            </Field>
            <SqlEditor
              state={state}
              draft={sql}
              onDraftChange={changeDraft}
              readOnly={readOnly}
              onRun={(sql, query) => {
                changeDraft(null);
                onChange({ sql, query });
              }}
            />
          </>
        )}
        <ChartOptionsField state={state} onChange={onChange} />
      </fieldset>
    </aside>
  );
}
