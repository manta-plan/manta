// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { useEffect, useRef, useState, type ReactNode } from "react";
import clsx from "clsx";
import { Popover } from "@base-ui/react/popover";
import { LuChevronDown, LuListFilter } from "react-icons/lu";
import { FormSelect } from "../../../components/form-select";
import { countryName } from "../../project/lib/record-format";
import { Segmented } from "../../../components/segmented";
import { RangeSlider } from "./range-slider";
import { itemHeight } from "../lib/dashboard-layout";
import {
  CARRIER_GROUPS,
  DAYS_IN_YEAR,
  MONTHS_IN_YEAR,
  WEEKS_IN_YEAR,
  FILTER_CONTROL_LABELS,
  FILTER_DIMENSIONS,
  FILTER_DIMENSION_DESCRIPTIONS,
  FILTER_DIMENSION_PLURALS,
  MAX_CHIPS,
  controlAvailable,
  dayLabel,
  monthLabel,
  fittingControl,
  parseTimeRange,
  toggleSelection,
  weekLabel,
  useInspectFilters,
  type FilterControl,
  type FilterDimension,
  type FilterSelection,
} from "../lib/inspect-filters";
import { elementsUsing } from "../lib/tab-filters";
import {
  useBusCarriers,
  useCountries,
  useResultCatalogue,
  type ListState,
} from "../lib/use-result-data";
import { useElementItem } from "../lib/element-set-context";
import type { FilterItem, ElementSetItem } from "../lib/element-sets";

interface DimensionOption {
  value: string;
  label: string;
}

const ALL_VALUE = "__all__";

const sentenceCase = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

interface DimensionOptions {
  /** The values a filter can pick, in the order a slider walks them; null while loading or failed. */
  options: DimensionOption[] | null;
  /** Why they could not be read, with a way to ask again. */
  failure: { error: string; retry: () => void } | null;
}

const ready = (options: DimensionOption[] | null): DimensionOptions => ({
  options,
  failure: null,
});

function listOptions(
  state: ListState,
  option: (value: string) => DimensionOption,
): DimensionOptions {
  if (state.status === "error")
    return { options: null, failure: { error: state.error, retry: state.retry } };
  return ready(state.status === "ready" ? state.values.map(option) : null);
}

