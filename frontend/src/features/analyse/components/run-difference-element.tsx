// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { useMemo, useState } from "react";
import type { EChartsOption } from "echarts";
import { Segmented } from "../../../components/segmented";
import { FormSelect } from "../../../components/form-select";
import { ElementMessage, ElementNoMap } from "../../../components/element-states";
import { EChart } from "../../project/components/echart";
import { useChartColors } from "../../project/lib/use-element-chart";
import { useProjectStore } from "../../project/store/project-store";
import type { ViewState } from "../../project/store/types";
import {
  DIFFERENCE_OPTIONS,
  DIFFERENCE_VIEWS,
  differenceOption,
  type DifferenceView,
} from "../lib/difference-options";
import type { QueryResult } from "../lib/custom-query";
import { signedAmount } from "../lib/format-amount";
import { NO_REGIONS, useHasMapRegions } from "../lib/map-availability";
import {
  alignedPair,
  byMagnitude,
  deltaColor,
  differenceOf,
  energyBySign,
  hasNoDifference,
  HIGHER_COLOR,
  LOWER_COLOR,
  overTheWeekSentence,
  splitBySign,
  stepHours,
  totalsDifference,
  unionLabels,
} from "../lib/run-difference";
import { combineStates, useResultQuery } from "../lib/use-result-data";
import { categoryData, type ElementData } from "../lib/element-data";
import { ResultMapPanel } from "./custom-element";
import { ElementCard } from "./element-card";

interface RunRef {
  id: string;
  label: string;
}

const NO_DATA: ElementData = { columns: [], rows: [] };

function DifferenceKey({ runLabel }: { runLabel: string }) {
  return (
    <div className="text-surface-300 flex items-center gap-3 text-[11px]">
      <span className="flex items-center gap-1.5">
        <span aria-hidden className="h-2.5 w-2.5 rounded-sm" style={{ background: HIGHER_COLOR }} />
        Higher in {runLabel}
      </span>
      <span className="flex items-center gap-1.5">
        <span aria-hidden className="h-2.5 w-2.5 rounded-sm" style={{ background: LOWER_COLOR }} />
        Lower in {runLabel}
      </span>
    </div>
  );
}

function useDifferenceOption(
  view: DifferenceView,
  labels: string[],
  series: { name: string; values: (number | null)[] }[],
  unit: string,
  xColumn: string | null,
): EChartsOption {
  const colors = useChartColors();
  return useMemo(() => {
    const isTime = view === "time";
    const values = series[0]?.values ?? [];
    const { positive, negative } = splitBySign(values);
    const formatter = (value: unknown) =>
      value === null || value === undefined ? "—" : `${signedAmount(Number(value))} ${unit}`;
    return {
      backgroundColor: "transparent",
      textStyle: { color: colors.text, fontSize: 11, fontFamily: "Inter, sans-serif" },
      grid: { left: 16, right: 16, top: 30, bottom: 8, containLabel: true },
      tooltip: {
        trigger: "axis",
        axisPointer: { type: isTime ? "line" : "shadow" },
        backgroundColor: colors.tooltipBackground,
        borderColor: colors.axisLine,
        textStyle: { color: colors.strongText, fontSize: 11 },
        valueFormatter: formatter,
      },
      xAxis: {
        type: "category",
        boundaryGap: !isTime,
        data: labels,
        axisLine: { onZero: true, lineStyle: { color: colors.axisLine } },
        axisTick: { show: false },
        axisLabel: isTime
          ? {
              color: colors.text,
              fontSize: 10,
              hideOverlap: true,
              ...(labels.length > 48
                ? { formatter: (label: string) => label.replace(/ \d\d:00$/, "") }
                : {}),
            }
          : {
              color: colors.text,
              fontSize: 10,
              interval: 0,
              rotate: labels.length > 6 ? 35 : 0,
              width: 96,
              overflow: "truncate",
              margin: 8,
            },
      },
      yAxis: {
        type: "value",
        name: `${xColumn === "snapshot" ? "Difference in power" : "Difference"} [${unit}]`,
        nameLocation: "end",
        nameGap: 10,
        nameTextStyle: { color: colors.text, fontSize: 11, align: "left" },
        axisLabel: { color: colors.text, fontSize: 10 },
        splitLine: { lineStyle: { color: colors.splitLine } },
      },
      series: isTime
        ? [
            {
              type: "line" as const,
              name: "Higher",
              data: positive,
              symbol: "none",
              lineStyle: { width: 0 },
              areaStyle: { color: HIGHER_COLOR, opacity: 0.85 },
              itemStyle: { color: HIGHER_COLOR },
            },
            {
              type: "line" as const,
              name: "Lower",
              data: negative,
              symbol: "none",
              lineStyle: { width: 0 },
              areaStyle: { color: LOWER_COLOR, opacity: 0.85 },
              itemStyle: { color: LOWER_COLOR },
            },
          ]
        : [
            {
              type: "bar" as const,
              name: "Difference",
              barMaxWidth: 64,
              data: values.map((value) => ({
                value,
                itemStyle: {
                  color: deltaColor(value) ?? colors.axisLine,
                  borderRadius: (value ?? 0) < 0 ? [0, 0, 2, 2] : [2, 2, 0, 0],
                },
              })),
              label: {
                show: true,
                position: "top" as const,
                color: colors.text,
                fontSize: 10,
                formatter: (item: { value?: unknown }) =>
                  item.value === null || item.value === undefined
                    ? ""
                    : signedAmount(Number(item.value)),
              },
            },
          ],
    };
  }, [view, labels, series, unit, xColumn, colors]);
}

