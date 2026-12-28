// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { Segmented } from "../../../components/segmented";
import { useEffect, useMemo, useState } from "react";
import clsx from "clsx";
import {
  applyChanges,
  defaultScope,
  describeOp,
  draftScenarioOptions,
  isChangeable,
  loadCtypeAttributes,
  numericValue,
  type DraftChangeOp,
  type DraftChangeTarget,
  type DraftFilterTarget,
  type DraftListTarget,
  type PeriodScope,
} from "../../project/lib/draft-scenarios";
import { seriesPeriods } from "../../project/lib/draft-expansion";
import { draftNameProblem } from "../../project/lib/draft-save";
import { toLoaded, useRecordData, useShownData } from "../../project/lib/record-data";
import { getEntity } from "../../project/lib/record-server/queries";
import { useOpenRecordPageId } from "../../project/lib/use-record-page";
import { useShownDraft } from "../../project/lib/use-shown-draft";
import { useProjectStore } from "../../project/store/project-store";
import { levelOfPageId } from "../level";
import { BEFORE_PERIODS, NO_PERIOD, periodEntries, periodsAreYears } from "../level-sql";
import { usePeriods } from "../periods";
import {
  loadEntityPeriods,
  loadFilterOptions,
  loadMatches,
  loadPeriodOptions,
  loadSeriesLength,
} from "./change-sql";
import {
  filterWords,
  listCount,
  listNoun,
  opWords,
  periodWords,
  plural,
  snapshotWords,
} from "./change-wording";
import { ChangeDialogShell } from "./change-dialog-shell";
import { DEFAULT_CTYPE, levelFilterTarget } from "./level-target";
import { FormSelect } from "../../../components/form-select";
import {
  DRAFT_NOTICE,
  DraftNotice,
  NOT_APPLIED_NOTICE,
  Field,
  INPUT_CLASS,
  PRIMARY_BUTTON_CLASS,
  SECONDARY_BUTTON_CLASS,
} from "./dialog-parts";
import { draftParent } from "./draft-parent";

const FORM_ID = "draft-change-form";

// One change of a draft scenario: an attribute, for one entity, the entities a
// table showed (from a column's pencil), or every entity of a type (narrowed
// by carrier, location and the investment periods it was built in or is
// active in), set to a value or multiplied or added to. Opened from the
// Scenarios panel, a level page's "Change…" and a table's pencils, prefilled
// with what it was opened on (else the open level) and the period shown.

const NEW_DRAFT = "__new__";
const ANY = "__any__";

const OPS: { value: DraftChangeOp; label: string; hint: string }[] = [
  {
    value: "set",
    label: "Set",
    hint: "Replaces the value. A time series becomes this constant.",
  },
  {
    value: "multiply",
    label: "Multiply",
    hint: "1.3 is +30%. A time series is scaled value by value.",
  },
  {
    value: "add",
    label: "Add",
    hint: "Adds to the value, negative to subtract. A time series value by value.",
  },
];
const OP_HINTS = Object.fromEntries(OPS.map((item) => [item.value, item.hint])) as Record<
  DraftChangeOp,
  string
>;

