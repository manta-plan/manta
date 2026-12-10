// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import type { ReactNode } from "react";
import clsx from "clsx";
import { LuListFilter } from "react-icons/lu";
import { FormSelect } from "../../../components/form-select";
import { Segmented } from "../../../components/segmented";
import { itemHeight } from "../lib/dashboard-layout";
import {
  CARRIER_GROUPS,
  FILTER_CONTROL_LABELS,
  controlAvailable,
  dimensionField,
  filterDimensions,
  fittingControl,
  listSelection,
  useInspectFilters,
  type FilterControl,
  type FieldTotal,
  type FilterDimension,
  type FilterSelection,
} from "../lib/inspect-filters";
import { dimensionDescription, dimensionPlural } from "../lib/dimension-labels";
import { fieldTotals, elementsUsing } from "../lib/tab-filters";
import { fieldValues } from "../../level/snapshots";
import { useCountries, useResultCatalogue } from "../lib/use-result-data";
import { useElementItem } from "../lib/element-set-context";
import type { FilterItem, ElementSetItem } from "../lib/element-sets";

interface DimensionOption {
  value: string;
  label: string;
}

const ALL_VALUE = "__all__";

const sentenceCase = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

function countryName(code: string) {
  try {
    return new Intl.DisplayNames(["en"], { type: "region" }).of(code) ?? code;
  } catch {
    return code;
  }
}

/** The values a filter on this dimension can pick, in the order a slider walks them; null while loading. */
function useDimensionOptions(
  dimension: FilterDimension,
  resultId: string,
): DimensionOption[] | null {
  const { snapshots } = useResultCatalogue();
  const { allBuses } = useInspectFilters();
  const countries = useCountries(resultId, dimension === "country");
  const field = dimensionField(dimension);
  if (field !== null)
    return snapshots.fields.includes(field)
      ? fieldValues(snapshots, field).map((value) => ({ value, label: value }))
      : [];
  switch (dimension) {
    case "carrier":
      return CARRIER_GROUPS.map((group) => ({ value: group.id, label: group.label }));
    case "bus":
      return allBuses.map((bus) => ({ value: bus, label: bus }));
    default:
      return countries?.map((code) => ({ value: code, label: countryName(code) })) ?? null;
  }
}

function chipClassName(isActive: boolean) {
  return clsx(
    "rounded border px-2 py-0.5 text-[11px] outline-none focus-visible:border-accent-500",
    isActive
      ? "border-accent-500 bg-accent-600/20 text-surface-50"
      : "border-surface-600 text-surface-300 hover:border-surface-500 hover:text-surface-100",
  );
}