function DifferenceChart({
  view,
  difference,
  runLabel,
}: {
  view: "bars" | "time";
  difference: QueryResult;
  runLabel: string;
}) {
  const option = useDifferenceOption(
    view,
    difference.xLabels,
    difference.series,
    difference.table.unit,
    difference.xColumn,
  );
  const energy =
    view === "time"
      ? energyBySign(difference.series[0]?.values ?? [], stepHours(difference.xLabels))
      : null;
  return (
    <div className="absolute inset-0 flex flex-col">
      {energy && (
        <div className="text-surface-200 shrink-0 text-[12px] tabular-nums">
          {overTheWeekSentence(energy, runLabel)}
        </div>
      )}
      <div className="relative min-h-0 flex-1">
        <EChart option={option} />
      </div>
    </div>
  );
}

/** Built-in element that draws only how the selected run differs from the comparison run. */
export function RunDifferenceElement({
  selectedRun,
  comparisonRun,
}: {
  selectedRun: RunRef;
  comparisonRun: RunRef | null;
}) {
  const [view, setView] = useState<DifferenceView>("bars");
  const [choices, setChoices] = useState<Partial<Record<DifferenceView, string>>>({});
  const [mapViewState, setMapViewState] = useState<ViewState>(
    () => useProjectStore.getState().viewState,
  );
  const option = differenceOption(view, choices[view]);
  const hasMap = useHasMapRegions();
  const noMap = view === "map" && !hasMap;
  const query = comparisonRun && !noMap ? option.query : null;
  const primaryState = useResultQuery(query, selectedRun.id);
  const comparedState = useResultQuery(query, comparisonRun?.id ?? null);
  const result = primaryState.status === "ready" ? primaryState.data : null;
  const compared = comparedState.status === "ready" ? comparedState.data : null;

  const shown = useMemo(() => {
    if (!result || !compared) return null;
    const pair = alignedPair(result, compared);
    if (view === "time") {
      const labels = unionLabels(result, compared);
      const values = totalsDifference(result, compared);
      return {
        pair,
        difference: { ...pair.primary, xLabels: labels, series: [{ name: "Difference", values }] },
      };
    }
    const difference = differenceOf(pair.primary, pair.other);
    return { pair, difference: view === "bars" ? byMagnitude(difference) : difference };
  }, [result, compared, view]);

  const data = useMemo(
    () =>
      shown
        ? categoryData(
            shown.difference.xColumn ?? "Value",
            shown.difference.xLabels,
            shown.difference.series,
            shown.difference.table.unit,
          )
        : NO_DATA,
    [shown],
  );
  const loadState =
    comparisonRun && !noMap ? combineStates(primaryState, comparedState) : undefined;
  const difference = shown?.difference ?? null;
  const unit = difference?.table.unit;
  const largest = difference
    ? Math.max(
        ...difference.series.flatMap((item) => item.values.map((value) => Math.abs(value ?? 0))),
        0,
      )
    : 0;

  return (
    <ElementCard
      title="Difference between runs"
      subtitle={
        comparisonRun
          ? `${unit ? `${unit} · ` : ""}${selectedRun.label} − ${comparisonRun.label}`
          : "Select two runs to compare"
      }
      data={data}
      loadState={loadState}
    >
      {!comparisonRun ? (
        <ElementMessage>
          Select two runs to compare: a result and a comparison, in the pickers above.
        </ElementMessage>
      ) : (
        <div className="absolute inset-0 flex flex-col gap-2 pt-2">
          <div className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-2">
            <Segmented
              ariaLabel="View"
              value={view}
              options={DIFFERENCE_VIEWS}
              onChange={setView}
            />
            <div className="flex items-center gap-2">
              <span className="text-surface-400 text-[11px]">What to compare</span>
              <div className="w-56">
                <FormSelect
                  ariaLabel="What to compare"
                  value={option.id}
                  options={DIFFERENCE_OPTIONS[view].map(({ id, label }) => ({ value: id, label }))}
                  onValueChange={(id) => setChoices((current) => ({ ...current, [view]: id }))}
                />
              </div>
            </div>
            <div className="ml-auto">
              <DifferenceKey runLabel={selectedRun.label} />
            </div>
          </div>
          <div className="relative min-h-0 flex-1">
            {noMap ? (
              <ElementNoMap
                reason={NO_REGIONS}
                hint="Pick another view, such as bars by carrier."
              />
            ) : !shown || !difference ? null : difference.series.length === 0 ? (
              <ElementMessage>No data for the current filters.</ElementMessage>
            ) : hasNoDifference(difference) ? (
              <ElementMessage>No difference between these runs.</ElementMessage>
            ) : view === "map" ? (
              <ResultMapPanel
                result={difference}
                domain={[-(largest || 1), largest || 1]}
                viewState={mapViewState}
                onViewStateChange={setMapViewState}
                diverging
                hover={{
                  run: shown.pair.primary,
                  comparison: shown.pair.other,
                  runLabel: selectedRun.label,
                  comparisonLabel: comparisonRun.label,
                }}
              />
            ) : (
              <DifferenceChart view={view} difference={difference} runLabel={selectedRun.label} />
            )}
          </div>
        </div>
      )}
    </ElementCard>
  );
}