/** The values a filter on this dimension can pick. */
function useDimensionOptions(dimension: FilterDimension, resultId: string): DimensionOptions {
  const { periods } = useResultCatalogue();
  const { allLocations } = useInspectFilters();
  const countries = useCountries(resultId, dimension === "country");
  const busCarriers = useBusCarriers(resultId, dimension === "bus_carrier");
  switch (dimension) {
    case "period":
      return ready(periods.map((period) => ({ value: period, label: period })));
    case "carrier":
      return ready(CARRIER_GROUPS.map((group) => ({ value: group.id, label: group.label })));
    case "location":
      return ready(allLocations.map((location) => ({ value: location, label: location })));
    case "time":
      return ready([]);
    case "week":
      return ready(
        Array.from({ length: WEEKS_IN_YEAR }, (_, index) => ({
          value: String(index + 1),
          label: weekLabel(index + 1),
        })),
      );
    case "month":
      return ready(
        Array.from({ length: MONTHS_IN_YEAR }, (_, index) => ({
          value: String(index + 1),
          label: monthLabel(index + 1),
        })),
      );
    case "bus_carrier":
      return listOptions(busCarriers, (carrier) => ({ value: carrier, label: carrier }));
    case "country":
      return listOptions(countries, (code) => ({ value: code, label: countryName(code) }));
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

function chipSummary(options: DimensionOption[], selection: FilterSelection, label: string) {
  if (selection === null) return `All ${label}`;
  if (selection.length === 0) return `No ${label}`;
  return `${selection.length} of ${options.length} ${label}`;
}

function MultiSelect({
  options,
  selection,
  onChange,
  label,
  plural,
}: {
  options: DimensionOption[];
  selection: FilterSelection;
  onChange: (selection: FilterSelection) => void;
  label: string;
  plural: string;
}) {
  const values = options.map((option) => option.value);
  const picked = selection ?? values;
  const toggle = (value: string) => onChange(toggleSelection(values, selection, value));
  if (options.length > MAX_CHIPS)
    return (
      <Popover.Root>
        <Popover.Trigger
          aria-label={label}
          className="border-surface-600 bg-surface-900 text-surface-100 hover:border-surface-500 focus-visible:border-accent-500 data-[popup-open]:border-accent-500 flex h-7 w-full max-w-64 items-center justify-between gap-2 rounded border px-2 text-[12px] outline-none"
        >
          <span className="truncate">{chipSummary(options, selection, plural)}</span>
          <LuChevronDown size={13} className="text-surface-400 shrink-0" />
        </Popover.Trigger>
        <Popover.Portal>
          <Popover.Positioner
            className="z-50 outline-none"
            side="bottom"
            align="start"
            sideOffset={6}
          >
            <Popover.Popup
              aria-label={label}
              className="border-surface-600 bg-surface-800 text-surface-100 flex max-h-[min(24rem,var(--available-height))] w-64 flex-col rounded-md border text-[12px] shadow-2xl shadow-black/50 outline-none"
            >
              <ul className="min-h-0 flex-1 overflow-auto py-1" aria-label={label}>
                {options.map((option) => (
                  <li key={option.value}>
                    <label className="hover:bg-surface-700/60 flex cursor-pointer items-center gap-2 px-3 py-1">
                      <input
                        type="checkbox"
                        checked={picked.includes(option.value)}
                        onChange={() => toggle(option.value)}
                        className="accent-accent-600"
                      />
                      <span className="min-w-0 flex-1 truncate">{option.label}</span>
                    </label>
                  </li>
                ))}
              </ul>
              <div className="border-surface-600/60 flex shrink-0 gap-3 border-t px-3 py-1.5">
                <button
                  type="button"
                  disabled={selection === null}
                  onClick={() => onChange(null)}
                  className="text-accent-300 disabled:text-surface-500 rounded px-1 text-[11px] outline-none hover:underline disabled:no-underline"
                >
                  All
                </button>
                <button
                  type="button"
                  disabled={selection !== null && selection.length === 0}
                  onClick={() => onChange([])}
                  className="text-accent-300 disabled:text-surface-500 rounded px-1 text-[11px] outline-none hover:underline disabled:no-underline"
                >
                  None
                </button>
              </div>
            </Popover.Popup>
          </Popover.Positioner>
        </Popover.Portal>
      </Popover.Root>
    );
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

/**
 * A slider's selection while it is being moved: it shows at once, and reaches `onChange` only when
 * the pointer or key is let go, because each selection asks for new values of every chart, some of
 * them from the session. `releaseHandlers` go on an element around the slider.
 */
function useHeldSelection(
  selection: FilterSelection,
  onChange: (selection: FilterSelection) => void,
) {
  const [held, setHeld] = useState<{ selection: FilterSelection } | null>(null);
  const latest = useRef(held);
  const hold = (next: FilterSelection) => {
    latest.current = { selection: next };
    setHeld(latest.current);
  };
  const release = () => {
    if (latest.current === null) return;
    onChange(latest.current.selection);
    latest.current = null;
    setHeld(null);
  };
  return {
    shown: held === null ? selection : held.selection,
    hold,
    releaseHandlers: {
      onPointerUp: release,
      onPointerCancel: release,
      onKeyUp: release,
      onBlur: release,
    },
  };
}

function SliderControl({
  options,
  selection,
  onChange,
  allLabel,
  label,
  required,
}: {
  options: DimensionOption[];
  selection: FilterSelection;
  onChange: (selection: FilterSelection) => void;
  allLabel: string;
  label: string;
  required: boolean;
}) {
  const { shown, hold, releaseHandlers } = useHeldSelection(selection, onChange);
  const first = required ? 1 : 0;
  const found = shown === null ? -1 : options.findIndex((option) => option.value === shown[0]);
  const index = found >= 0 ? found + 1 : first;
  return (
    <div className="flex items-center gap-3" {...releaseHandlers}>
      <input
        type="range"
        aria-label={label}
        min={first}
        max={options.length}
        step={1}
        value={index}
        onChange={(event) => {
          const next = Number(event.target.value);
          hold(next === 0 ? null : [options[next - 1].value]);
        }}
        className="accent-accent-500 min-w-0 flex-1"
      />
      <span className="text-surface-200 w-44 shrink-0 text-[12px] tabular-nums">
        {index === 0 ? allLabel : options[index - 1].label}
      </span>
    </div>
  );
}

/** A first and a last day of the year, with the dates they fall on; null is the whole year. */
function RangeControl({
  selection,
  onChange,
  label,
}: {
  selection: FilterSelection;
  onChange: (selection: FilterSelection) => void;
  label: string;
}) {
  const { shown, hold, releaseHandlers } = useHeldSelection(selection, onChange);
  const [from, to] = shown === null ? [1, DAYS_IN_YEAR] : parseTimeRange(shown);
  const pick = (first: number, last: number) =>
    hold(first === 1 && last === DAYS_IN_YEAR ? null : [String(first), String(last)]);
  return (
    <div className="flex items-center gap-3" {...releaseHandlers}>
      <RangeSlider
        value={[from, to]}
        min={1}
        max={DAYS_IN_YEAR}
        pageStep={30}
        label={label}
        formatValue={dayLabel}
        onChange={([first, last]) => pick(first, last)}
      />
      <span className="text-surface-200 w-28 shrink-0 text-[12px] tabular-nums">
        {shown === null ? "Whole year" : `${dayLabel(from)} – ${dayLabel(to)}`}
      </span>
    </div>
  );
}

/** The control a visitor filters with, and the author sets a default on. */
function DimensionControl({
  dimension,
  control,
  selection,
  onChange,
  resultId,
  label,
  required = false,
}: {
  dimension: FilterDimension;
  control: FilterControl;
  selection: FilterSelection;
  onChange: (selection: FilterSelection) => void;
  resultId: string;
  label: string;
  required?: boolean;
}) {
  const { options, failure } = useDimensionOptions(dimension, resultId);
  const plural = FILTER_DIMENSION_PLURALS[dimension];
  if (control === "range")
    return <RangeControl selection={selection} onChange={onChange} label={label} />;
  if (failure)
    return (
      <div role="alert" className="flex items-center gap-2 text-[12px] text-red-400">
        <span>
          Could not load {plural}: {failure.error}
        </span>
        <button type="button" onClick={failure.retry} className="text-accent-400 underline">
          Retry
        </button>
      </div>
    );
  if (options === null)
    return <div className="text-surface-500 text-[12px]">Loading {plural}…</div>;
  if (options.length === 0)
    return <div className="text-surface-500 text-[12px]">This record has no {plural}.</div>;
  if (control === "multi")
    return (
      <MultiSelect
        options={options}
        selection={selection}
        onChange={onChange}
        label={label}
        plural={plural}
      />
    );
  if (control === "slider")
    return (
      <SliderControl
        options={options}
        selection={selection}
        onChange={onChange}
        allLabel={`All ${plural}`}
        label={label}
        required={required}
      />
    );
  return (
    <div className="w-64 max-w-full">
      <FormSelect
        ariaLabel={label}
        value={dropdownValue(selection, options, required)}
        onValueChange={(value) => onChange(value === ALL_VALUE ? null : [value])}
        options={required ? options : [{ value: ALL_VALUE, label: `All ${plural}` }, ...options]}
      />
    </div>
  );
}

/**
 * The first option, when a required single-choice filter has no selection or one that is
 * not among its options (a default the record does not have); otherwise null.
 */
function requiredFallback(
  required: boolean,
  singleChoice: boolean,
  options: DimensionOption[] | null,
  selection: FilterSelection,
): string | null {
  if (!required || !singleChoice || !options?.length) return null;
  const chosen = selection?.[0];
  if (chosen !== undefined && options.some((option) => option.value === chosen)) return null;
  return options[0].value;
}

/** The value a dropdown shows: the selection when the options hold it, else the first option of a required one. */
function dropdownValue(selection: FilterSelection, options: DimensionOption[], required: boolean) {
  const chosen = selection?.[0];
  if (chosen !== undefined && options.some((option) => option.value === chosen)) return chosen;
  return required ? options[0].value : ALL_VALUE;
}

const DIMENSION_CHOICES = FILTER_DIMENSIONS.map((dimension) => ({
  value: dimension,
  label: sentenceCase(FILTER_DIMENSION_DESCRIPTIONS[dimension]),
}));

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
  onChange,
  resultId,
}: {
  item: FilterItem;
  onChange: (patch: Partial<FilterItem>) => void;
  resultId: string;
}) {
  const description = FILTER_DIMENSION_DESCRIPTIONS[item.dimension];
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
            options={DIMENSION_CHOICES}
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
          control={item.control}
          selection={item.selection}
          onChange={(selection) => onChange({ selection })}
          resultId={resultId}
          label="Default"
          required={item.required}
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
  const plural = FILTER_DIMENSION_PLURALS[item.dimension];
  if (item.control === "range") {
    if (selection === null) return "Whole year";
    const [from, to] = parseTimeRange(selection);
    return `${dayLabel(from)} – ${dayLabel(to)}`;
  }
  if (selection === null) return `All ${plural}`;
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
  const description = FILTER_DIMENSION_DESCRIPTIONS[item.dimension];
  const title = item.label.trim() || description;
  const { options } = useDimensionOptions(item.dimension, resultId);
  const count = elementsUsing(items, item.dimension);
  const applies =
    count === 0
      ? `No element on this tab uses ${description} yet`
      : `Applies to ${count} ${count === 1 ? "element" : "elements"} on “${tabLabel}”`;

  const singleChoice = item.control === "dropdown" || item.control === "slider";
  const requiredDefault = requiredFallback(
    item.required === true,
    singleChoice,
    options,
    selection,
  );
  useEffect(() => {
    if (!isEditing && requiredDefault !== null) onSelect([requiredDefault]);
  }, [isEditing, requiredDefault, onSelect]);

  return (
    <section
      className={`border-surface-600 bg-surface-900 flex w-full flex-col gap-2 border px-4 py-3 ${isEditing ? "border-dashed" : ""} ${hasFixedHeight ? "h-full overflow-y-auto" : "shrink-0"}`}
    >
      <div className="flex items-center gap-2">
        <LuListFilter size={13} className="text-surface-400 shrink-0" />
        <div className="text-surface-100 min-w-0 truncate text-[12px] font-medium">{title}</div>
      </div>
      {isEditing ? (
        <FilterSettingsForm item={item} onChange={onChange} resultId={resultId} />
      ) : (
        <>
          <DimensionControl
            dimension={item.dimension}
            control={item.control}
            selection={selection}
            onChange={onSelect}
            resultId={resultId}
            label={title}
            required={item.required}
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