function MultiSelect({
  options,
  selection,
  onChange,
  label,
}: {
  options: DimensionOption[];
  selection: string[] | null;
  onChange: (selection: FilterSelection) => void;
  label: string;
}) {
  const picked = selection ?? options.map((option) => option.value);
  const toggle = (value: string) => {
    const next = picked.includes(value)
      ? picked.filter((item) => item !== value)
      : options
          .map((option) => option.value)
          .filter((item) => item === value || picked.includes(item));
    onChange(next.length === options.length ? null : next);
  };
  return (
    <div role="group" aria-label={label} className="flex max-h-28 flex-wrap gap-1 overflow-y-auto">
      <button
        type="button"
        aria-pressed={selection === null}
        onClick={() => onChange(null)}
        className={chipClassName(selection === null)}
      >
        All
      </button>
      <button
        type="button"
        aria-pressed={selection !== null && selection.length === 0}
        onClick={() => onChange([])}
        className={chipClassName(selection !== null && selection.length === 0)}
      >
        None
      </button>
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          aria-pressed={picked.includes(option.value)}
          onClick={() => toggle(option.value)}
          className={chipClassName(picked.includes(option.value))}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

const totalLabel = (total: FieldTotal, plural: string) =>
  `${total === "sum" ? "Sum" : "Average"} of all ${plural}`;

interface FieldChoice {
  selection: FilterSelection;
  key: string;
  label: string;
}

/** A snapshot field filter's choices, in the order a slider walks them: each value, then the totals of all of them it offers. */
function fieldChoices(
  options: DimensionOption[],
  totals: FieldTotal[],
  plural: string,
): FieldChoice[] {
  return [
    ...options.map((option) => ({
      selection: [option.value],
      key: option.value,
      label: option.label,
    })),
    ...totals.map((total) => ({
      selection: total,
      key: `__${total}__`,
      label: totalLabel(total, plural),
    })),
  ];
}

/** The totals a control shows: those offered, and a stored one no longer offered, so the control shows what its elements fail on. */
function shownTotals(totals: FieldTotal[], selection: FilterSelection): FieldTotal[] {
  return typeof selection === "string" && !totals.includes(selection)
    ? [selection, ...totals]
    : totals;
}

/** The choice a snapshot field selection is: null is the first value; -1 for none. */
function choiceIndex(choices: FieldChoice[], selection: FilterSelection): number {
  if (selection === null) return 0;
  return choices.findIndex((choice) =>
    typeof selection === "string"
      ? choice.selection === selection
      : Array.isArray(choice.selection) && choice.selection[0] === selection[0],
  );
}

function SliderControl({
  choices,
  index,
  onChange,
  label,
}: {
  choices: FieldChoice[];
  index: number;
  onChange: (selection: FilterSelection) => void;
  label: string;
}) {
  return (
    <div className="flex items-center gap-3">
      <input
        type="range"
        aria-label={label}
        min={0}
        max={choices.length - 1}
        step={1}
        value={Math.max(index, 0)}
        onChange={(event) => onChange(choices[Number(event.target.value)].selection)}
        className="accent-accent-500 min-w-0 flex-1"
      />
      <span className="text-surface-200 w-40 shrink-0 text-[12px] tabular-nums">
        {choices[index]?.label ?? "—"}
      </span>
    </div>
  );
}

/** The control a visitor filters with, and the author sets a default on. */
function DimensionControl({
  dimension,
  totals,
  control,
  selection,
  onChange,
  resultId,
  label,
}: {
  dimension: FilterDimension;
  /** The totals a snapshot field filter offers (see fieldTotals). */
  totals: FieldTotal[];
  control: FilterControl;
  selection: FilterSelection;
  onChange: (selection: FilterSelection) => void;
  resultId: string;
  label: string;
}) {
  const options = useDimensionOptions(dimension, resultId);
  const plural = dimensionPlural(dimension);
  if (options === null)
    return <div className="text-surface-500 text-[12px]">Loading {plural}…</div>;
  if (options.length === 0)
    return <div className="text-surface-500 text-[12px]">This record has no {plural}.</div>;
  if (dimensionField(dimension) !== null) {
    const choices = fieldChoices(options, shownTotals(totals, selection), plural);
    const index = choiceIndex(choices, selection);
    if (control === "slider")
      return <SliderControl choices={choices} index={index} onChange={onChange} label={label} />;
    return (
      <div className="w-64 max-w-full">
        <FormSelect
          ariaLabel={label}
          value={choices[index]?.key ?? null}
          onValueChange={(key) => onChange(choices.find((choice) => choice.key === key)!.selection)}
          options={choices.map((choice) => ({ value: choice.key, label: choice.label }))}
        />
      </div>
    );
  }
  const picked = listSelection(selection);
  if (control === "multi")
    return <MultiSelect options={options} selection={picked} onChange={onChange} label={label} />;
  return (
    <div className="w-64 max-w-full">
      <FormSelect
        ariaLabel={label}
        value={picked?.[0] ?? ALL_VALUE}
        onValueChange={(value) => onChange(value === ALL_VALUE ? null : [value])}
        options={[{ value: ALL_VALUE, label: `All ${plural}` }, ...options]}
      />
    </div>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1">
      <div className="text-surface-300 text-[11px] font-medium">{label}</div>
      {children}
    </div>
  );
}

function FilterSettingsForm({
  item,
  totals,
  onChange,
  resultId,
}: {
  item: FilterItem;
  totals: FieldTotal[];
  onChange: (patch: Partial<FilterItem>) => void;
  resultId: string;
}) {
  const { snapshots } = useResultCatalogue();
  const description = dimensionDescription(item.dimension);
  const choices = filterDimensions(snapshots.fields).map((dimension) => ({
    value: dimension,
    label: sentenceCase(dimensionDescription(dimension)),
  }));
  return (
    <div className="flex flex-col gap-3">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Field label="Filter by">
          <FormSelect
            ariaLabel="Filter by"
            value={item.dimension}
            onValueChange={(value) => {
              const dimension = value as FilterDimension;
              onChange({
                dimension,
                control: fittingControl(dimension, item.control),
                selection: null,
              });
            }}
            options={choices}
          />
        </Field>
        <Field label="Label">
          <input
            value={item.label}
            onChange={(event) => onChange({ label: event.target.value })}
            placeholder={description}
            aria-label="Label"
            className="border-surface-600 bg-surface-900 text-surface-50 placeholder:text-surface-500 focus-visible:border-accent-500 h-8 rounded border px-2 text-[13px] outline-none"
          />
        </Field>
      </div>
      <Field label="Control">
        <Segmented<FilterControl>
          ariaLabel="Control"
          value={item.control}
          onChange={(control) => onChange({ control, selection: null })}
          options={(Object.keys(FILTER_CONTROL_LABELS) as FilterControl[]).map((control) => {
            const isAvailable = controlAvailable(item.dimension, control);
            return {
              value: control,
              label: FILTER_CONTROL_LABELS[control],
              disabled: !isAvailable,
              title: isAvailable ? undefined : `Not available for ${description}`,
            };
          })}
        />
      </Field>
      <Field label="Default">
        <DimensionControl
          dimension={item.dimension}
          totals={totals}
          control={item.control}
          selection={item.selection}
          onChange={(selection) => onChange({ selection })}
          resultId={resultId}
          label="Default"
        />
      </Field>
      <p className="text-surface-400 text-[11px] leading-4">
        Dashboard visitors can use these controls to filter content on the tab. Changes made are not
        saved with the dashboard.
      </p>
    </div>
  );
}

function summary(item: FilterItem, selection: FilterSelection, options: DimensionOption[] | null) {
  const plural = dimensionPlural(item.dimension);
  if (typeof selection === "string") return totalLabel(selection, plural);
  if (selection === null)
    return dimensionField(item.dimension) === null
      ? `All ${plural}`
      : (options?.[0]?.label ?? `No ${plural}`);
  if (item.control === "multi") return `${selection.length} of ${options?.length ?? "?"} ${plural}`;
  const [value] = selection;
  return options?.find((option) => option.value === value)?.label ?? value ?? `No ${plural}`;
}

/**
 * A control that filters its tab. The author sets what it filters by while
 * editing; a visitor picks values, which live in the page's state and are not saved.
 */
export function FilterElement({
  item,
  items,
  tabLabel,
  isEditing,
  selection,
  isPicked,
  resultId,
  onSelect,
  onReset,
  onChange,
}: {
  item: FilterItem;
  /** The tab's elements, to say how many the filter reaches. */
  items: ElementSetItem[];
  tabLabel: string;
  isEditing: boolean;
  selection: FilterSelection;
  /** Whether the visitor has moved it off the default. */
  isPicked: boolean;
  resultId: string;
  onSelect: (selection: FilterSelection) => void;
  onReset: () => void;
  onChange: (patch: Partial<FilterItem>) => void;
}) {
  const elementItem = useElementItem();
  const hasFixedHeight = elementItem !== null && itemHeight(elementItem.item) !== null;
  const { snapshots } = useResultCatalogue();
  const description = dimensionDescription(item.dimension);
  const title = item.label.trim() || description;
  const options = useDimensionOptions(item.dimension, resultId);
  const count = elementsUsing(items, item.dimension, snapshots.fields);
  const totals = fieldTotals(items, item.dimension, snapshots.fields);
  const applies =
    count === 0
      ? `No element on this tab uses ${description} yet`
      : `Applies to ${count} ${count === 1 ? "element" : "elements"} on “${tabLabel}”`;

  return (
    <section
      className={`border-surface-600 bg-surface-900 flex w-full flex-col gap-2 border px-4 py-3 ${isEditing ? "border-dashed" : ""} ${hasFixedHeight ? "h-full overflow-y-auto" : "shrink-0"}`}
    >
      <div className="flex items-center gap-2">
        <LuListFilter size={13} className="text-surface-400 shrink-0" />
        <div className="text-surface-100 min-w-0 truncate text-[12px] font-medium">{title}</div>
      </div>
      {isEditing ? (
        <FilterSettingsForm item={item} totals={totals} onChange={onChange} resultId={resultId} />
      ) : (
        <>
          <DimensionControl
            dimension={item.dimension}
            totals={totals}
            control={item.control}
            selection={selection}
            onChange={onSelect}
            resultId={resultId}
            label={title}
          />
          <div className="text-surface-400 flex items-center gap-2 text-[11px]">
            <span className="min-w-0 flex-1 truncate">
              {summary(item, selection, options)} · {applies}
            </span>
            <button
              type="button"
              disabled={!isPicked}
              onClick={onReset}
              className="text-accent-400 hover:text-accent-300 disabled:hover:text-accent-400 shrink-0 outline-none disabled:cursor-default disabled:opacity-40"
            >
              Reset
            </button>
          </div>
        </>
      )}
    </section>
  );
}