export function DraftChangeDialog() {
  const seed = useProjectStore((s) => s.changeDialog);
  const close = useProjectStore((s) => s.closeChangeDialog);
  const record = useProjectStore((s) => s.record);
  const drafts = useProjectStore((s) => s.draftScenarios);
  const createDraft = useProjectStore((s) => s.createDraft);
  const saveDraftChange = useProjectStore((s) => s.saveDraftChange);
  const removeDraftChange = useProjectStore((s) => s.removeDraftChange);
  const showDraft = useProjectStore((s) => s.showDraft);
  const shownDraft = useShownDraft();
  const openPageId = useOpenRecordPageId();
  const { names: periods, period } = usePeriods();
  const hasPeriods = periodsAreYears(periods);

  const [draftId, setDraftId] = useState(NEW_DRAFT);
  const [newName, setNewName] = useState("");
  const [mode, setMode] = useState<DraftChangeTarget["kind"]>("filter");
  const [ctype, setCtype] = useState("");
  const [carrier, setCarrier] = useState(ANY);
  const [location, setLocation] = useState(ANY);
  const [pickedPeriods, setPickedPeriods] = useState<string[]>([]);
  const [scopeChoice, setScopeChoice] = useState<PeriodScope | null>(null);
  const [attribute, setAttribute] = useState("");
  const [op, setOp] = useState<DraftChangeOp>("multiply");
  const [value, setValue] = useState("");

  const recordId = record?.info.id ?? "";
  // The drafts it can go to: those of the scenario shown (and the one it's in, when editing).
  const newParent = useMemo(
    () => draftParent(record?.info.revisions ?? [], record?.scenario ?? null),
    [record],
  );
  const scenarioField = useMemo(
    () =>
      draftScenarioOptions(drafts, {
        recordId,
        revisions: record?.info.revisions ?? [],
        shown: newParent?.name ?? null,
        keepId: seed?.draftId,
        newValue: NEW_DRAFT,
      }),
    [drafts, record, recordId, seed, newParent],
  );
  const draftOptions = scenarioField.usable;
  const seedTarget = seed?.change?.target ?? seed?.target;
  const seedEntity = seedTarget?.kind === "entity" ? seedTarget : null;
  const seedList = seedTarget?.kind === "entities" ? seedTarget : null;
  const listTarget: DraftListTarget | null =
    seedList && !seed?.change && period !== null && period !== NO_PERIOD
      ? { ...seedList, period }
      : seedList;
  const ctypes = useMemo(
    () => [...new Set(record?.entityCounts.map((count) => count.ctype) ?? [])].sort(),
    [record],
  );

  // Seeds once per open: from the change or target it's opened with, else the open level.
  useEffect(() => {
    if (!seed) return;
    const level = levelOfPageId(openPageId);
    const target = seed.change?.target ?? seed.target ?? (level ? levelFilterTarget(level) : null);
    const fallbackCtype = ctypes.includes(DEFAULT_CTYPE) ? DEFAULT_CTYPE : (ctypes[0] ?? "");
    setDraftId(seed.draftId ?? shownDraft?.id ?? draftOptions[0]?.id ?? NEW_DRAFT);
    setNewName("");
    setMode(target?.kind ?? "filter");
    setCtype(target && ctypes.includes(target.ctype) ? target.ctype : fallbackCtype);
    const place = target?.kind === "entities" ? null : target;
    setCarrier(place?.carrier ?? ANY);
    setLocation(place?.location ?? ANY);
    setPickedPeriods(
      (target?.kind === "filter" ? target.periods : undefined) ?? (period === null ? [] : [period]),
    );
    setScopeChoice(seed.change && target?.kind === "filter" ? (target.scope ?? null) : null);
    setAttribute(seed.change?.attribute ?? seed.attribute ?? "");
    setOp(seed.change?.op ?? seed.op ?? (seed.attribute ? "set" : "multiply"));
    setValue(seed.change ? String(seed.change.value) : (seed.value ?? ""));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [seed]);

  const carriers = useMemo(
    () =>
      (record?.entityCounts ?? []).filter(
        (count) => count.ctype === ctype && count.carrier !== null,
      ),
    [record, ctype],
  );
  // "<id> · <region>": the region is the location's first zone, where the record has zones.
  const locations = useMemo(() => {
    const regionOf = new Map<string, string>();
    for (const zone of record?.zones ?? [])
      if (!regionOf.has(zone.location)) regionOf.set(zone.location, zone.zone);
    return (record?.locations ?? [])
      .map((item) => item.location)
      .sort()
      .map((name) => ({
        value: name,
        label: regionOf.has(name) ? `${name} · ${regionOf.get(name)}` : name,
      }));
  }, [record]);
  const carrierLabel = (name: string) => record?.carriers[name]?.niceName || name;

  const unscoped =
    scopeChoice === null && seed?.change?.target.kind === "filter" && !seed.change.target.scope;
  const scope =
    scopeChoice ?? (unscoped ? "active" : attribute ? defaultScope(attribute) : "built");
  const lockedToEntity = Boolean(
    seedEntity &&
    hasPeriods &&
    ctype === seedEntity.ctype &&
    carrier === (seedEntity.carrier ?? ANY) &&
    location === (seedEntity.location ?? ANY),
  );
  const entityBuilt = useShownData(
    "entity-periods",
    seed && seedEntity && hasPeriods ? [seedEntity.entity, periods.join(","), scope] : null,
    (handle) => loadEntityPeriods(handle, seedEntity!.entity, periods, scope),
  );
  const entityPeriods = useMemo(
    () => (entityBuilt.status === "ready" ? entityBuilt.data : []),
    [entityBuilt],
  );
  const entityKey = entityPeriods.join(",");
  useEffect(() => {
    if (lockedToEntity && entityKey) setPickedPeriods(entityKey.split(","));
  }, [lockedToEntity, entityKey]);
  const where: DraftFilterTarget | null = ctype
    ? {
        kind: "filter",
        ctype,
        carrier: carrier === ANY ? null : carrier,
        location: location === ANY ? null : location,
        ...(unscoped ? {} : { scope }),
      }
    : null;
  const forEntity = mode === "entity" && seedEntity !== null;
  const forList = mode === "entities" && listTarget !== null;

  const periodOptions = useShownData(
    "change-period-options",
    seed && where && !forEntity && !forList && hasPeriods && !lockedToEntity
      ? [where.ctype, where.carrier, where.location, scope, periods.join(",")]
      : null,
    (handle) => loadPeriodOptions(handle, where!, periods),
  );
  const freshPeriods = periodOptions.status === "ready" ? periodOptions.data : null;
  const chosenPeriods = (
    lockedToEntity
      ? entityPeriods
      : hasPeriods
        ? pickedPeriods.filter((item) => freshPeriods === null || freshPeriods.includes(item))
        : period === null
          ? []
          : [period]
  ).filter((item) => scope === "built" || item !== BEFORE_PERIODS);
  const firstPeriod = hasPeriods ? Math.min(...periods.map(Number)) : null;
  const periodLabel = (item: string) => (item === BEFORE_PERIODS ? `Before ${firstPeriod}` : item);

  const optionPeriods = chosenPeriods.length > 0 ? chosenPeriods : periodEntries(scope, periods);
  const available = useShownData(
    "change-filter-options",
    seed && hasPeriods ? [optionPeriods.join(","), periods.join(","), scope] : null,
    (handle) => loadFilterOptions(handle, periods, { periods: optionPeriods, scope }),
  );
  const offered = useKept(available.status === "ready" ? available.data : null);
  const options = useMemo(() => {
    if (!offered) return { ctypes, carriers, locations };
    const ofType = offered.filter((item) => item.ctype === ctype);
    const types = new Set(offered.map((item) => item.ctype));
    const carrierNames = new Set(ofType.flatMap((item) => item.carrier ?? []));
    const locationNames = new Set(
      ofType
        .filter((item) => carrier === ANY || item.carrier === carrier)
        .flatMap((item) => item.location ?? []),
    );
    return {
      ctypes: ctypes.filter((name) => name === ctype || types.has(name)),
      carriers: carriers.filter(
        (count) => count.carrier === carrier || carrierNames.has(count.carrier!),
      ),
      locations: locations.filter(
        (item) => item.value === location || locationNames.has(item.value),
      ),
    };
  }, [offered, ctypes, carriers, locations, ctype, carrier, location]);

  const filter: (DraftFilterTarget & { periods: string[] }) | null = where
    ? { ...where, periods: chosenPeriods }
    : null;
  const target: DraftChangeTarget | null = forEntity ? seedEntity : forList ? listTarget : filter;
  const isFilter = target?.kind === "filter";
  const isList = target?.kind === "entities";
  const isGroup = isFilter || isList;
  const narrowed = isFilter ? seriesPeriods(target, periods) : null;

  // The filter's or list's matches, and the numeric or series attributes they store.
  const counted = isList
    ? listTarget
    : isFilter && chosenPeriods.length > 0 && periods.length > 0
      ? filter
      : null;
  const matches = useShownData(
    "change-matches",
    seed && counted ? [counted, periods.join(",")] : null,
    (handle) => loadMatches(handle, counted!, periods),
  );
  const matchData = matches.status === "ready" ? matches.data : null;
  const noMatch = matchData?.matching === 0;
  const countError = noMatch || (!matchData && matches.status === "error");
  const shownMatch = useKept(matchData);

  const periodsOffered = useKept(freshPeriods);
  const offeredPeriods = lockedToEntity
    ? entityPeriods
    : periodEntries(scope, periods).filter(
        (item) => periodsOffered === null || periodsOffered.includes(item),
      );

  // One entity: the attributes its type stores, and its value before and after.
  const resultNames = useMemo(
    () => new Set(record?.info.revisions.flatMap((revision) => revision.results) ?? []),
    [record],
  );
  const handle = record?.handle ?? null;
  const ctypeStored = toLoaded(
    useRecordData(
      "ctype-attributes",
      handle,
      seed && !isGroup && target ? [target.ctype] : null,
      (handle) => loadCtypeAttributes(handle, target!.ctype),
    ),
  );
  const detail = toLoaded(
    useRecordData(
      "entity-detail",
      handle,
      seed && !isGroup && seedEntity ? [seedEntity.entity] : null,
      (handle) => getEntity(handle, seedEntity!.entity, record!.info.manifest),
    ),
  );

  const attributes = useMemo(() => {
    const manifest = record?.info.manifest.attributes ?? {};
    const names = new Set(
      isGroup
        ? (shownMatch?.attributes.map((item) => item.attribute) ?? [])
        : ctypeStored.status === "ready"
          ? ctypeStored.data
          : [],
    );
    if (attribute) names.add(attribute);
    return [...names]
      .filter((name) => !resultNames.has(name) && isChangeable(manifest[name]))
      .sort();
  }, [attribute, ctypeStored, isGroup, shownMatch, record, resultNames]);
  const spec = attribute ? record?.info.manifest.attributes[attribute] : undefined;
  const unit = spec?.unit ?? undefined;
  const current =
    detail.status === "ready"
      ? detail.data?.attributes.find((item) => item.name === attribute && item.bus === null)
      : undefined;
  const seriesLength = toLoaded(
    useRecordData(
      "series-length",
      handle,
      seedEntity && current?.isSeries ? [seedEntity.entity, current.name] : null,
      (handle) => loadSeriesLength(handle, seedEntity!.entity, current!.name),
    ),
  );
  const number = value.trim() === "" ? NaN : Number(value);
  const valid = Number.isFinite(number);

  const preview = (() => {
    if (!attribute || !valid) return "Choose an attribute and enter a value to see what changes.";
    if (isGroup) {
      if (!shownMatch) return "Counting the matching entities…";
      const series =
        shownMatch.attributes.find((item) => item.attribute === attribute)?.withSeries ?? 0;
      const seriesChange =
        op !== "set" ? "changed value by value" : narrowed ? "set" : "replaced by a constant";
      const seriesNote =
        series > 0
          ? ` (${series.toLocaleString()} with a time series, ${seriesChange}${snapshotWords(narrowed)})`
          : "";
      return `${attribute}: ${opWords(op, number, unit)} for ${plural(shownMatch.matching, "entity", "entities")}${seriesNote}.`;
    }
    const change = describeOp(op, number, unit);
    if (detail.status === "loading") return `${attribute}: ${change}`;
    if (current?.isSeries) {
      const count = seriesLength.status === "ready" ? seriesLength.data.toLocaleString() : null;
      return op === "set"
        ? `${attribute}: ${change}, replacing its time series${count ? ` (${count} values)` : ""}`
        : `${attribute}: ${change}, each of its ${count ? `${count} ` : ""}values over time`;
    }
    const before = numericValue(current);
    const after = applyChanges(before, [{ op, value: number }]);
    const show = (n: number | null) =>
      n === null
        ? "—"
        : `${n.toLocaleString(undefined, { maximumFractionDigits: 4 })}${unit ? ` ${unit}` : ""}`;
    return `${attribute}: ${show(before)}${current?.isDefault ? " (default)" : ""} → ${show(after)}`;
  })();

  const noPeriodHint = !lockedToEntity
    ? filter && periodOptions.status === "ready" && periodOptions.data.length === 0
      ? `There is no ${filterWords(filter, carrierLabel)} in any investment period. Choose another carrier or location.`
      : "Choose at least one investment period."
    : entityBuilt.status === "ready"
      ? `${seedEntity!.entity} is active in no investment period.`
      : entityBuilt.status === "error"
        ? "Couldn't find the investment periods of this entity."
        : "Counting…";

  const appliesError = Boolean(
    isFilter
      ? filter &&
          (chosenPeriods.length === 0
            ? !lockedToEntity || entityBuilt.status !== "loading"
            : countError)
      : isList && countError,
  );
  const countedHint = useKept(
    isFilter && filter && matchData
      ? noMatch
        ? `No entity matches: every ${filterWords(filter, carrierLabel)}${periodWords(scope, chosenPeriods, periods)}. Choose other periods or a wider filter.`
        : `${plural(matchData.matching, "entity", "entities")} at ${plural(matchData.locations, "location", "locations")} match: every ${filterWords(filter, carrierLabel)}${periodWords(scope, chosenPeriods, periods)}.`
      : null,
  );
  const appliesHint =
    chosenPeriods.length === 0
      ? noPeriodHint
      : matches.status === "error"
        ? "Couldn't count the matching entities."
        : (countedHint ?? "Counting…");
  const listHint = listTarget && listWording(listTarget, matchData?.matching ?? null);
  const noAttributes = Boolean(isGroup && matchData && attributes.length === 0);

  const isEditing = Boolean(seed?.change);
  const newNameProblem = draftNameProblem(newName, {
    revisions: record?.info.revisions ?? [],
    drafts,
    recordId,
  });
  const canSave = Boolean(
    record &&
    target &&
    attribute &&
    valid &&
    (target.kind === "entity" ||
      ((target.kind !== "filter" || chosenPeriods.length > 0) && matchData !== null && !noMatch)) &&
    (draftId !== NEW_DRAFT ? true : newParent && newName.trim() && !newNameProblem),
  );

  const save = () => {
    if (!canSave || !record || !target) return;
    const id =
      draftId === NEW_DRAFT
        ? createDraft({
            recordId,
            parent: newParent!.name,
            name: newName,
            description: "",
          }).id
        : draftId;
    saveDraftChange(id, {
      id: seed?.change?.id,
      kind: "attribute",
      attribute,
      target,
      op,
      value: number,
    });
    showDraft(id);
    close();
  };

  return (
    <ChangeDialogShell
      open={seed !== null}
      onClose={close}
      title={isEditing ? "Edit change" : "Add a change"}
      description="The change is added to a draft scenario, kept in this browser until you save it to the project."
      notice={
        <DraftNotice>
          {DRAFT_NOTICE} {NOT_APPLIED_NOTICE}
        </DraftNotice>
      }
      footer={
        <>
          {isEditing && seed?.draftId && seed.change && (
            <button
              type="button"
              onClick={() => {
                removeDraftChange(seed.draftId!, seed.change!.id);
                close();
              }}
              className="text-danger-400 hover:bg-danger-500/10 h-8 rounded px-3 text-[12px] font-medium outline-none"
            >
              Remove
            </button>
          )}
          <button type="button" onClick={close} className={`${SECONDARY_BUTTON_CLASS} ml-auto`}>
            Cancel
          </button>
          <button type="submit" form={FORM_ID} disabled={!canSave} className={PRIMARY_BUTTON_CLASS}>
            {isEditing ? "Save" : "Add change"}
          </button>
        </>
      }
    >
      <form
        id={FORM_ID}
        onSubmit={(event) => {
          event.preventDefault();
          save();
        }}
        className="flex flex-col gap-3"
      >
        {!isEditing && (
          <Field label="Scenario" hint={scenarioField.hint}>
            <FormSelect
              value={draftId}
              onValueChange={setDraftId}
              ariaLabel="Scenario"
              options={scenarioField.options}
            />
          </Field>
        )}
        {!isEditing && draftId === NEW_DRAFT && (
          <Field
            label="New scenario's name"
            hint={newNameProblem ?? undefined}
            error={newNameProblem !== null}
          >
            <input
              value={newName}
              onChange={(event) => setNewName(event.target.value)}
              placeholder="e.g. Offshore wind cost +30%"
              className={INPUT_CLASS}
            />
          </Field>
        )}

        {isFilter && hasPeriods && (
          <Field
            label="Investment periods"
            hint={
              <StackedHints
                shown={lockedToEntity ? "locked" : scope}
                hints={{
                  locked: seedEntity
                    ? `The periods ${seedEntity.entity} was ${scope === "built" ? "built in" : "active in"}. To choose others, widen the carrier or location.`
                    : "",
                  built: `The change applies to the entities built in the periods chosen, after the period before. Before ${firstPeriod} takes the assets built earlier and still active in ${firstPeriod}. A candidate without a build year counts as built in every period.`,
                  active:
                    "The change applies to every entity active in the periods chosen. A time series changes only in their snapshots; a constant changes for every period its entity is active in.",
                }}
              />
            }
          >
            <div className="flex flex-wrap items-center gap-1.5">
              <Segmented
                ariaLabel="Which entities of the periods"
                value={scope}
                onChange={setScopeChoice}
                options={[
                  { value: "built", label: "Built in" },
                  { value: "active", label: "Active in" },
                ]}
                className="shrink-0"
              />
              <Toggles
                ariaLabel="Investment periods"
                options={offeredPeriods.map((item) => ({
                  value: item,
                  label: periodLabel(item),
                }))}
                chosen={chosenPeriods}
                onChange={lockedToEntity ? undefined : setPickedPeriods}
              />
            </div>
          </Field>
        )}

        <Field
          label="Applies to"
          error={appliesError}
          hint={
            isFilter && filter ? (
              <span className="block min-h-8">{appliesHint}</span>
            ) : isList ? (
              <span className="block min-h-8">
                {matches.status === "error" ? "Couldn't count the listed entities." : listHint}
              </span>
            ) : undefined
          }
        >
          {seedEntity && (
            <Segmented
              equal
              ariaLabel="Applies to"
              value={mode}
              onChange={setMode}
              options={[
                { value: "entity", label: "This entity" },
                { value: "filter", label: "Matching entities" },
              ]}
            />
          )}
          {mode === "entity" && seedEntity ? (
            <div
              className="border-surface-700 bg-surface-900/60 text-surface-100 truncate rounded border px-2 py-1.5 text-[12px]"
              title={seedEntity.entity}
            >
              {seedEntity.entity}
            </div>
          ) : mode === "entities" && listTarget ? (
            <div className="border-surface-700 bg-surface-900/60 text-surface-100 truncate rounded border px-2 py-1.5 text-[12px]">
              {listCount(listTarget)}
            </div>
          ) : (
            <div data-tour="change-applies-to" className="grid grid-cols-3 gap-1.5">
              <FormSelect
                value={ctype}
                onValueChange={(next) => {
                  setCtype(next);
                  setCarrier(ANY);
                }}
                ariaLabel="Component type"
                options={options.ctypes.map((name) => ({
                  value: name,
                  label: name,
                }))}
              />
              <FormSelect
                value={carrier}
                onValueChange={setCarrier}
                ariaLabel="Carrier"
                options={[
                  { value: ANY, label: "Any carrier" },
                  ...options.carriers.map((count) => ({
                    value: count.carrier!,
                    label: carrierLabel(count.carrier!),
                  })),
                ]}
              />
              <FormSelect
                value={location}
                onValueChange={setLocation}
                ariaLabel="Location"
                options={[{ value: ANY, label: "Any location" }, ...options.locations]}
              />
            </div>
          )}
        </Field>

        <Field
          label="Attribute"
          error={!spec && noAttributes}
          hint={
            <span className="block min-h-8">
              {spec
                ? `${spec.description}${unit ? ` (${unit})` : ""}`
                : (
                      isGroup
                        ? !shownMatch && matches.status === "loading"
                        : ctypeStored.status === "loading"
                    )
                  ? "Loading the attributes…"
                  : noAttributes
                    ? "The matching entities store no numeric attribute."
                    : undefined}
            </span>
          }
        >
          <FormSelect
            value={attribute || null}
            onValueChange={setAttribute}
            placeholder="Choose an attribute"
            ariaLabel="Attribute"
            options={attributes.map((name) => ({ value: name, label: name }))}
          />
        </Field>

        <Field
          label="Change"
          hint={
            <StackedHints
              shown={op}
              hints={{
                ...OP_HINTS,
                ...(narrowed && {
                  set: `Replaces the value. A time series takes this value${snapshotWords(narrowed)}.`,
                }),
              }}
            />
          }
        >
          <div className="flex gap-1.5">
            <Segmented
              ariaLabel="Operation"
              value={op}
              onChange={setOp}
              options={OPS.map((item) => ({
                value: item.value,
                label: item.label,
              }))}
              className="shrink-0"
            />
            <input
              value={value}
              onChange={(event) => setValue(event.target.value)}
              inputMode="decimal"
              placeholder={op === "multiply" ? "1.3" : "0"}
              aria-label="Value"
              className={clsx(INPUT_CLASS, value.trim() !== "" && !valid && "border-danger-500")}
            />
            {op !== "multiply" && unit && (
              <span className="text-surface-400 self-center text-[12px] whitespace-nowrap">
                {unit}
              </span>
            )}
          </div>
        </Field>

        <div
          aria-live="polite"
          className="border-surface-700 bg-surface-900/60 text-surface-200 rounded border px-3 py-2 text-[12px]"
        >
          <span className="block min-h-[2lh]">{preview}</span>
        </div>
      </form>
    </ChangeDialogShell>
  );
}

/**
 * What a list covers: "The Generators the table showed in 2040, after its column filters. The
 * change applies to each of them in every period.", without "in 2040" when the list holds no
 * period, and with how many of them the scenario shown has when it lacks some.
 */
function listWording(target: DraftListTarget, found: number | null): string {
  const count = target.entities.length;
  const shown = `The ${listNoun(target)} the table showed${target.period ? ` in ${target.period}` : ""}, after its column filters.`;
  const applies = `The change applies to ${count === 1 ? "it" : "each of them"} in every period.`;
  if (found === null || found >= count) return `${shown} ${applies}`;
  if (found === 0) return `${shown} None of them is in the scenario shown.`;
  return `${shown} ${applies} Only ${found.toLocaleString()} of the ${count.toLocaleString()} are in the scenario shown.`;
}

/** Every hint in one cell, so the tallest sets the height and switching does not move the dialog. */
function StackedHints<K extends string>({ shown, hints }: { shown: K; hints: Record<K, string> }) {
  return (
    <span className="grid">
      {(Object.keys(hints) as K[]).map((key) => (
        <span
          key={key}
          aria-hidden={key !== shown}
          className={`col-start-1 row-start-1 ${key === shown ? "" : "invisible"}`}
        >
          {hints[key]}
        </span>
      ))}
    </span>
  );
}

/** The latest data read, kept while the next read loads, so a list doesn't widen to all and narrow back. */
function useKept<T>(ready: T | null): T | null {
  const [kept, setKept] = useState<T | null>(ready);
  if (ready !== null && ready !== kept) setKept(ready);
  return ready ?? kept;
}

/** Toggles, any number chosen, kept in the order of `options`; fixed without `onChange`. */
function Toggles({
  ariaLabel,
  options,
  chosen,
  onChange,
}: {
  ariaLabel: string;
  options: { value: string; label: string }[];
  chosen: readonly string[];
  onChange?: (chosen: string[]) => void;
}) {
  return (
    <div role="group" aria-label={ariaLabel} className="flex flex-wrap gap-1.5">
      {options.map(({ value, label }) => {
        const on = chosen.includes(value);
        return (
          <button
            key={value}
            type="button"
            aria-pressed={on}
            disabled={!onChange}
            onClick={() =>
              onChange?.(
                options
                  .map((option) => option.value)
                  .filter((item) => (item === value ? !on : chosen.includes(item))),
              )
            }
            className={clsx(
              "focus-visible:ring-accent-500 h-7 rounded border px-2.5 text-[12px] font-medium tabular-nums outline-none focus-visible:ring-1",
              on
                ? "border-accent-500 bg-accent-600 text-white"
                : "border-surface-600 text-surface-300 hover:text-surface-100",
            )}
          >
            {label}
          </button>
        );
      })}
    </div>
  );
}
