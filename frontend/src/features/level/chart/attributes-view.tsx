// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { useMemo } from "react";
import { useProjectStore } from "../../project/store/project-store";
import { isGroupLevel, isLocationLevel } from "../level";
import { useLevelPage } from "../level-page-context";
import { useLevelStore } from "../level-store";
import { useLevelData } from "../use-level-data";
import {
  aggregationCaption,
  aggregationLabel,
  aggregationsFor,
  attributeOptions,
  loadAttributeChart,
  optionId,
  type Aggregation,
} from "./attributes";
import { loadAttributeOptions } from "./chart-sql";
import {
  Caption,
  ChartEmpty,
  ChartLoading,
  ChartSelect,
  CsvButton,
  DurationNote,
  DurationSwitch,
} from "./controls";
import { DrawerFrame } from "./drawer-frame";
import { PickedView } from "./picked-view";
import { SpecChart } from "./spec-chart";
import { hasDurationCurve, sumUnit } from "./spec";
import { useShownSpec } from "./use-shown-spec";

// Attributes mode: one series attribute of the level's members, summed,
// averaged, every series, or the largest; or, once series are picked in the
// table, those ("Picked in the table (n)"). Choosing another attribute or
// aggregation clears the picks (the store does).

const PLOT_HEIGHT = 240;
const PICKED = "picked";

export function AttributesView({ inspect }: { inspect: boolean }) {
  const { level, scope } = useLevelPage();
  const record = useProjectStore((s) => s.record);
  const picked = useLevelStore((s) => s.pickedSeries);
  const chosenAttribute = useLevelStore((s) => s.chartAttribute);
  const chosenAggregation = useLevelStore((s) => s.chartAggregation);
  const setAttribute = useLevelStore((s) => s.setChartAttribute);
  const setAggregation = useLevelStore((s) => s.setChartAggregation);
  const withBuses = isLocationLevel(level);
  const isGroup = isGroupLevel(level);
  const manifest = record?.info.manifest;

  const optionsData = useLevelData("level-chart-attributes", scope, [withBuses], (context) =>
    loadAttributeOptions(context, withBuses),
  );
  const options = useMemo(
    () =>
      optionsData.status === "ready"
        ? attributeOptions(
            optionsData.data.options,
            optionsData.data.ctypes,
            withBuses,
            manifest,
            inspect,
          )
        : [],
    [optionsData, withBuses, manifest, inspect],
  );

  const pickedIds = [...new Set(picked.map((item) => optionId(item.ctype, item.attribute)))];
  const isMixed = pickedIds.length > 1;
  const pickedId = isMixed ? `${pickedIds.length} attributes` : (pickedIds[0] ?? null);
  const option =
    options.find((item) => item.id === chosenAttribute) ??
    options.find((item) => item.available) ??
    null;
  const aggregations = option ? aggregationsFor(option.unit) : [];
  const aggregation: Aggregation | null = aggregations.includes(chosenAggregation as Aggregation)
    ? (chosenAggregation as Aggregation)
    : (aggregations[0] ?? null);
  const isPicked = picked.length > 0;

  const ready = scope && option && option.available && option.n > 0 && aggregation && !isPicked;
  const chart = useLevelData(
    "level-chart-attribute",
    scope,
    ready ? [option.id, aggregation, inspect] : null,
    (context) => loadAttributeChart(context, option!, aggregation!, inspect),
  );
  const spec = chart.status === "ready" ? chart.data : null;
  const shown = useShownSpec(spec);

  const attributeItems = options.map((item) => ({
    value: item.id,
    label: item.id,
    group: item.result ? "Run results" : "Inputs",
    disabled: !item.available,
    hint: "Available in Inspect",
  }));
  // Picks of several attributes, or of one the level doesn't list (picked elsewhere), still show as chosen.
  if (pickedId && !options.some((item) => item.id === pickedId))
    attributeItems.unshift({
      value: pickedId,
      label: pickedId,
      group: isMixed ? "Picked in the table" : "Inputs",
      disabled: false,
      hint: "",
    });
  const aggregationItems = [
    ...aggregations.map((item) => ({
      value: item,
      label: aggregationLabel(item, option?.unit ?? null),
    })),
    ...(isPicked ? [{ value: PICKED, label: `Picked in the table (${picked.length})` }] : []),
  ];

  const controls = (pickedId || option) && (
    <>
      <ChartSelect
        ariaLabel="Attribute"
        value={pickedId ?? option?.id ?? null}
        items={attributeItems}
        onChange={(value) => value !== pickedId && setAttribute(value)}
      />
      {isGroup && aggregationItems.length > 0 && (
        <ChartSelect
          ariaLabel="Aggregation"
          value={isPicked ? PICKED : aggregation}
          items={aggregationItems}
          onChange={(value) => value !== PICKED && setAggregation(value)}
        />
      )}
      {spec && hasDurationCurve(spec) && <DurationSwitch />}
    </>
  );

  if (isPicked) return <PickedView inspect={inspect} controls={controls} statisticsOn={isGroup} />;

  let body;
  if (optionsData.status === "error")
    body = <ChartEmpty title="The attributes couldn't be read" detail={optionsData.error} />;
  else if (optionsData.status === "loading" || !scope) body = <ChartLoading height={PLOT_HEIGHT} />;
  else if (!option)
    body = (
      <ChartEmpty
        title="No time series here"
        detail={
          inspect
            ? "None of these entities has a time-varying attribute."
            : "None of these entities has a time-varying input. Switch to Inspect for results."
        }
      />
    );
  else if (!option.available)
    body = (
      <ChartEmpty
        title={`${option.id} is a result`}
        detail="Switch to Inspect to see it, or pick an input attribute."
      />
    );
  else if (option.n === 0)
    body = (
      <ChartEmpty title="Nothing to plot" detail="No entity in this group stores this attribute." />
    );
  else if (chart.status === "error")
    body = <ChartEmpty title="The chart couldn't be read" detail={chart.error} />;
  else if (chart.status === "loading") body = <ChartLoading height={PLOT_HEIGHT} />;
  else if (!shown)
    body = <ChartEmpty title="Nothing to plot" detail="No values in this time window." />;
  else {
    const unit = aggregation === "sum" ? sumUnit(option.unit).unit : (option.unit ?? "");
    body = (
      <div className={chart.refreshing ? "opacity-60 transition-opacity" : ""}>
        <Caption>
          <span className="text-surface-200">{option.id}</span> [{unit}]
          {isGroup && ` · ${aggregationCaption(option, aggregation!)}`}
        </Caption>
        <DurationNote spec={shown} />
        <SpecChart spec={shown} height={PLOT_HEIGHT} />
      </div>
    );
  }

  return (
    <DrawerFrame
      mode="attributes"
      statisticsOn={isGroup}
      controls={controls}
      actions={shown && option && <CsvButton spec={shown} name={option.id.replace(" · ", "-")} />}
    >
      {body}
    </DrawerFrame>
  );
}
