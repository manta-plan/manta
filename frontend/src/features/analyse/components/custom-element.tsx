// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { useEffect, useMemo, useState } from "react";
import type { EChartsOption, SeriesOption } from "echarts";
import Map, {
  AttributionControl,
  Layer,
  NavigationControl,
  ScaleControl,
  Source,
  type MapLayerMouseEvent,
} from "react-map-gl/maplibre";
import "../../../utils/maplibre-setup";
import { LuCopy, LuSlidersHorizontal } from "react-icons/lu";
import type { InspectResult } from "../../project/lib/record-results";

/** What an element needs of a result: its id to query, its label to show. */
type ResultRef = Pick<InspectResult, "id" | "label">;
import {
  activeOptions,
  alignedTo,
  extremeMarking,
  extremeMarks,
  markLineAt,
  markerSeries,
  NO_OVERLAYS,
  overlayQueries,
  scalarOf,
  totals,
  valueFor,
  shareOf,
  totalSeries,
  type ChartOptions,
  type OverlayQueries,
} from "../lib/chart-options";
import {
  AGGREGATE_LABELS,
  DEFAULT_QUERY,
  RESOLUTION_LABELS,
  type CustomQuery,
  type Resolution,
  isPlaceholderCondition,
  queryFilteredBy,
  resolvePeriod,
  parseQuerySql,
  querySql,
  type QueryResult,
} from "../lib/custom-query";
import { useInspectFilters } from "../lib/inspect-filters";
import type { ResultTableInfo } from "../lib/result-source";
import {
  useResultCatalogue,
  combineStates,
  useResultQuery,
  type QueryState,
} from "../lib/use-result-data";
import { useRegionFeatures } from "../lib/record-geo";
import { NO_REGIONS, useHasMapRegions } from "../lib/map-availability";
import { BAR_COLOR, useChartColors } from "../../project/lib/use-element-chart";
import { categoryData, type ElementData } from "../lib/element-data";
import { formatAmount, signedAmount } from "../lib/format-amount";
import { escapeHtml } from "../lib/escape-html";
import { edgesOf, sankeyGraph } from "../lib/sankey-graph";
import {
  alignedPair,
  deltaOf,
  HIGHER_COLOR,
  LOWER_COLOR,
  seriesTotal,
  unionLabels,
  unionSeriesNames,
  valueAt,
} from "../lib/run-difference";
import type { CustomItem, CustomElementState } from "../lib/element-sets";
import { useElementColorScheme } from "../lib/element-color-scheme";
import { isConnectionResult, mapLayerStyle, scaleDomain, type MapScale } from "../lib/map-lines";
import { MapLineLayers, MapLineLegend } from "./map-line-layers";
import { LINE_LAYER_ID, useMapLines } from "../lib/use-map-lines";
import type { ViewState } from "../../project/store/types";
import { seriesColor, useRecordCarrierColors } from "../lib/series-color";
import { MeritOrderPanel } from "./merit-order-panel";
import { ViolinPanel } from "./violin-panel";
import { CustomElementEditor } from "./custom-element-editor";
import { canThin } from "../lib/hourly-answer";
import { effectiveAggregate } from "../lib/element-sql";
import { useElementDataDrawer } from "../lib/element-set-context";
import { durationPoints } from "../lib/duration-points";
import { SHEDDING_QUANTITIES } from "../lib/result-queries";
import { EChart } from "../../project/components/echart";
import { Segmented } from "../../../components/segmented";
import { ElementCard } from "./element-card";
import { ElementIconButton } from "./element-icon-button";
import { ElementMessage, ElementNoMap } from "../../../components/element-states";
import { VIRIDIS } from "../../../utils/palette";
import { useBasemapKeys } from "../../basemap/api";
import { cartoRequests } from "../../basemap/basemap";

// An element the user builds from a query of a result table. It draws bars,
// lines, areas, a table, a single number or a bus map, and with a
// comparison it draws the compared result alongside.

const CARTO_BASEMAP_STYLE = {
  dark: "https://basemaps.cartocdn.com/gl/dark-matter-gl-style/style.json",
  light: "https://basemaps.cartocdn.com/gl/positron-gl-style/style.json",
};
/** How a line series of the shedding table is drawn: the firm capacity as a dashed threshold, the shed load as marks only where it is above zero. */
function lineKind(name: string): "threshold" | "marks" | "line" {
  if (name === SHEDDING_QUANTITIES.firm) return "threshold";
  if (name === SHEDDING_QUANTITIES.shed) return "marks";
  return "line";
}

/** The chart to thin the hours of an element for; undefined where one of its marks can be at any hour. A comparison is not thinned either, as it needs the same hours from both results. */
function thinnedChart({ chart, query, options }: CustomItem): "area" | "line" | undefined {
  if (chart === "area") return chart;
  return chart === "line" && query.table !== "shedding_balance" && !options?.extremes
    ? chart
    : undefined;
}

/** The title an element falls back to: "Supply by carrier". */
function customElementTitle(
  state: Pick<CustomElementState, "title" | "query">,
  valueLabel: string,
) {
  if (state.title.trim()) return state.title.trim();
  const [x, series] = state.query.groupBy;
  return `${valueLabel}${x ? ` by ${x.replaceAll("_", " ")}` : ""}${series ? ` and ${series.replaceAll("_", " ")}` : ""}`;
}

/** The periods an element's values cover, for its subtitle: "2050", "2040 and 2050, a year on average", or every period's average year. */
function periodContext(
  item: CustomItem,
  table: ResultTableInfo,
  period: string | null,
  periods: string[],
): string | null {
  if (
    !table.columns.includes("period") ||
    item.query.groupBy.includes("period") ||
    periods.length === 0
  )
    return null;
  const followsFilter = item.query.where.some(
    (condition) => isPlaceholderCondition(condition) && condition.placeholder === "period",
  );
  const picked = item.query.where.flatMap((condition) =>
    !isPlaceholderCondition(condition) &&
    condition.column === "period" &&
    condition.values.length > 0
      ? [condition.values]
      : [],
  );
  const shown =
    followsFilter && period !== null
      ? [period]
      : picked.length > 0
        ? picked
            .map((values) => values.map((value) => resolvePeriod(value, periods)))
            .reduce((kept, values) => kept.filter((value) => values.includes(value)))
        : periods;
  if (shown.length === 1) return shown[0];
  const span =
    shown.length === periods.length
      ? `${periods[0]}–${periods[periods.length - 1]}`
      : shown.join(", ");
  // A sum over several periods is shown as an average year; averages are over all their hours.
  return effectiveAggregate(table.kind, item.query.aggregate) === "sum"
    ? `average year of ${span}`
    : span;
}

/** The smallest and largest of a list of any length (Math.min(...values) overflows the stack on a long one). */
function extent(values: number[]): [number, number] {
  let low = Infinity;
  let high = -Infinity;
  for (const value of values) {
    if (value < low) low = value;
    if (value > high) high = value;
  }
  return [low, high];
}

function valueRange(results: QueryResult[]): [number, number] {
  const values = results
    .flatMap((result) => result.series.flatMap((item) => item.values))
    .filter((value): value is number => value !== null);
  if (values.length === 0) return [0, 1];
  const [low, high] = extent(values);
  return [Math.min(0, low), Math.max(0, high)];
}

/** The values' own span, for a colour scale (a map's), which needn't start at zero. */
function dataRange(results: QueryResult[]): [number, number] {
  const values = results
    .flatMap((result) => result.series.flatMap((item) => item.values))
    .filter((value): value is number => value !== null);
  if (values.length === 0) return [0, 1];
  const [low, high] = extent(values);
  return low === high ? [low - 1, high + 1] : [low, high];
}

function stackedRange(results: QueryResult[]): [number, number] {
  let low = 0;
  let high = 0;
  for (const result of results) {
    result.xLabels.forEach((_, index) => {
      const values = result.series.map((item) => item.values[index] ?? 0);
      high = Math.max(
        high,
        values.filter((value) => value > 0).reduce((sum, value) => sum + value, 0),
      );
      low = Math.min(
        low,
        values.filter((value) => value < 0).reduce((sum, value) => sum + value, 0),
      );
    });
  }
  return [low, high];
}

/** A round number at or above `value`: 1, 2, 2.5 or 5 times a power of ten. */
function niceCeil(value: number) {
  if (value <= 0) return 0;
  const power = 10 ** Math.floor(Math.log10(value));
  const step = [1, 2, 2.5, 5, 10].find((candidate) => value / power <= candidate + 1e-9) ?? 10;
  return step * power;
}

/** The compared run, on the same labels as the run it is drawn beside. */
interface ChartComparison {
  result: QueryResult;
  runLabel: string;
  comparisonLabel: string;
}

const COMPARISON_OPACITY = 0.55;

type OverlayResults = { [Key in keyof OverlayQueries]: QueryResult | null };

/** What the element's options add to its chart: the options in force and the answers of the second queries they asked. */
interface ChartDecor {
  options: ChartOptions;
  overlays: OverlayResults;
  resolution: Resolution | "snapshot";
}

const CAPTURE_MARKER_COLOR = "#e5484d";

function useChartOption(
  result: QueryResult,
  chart: CustomElementState["chart"],
  range: [number, number],
  comparison: ChartComparison | null,
  decor: ChartDecor | null,
): EChartsOption {
  const colors = useChartColors();
  const recordColors = useRecordCarrierColors();
  return useMemo(() => {
    const { table, xColumn, seriesColumn, xLabels, series } = result;
    const isStacked = chart === "stacked-bar" || chart === "area";
    const isLine = chart === "line" || chart === "area";
    const hasLegend = seriesColumn !== null && comparison === null;
    const isTime = xColumn === "snapshot";
    const mainName = (name: string) => (comparison && !seriesColumn ? comparison.runLabel : name);
    const barWidth = comparison ? "46%" : undefined;
    const comparedSeries: SeriesOption[] = comparison
      ? comparison.result.series.flatMap((item, index): SeriesOption[] => {
          const color = seriesColumn ? seriesColor(item.name, index, recordColors) : BAR_COLOR;
          const name = seriesColumn
            ? `${item.name} · ${comparison.comparisonLabel}`
            : comparison.comparisonLabel;
          if (chart === "area") return [];
          if (isLine)
            return [
              {
                type: "line" as const,
                name,
                data: item.values,
                symbol: "none",
                lineStyle: { width: 1.5, color, type: "dashed" as const },
                itemStyle: { color },
              },
            ];
          return [
            {
              type: "bar" as const,
              name,
              data: item.values,
              stack: isStacked ? "comparison" : undefined,
              barWidth: "22%",
              itemStyle: {
                color,
                opacity: COMPARISON_OPACITY,
                borderRadius: isStacked ? 0 : [2, 2, 0, 0],
              },
            },
          ];
        })
      : [];
    const comparedTotal =
      comparison && chart === "area"
        ? [
            {
              type: "line" as const,
              name: comparison.comparisonLabel,
              data: totals(comparison.result),
              symbol: "none",
              lineStyle: { width: 1.5, color: colors.strongText, type: "dashed" as const },
              itemStyle: { color: colors.strongText },
            },
          ]
        : [];
    const marking = { text: colors.text, strongText: colors.strongText };
    const unit = table.unit;
    const options = comparison ? null : decor?.options;
    const marks =
      options?.extremes && decor
        ? extremeMarks(
            result,
            { highest: decor.overlays.highest, lowest: decor.overlays.lowest },
            decor.resolution,
          )
        : [];
    const averagePrice = options?.captureRate
      ? scalarOf(decor?.overlays.averagePrice ?? null)
      : null;
    const rates =
      averagePrice !== null && !seriesColumn
        ? shareOf(series[0]?.values ?? [], averagePrice)
        : null;
    const deltas =
      comparison && !seriesColumn && !isLine
        ? result.series[0]?.values.map((value, index) =>
            deltaOf(value, comparison.result.series[0]?.values[index] ?? null),
          )
        : undefined;
    return {
      backgroundColor: "transparent",
      textStyle: { color: colors.text, fontSize: 11, fontFamily: "Inter, sans-serif" },
      // Room above the plot for the value axis's name and unit.
      grid: { left: 16, right: 16, top: hasLegend ? 52 : 30, bottom: 8, containLabel: true },
      legend: hasLegend
        ? {
            type: "scroll",
            left: 0,
            right: 0,
            top: 4,
            textStyle: { color: colors.text, fontSize: 11 },
            pageTextStyle: { color: colors.text },
            itemWidth: 10,
            itemHeight: 10,
          }
        : undefined,
      tooltip: {
        trigger: "axis",
        enterable: comparison !== null,
        confine: comparison !== null,
        extraCssText: comparison ? "max-height: min(14rem, 40vh); overflow-y: auto;" : undefined,
        axisPointer: { type: isLine ? "line" : "shadow" },
        backgroundColor: colors.tooltipBackground,
        borderColor: colors.axisLine,
        textStyle: { color: colors.strongText, fontSize: 11 },
        valueFormatter: (value) =>
          value === null || value === undefined
            ? "—"
            : `${formatAmount(Number(value))} ${table.unit}`,
      },
      xAxis: {
        type: "category",
        boundaryGap: !isLine,
        data: xLabels,
        axisLine: { lineStyle: { color: colors.axisLine } },
        axisTick: { show: false },
        // Every category keeps its label (turned when they're many); only a time axis thins out.
        axisLabel: isTime
          ? {
              color: colors.text,
              fontSize: 10,
              hideOverlap: true,
              ...(xLabels.length > 48
                ? { formatter: (label: string) => label.replace(/ \d\d:00$/, "") }
                : {}),
            }
          : {
              color: colors.text,
              fontSize: 10,
              interval: 0,
              rotate: xLabels.length > 6 ? 35 : 0,
              width: 96,
              overflow: "truncate",
            },
      },
      yAxis: {
        type: "value",
        // Above the axis, where it's never clipped and prints too.
        name: `${table.valueLabel} [${table.unit}]`,
        nameLocation: "end",
        nameGap: 10,
        nameTextStyle: { color: colors.text, fontSize: 11, align: "left" },
        min: -niceCeil(-range[0]),
        max: niceCeil(range[1]),
        axisLabel: { color: colors.text, fontSize: 10 },
        splitLine: { lineStyle: { color: colors.splitLine } },
      },
      series: [
        ...series.map((item, index) => {
          const color = seriesColumn ? seriesColor(item.name, index, recordColors) : BAR_COLOR;
          const kind = chart === "line" ? lineKind(item.name) : "line";
          return isLine
            ? {
                type: "line" as const,
                name: mainName(item.name),
                data:
                  kind === "marks"
                    ? item.values.map((value) => (value !== null && value > 0 ? value : null))
                    : item.values,
                stack: isStacked ? "total" : undefined,
                symbol: kind === "marks" || xLabels.length <= 1 ? "circle" : "none",
                symbolSize: kind === "marks" ? 8 : 6,
                showAllSymbol: kind === "marks" ? true : ("auto" as const),
                lineStyle: {
                  width: chart === "area" || kind === "marks" ? 0 : 1.5,
                  color,
                  type: kind === "threshold" ? ("dashed" as const) : ("solid" as const),
                },
                areaStyle: chart === "area" ? { color, opacity: 0.9 } : undefined,
                itemStyle: { color },
                ...(index === 0 && marks.length > 0
                  ? extremeMarking(marks, unit, formatAmount, marking)
                  : {}),
              }
            : {
                type: "bar" as const,
                name: mainName(item.name),
                ...(index === 0 && averagePrice !== null
                  ? {
                      markLine: markLineAt([
                        {
                          value: averagePrice,
                          label: `Average price ${formatAmount(averagePrice)} ${unit}`,
                          color: colors.strongText,
                        },
                      ]),
                    }
                  : {}),
                data: rates
                  ? item.values.map((value, position) => ({
                      value,
                      label: {
                        show: rates[position] !== null,
                        position: "top" as const,
                        formatter: `${Math.round(rates[position] ?? 0)}%`,
                        color: colors.text,
                        fontSize: 10,
                      },
                    }))
                  : deltas
                    ? item.values.map((value, position) => {
                        const delta = deltas[position];
                        return {
                          value,
                          label: {
                            show: delta !== null,
                            position: "top" as const,
                            formatter: delta === null ? "" : signedAmount(delta),
                            color:
                              delta === null || delta === 0
                                ? colors.text
                                : delta > 0
                                  ? HIGHER_COLOR
                                  : LOWER_COLOR,
                            fontSize: 10,
                          },
                        };
                      })
                    : item.values,
                stack: isStacked ? "total" : undefined,
                barMaxWidth: 120,
                barWidth,
                barGap: comparison ? "12%" : undefined,
                itemStyle: { color, borderRadius: isStacked ? 0 : [2, 2, 0, 0] },
              };
        }),
        ...comparedSeries,
        ...comparedTotal,
        ...(options?.total && chart === "stacked-bar"
          ? [totalSeries(result, formatAmount, marking)]
          : []),
        ...(options?.capturePriceMarkers && decor?.overlays.capturePrice
          ? [
              markerSeries(
                decor.overlays.capturePrice.table.valueLabel,
                alignedTo(result, decor.overlays.capturePrice),
                CAPTURE_MARKER_COLOR,
              ),
            ]
          : []),
      ] as SeriesOption[],
    };
  }, [result, chart, range, comparison, decor, colors, recordColors]);
}

/** What a comparison chart's bars stand for: the run's wide bar and the comparison's thin one, and for a stacked or grouped chart every series' total with its difference. */
function ComparisonLegend({
  result,
  chart,
  comparison,
}: {
  result: QueryResult;
  chart: CustomElementState["chart"];
  comparison: ChartComparison;
}) {
  const recordColors = useRecordCarrierColors();
  const isBars = chart === "bar" || chart === "stacked-bar";
  const names = isBars && result.seriesColumn ? unionSeriesNames(result, comparison.result) : [];
  const unit = result.table.unit;
  return (
    <div className="text-surface-300 shrink-0 pt-1 text-[11px]">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-0.5">
        <span className="flex items-center gap-1.5">
          <span aria-hidden className="bg-surface-300 h-2.5 w-3 rounded-sm" />
          {comparison.runLabel}
        </span>
        <span className="flex items-center gap-1.5">
          <span aria-hidden className="bg-surface-300/55 h-1.5 w-3 rounded-sm" />
          {comparison.comparisonLabel}
        </span>
      </div>
      {names.length > 0 && (
        <ul className="mt-1 flex flex-wrap gap-x-4 gap-y-0.5 tabular-nums">
          {names.map((name, index) => {
            const [value, compared] = [
              seriesTotal(result, name),
              seriesTotal(comparison.result, name),
            ];
            const delta = deltaOf(value ?? 0, compared ?? 0);
            return (
              <li key={name} className="flex items-center gap-1.5">
                <span
                  aria-hidden
                  className="h-2.5 w-2.5 rounded-sm"
                  style={{ background: seriesColor(name, index, recordColors) }}
                />
                <span className="text-surface-100">{name}</span>
                <span>
                  {value === null ? "—" : formatAmount(value)} {unit}
                </span>
                {delta !== null && (
                  <span
                    style={{
                      color: delta === 0 ? undefined : delta > 0 ? HIGHER_COLOR : LOWER_COLOR,
                    }}
                  >
                    {signedAmount(delta)}
                  </span>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

function ResultChartPanel({
  result,
  chart,
  range,
  comparison,
  decor,
}: {
  result: QueryResult;
  chart: CustomElementState["chart"];
  range: [number, number];
  comparison: ChartComparison | null;
  decor: ChartDecor;
}) {
  const option = useChartOption(result, chart, range, comparison, decor);
  if (!comparison) return <EChart option={option} />;
  return (
    <div className="absolute inset-0 flex flex-col">
      <ComparisonLegend result={result} chart={chart} comparison={comparison} />
      <div className="relative min-h-0 flex-1">
        <EChart option={option} />
      </div>
    </div>
  );
}

function ResultHeatmapPanel({ result }: { result: QueryResult }) {
  const colors = useChartColors();
  const option = useMemo<EChartsOption>(() => {
    const { table, xLabels, series } = result;
    const cells = series.flatMap((item, row) =>
      item.values.flatMap((value, column) => (value === null ? [] : [[column, row, value]])),
    );
    const values = cells.map((cell) => cell[2]);
    const showValues = xLabels.length * series.length <= 60;
    return {
      backgroundColor: "transparent",
      textStyle: { color: colors.text, fontSize: 11, fontFamily: "Inter, sans-serif" },
      grid: { left: 16, right: 16, top: 8, bottom: 44, containLabel: true },
      tooltip: {
        backgroundColor: colors.tooltipBackground,
        borderColor: colors.axisLine,
        textStyle: { color: colors.strongText, fontSize: 11 },
        formatter: (params) => {
          const [column, row, value] = (params as unknown as { value: [number, number, number] })
            .value;
          return `${escapeHtml(series[row].name)} · ${escapeHtml(xLabels[column])}<br/>${formatAmount(value)} ${table.unit}`;
        },
      },
      xAxis: {
        type: "category",
        data: xLabels,
        splitArea: { show: true },
        axisLine: { lineStyle: { color: colors.axisLine } },
        axisTick: { show: false },
        axisLabel: {
          color: colors.text,
          fontSize: 10,
          interval: xLabels.length > 40 ? "auto" : 0,
          rotate: xLabels.length > 6 && xLabels.length <= 40 ? 35 : 0,
          width: 96,
          overflow: "truncate",
        },
      },
      yAxis: {
        type: "category",
        data: series.map((item) => item.name),
        splitArea: { show: true },
        axisLine: { lineStyle: { color: colors.axisLine } },
        axisTick: { show: false },
        axisLabel: { color: colors.text, fontSize: 10, interval: 0 },
      },
      visualMap: {
        min: Math.min(0, extent(values)[0]),
        max: Math.max(1, extent(values)[1]),
        calculable: false,
        orient: "horizontal",
        left: "center",
        bottom: 0,
        itemWidth: 10,
        itemHeight: 120,
        text: [`${table.valueLabel} [${table.unit}]`, ""],
        textStyle: { color: colors.text, fontSize: 10 },
        inRange: { color: [...VIRIDIS] },
      },
      series: [
        {
          type: "heatmap",
          data: cells,
          label: {
            show: showValues,
            fontSize: 10,
            formatter: (params) => formatAmount((params.value as number[])[2]),
          },
          itemStyle: { borderColor: colors.splitLine, borderWidth: 1 },
        },
      ],
    };
  }, [result, colors]);
  return <EChart option={option} />;
}

/** The share of the snapshots a series' value reaches or exceeds, against the value: each series sorted from its largest to its smallest. */
function ResultDurationPanel({ result, decor }: { result: QueryResult; decor: ChartDecor }) {
  const colors = useChartColors();
  const recordColors = useRecordCarrierColors();
  const option = useMemo<EChartsOption>(() => {
    const { table, series, seriesColumn } = result;
    return {
      backgroundColor: "transparent",
      textStyle: { color: colors.text, fontSize: 11, fontFamily: "Inter, sans-serif" },
      grid: { left: 16, right: 24, top: 28, bottom: 24, containLabel: true },
      legend: { type: "scroll", top: 0, textStyle: { color: colors.text, fontSize: 11 } },
      tooltip: {
        trigger: "axis",
        backgroundColor: colors.tooltipBackground,
        borderColor: colors.axisLine,
        textStyle: { color: colors.strongText, fontSize: 11 },
      },
      xAxis: {
        type: "value",
        min: 0,
        max: 100,
        name: "Share of snapshots (%)",
        nameLocation: "middle",
        nameGap: 24,
        nameTextStyle: { color: colors.text, fontSize: 10 },
        axisLine: { lineStyle: { color: colors.axisLine } },
        axisLabel: { color: colors.text, fontSize: 10 },
        splitLine: { show: false },
      },
      yAxis: {
        type: "value",
        name: table.unit,
        nameTextStyle: { color: colors.text, fontSize: 10 },
        axisLabel: { color: colors.text, fontSize: 10, formatter: (v: number) => formatAmount(v) },
        splitLine: { lineStyle: { color: colors.splitLine } },
      },
      series: series.map((item, index) => {
        const color = seriesColumn ? seriesColor(item.name, index, recordColors) : undefined;
        const lines = [
          ...(decor.options.average
            ? [{ value: valueFor(decor.overlays.average, item.name), label: "Average" }]
            : []),
          ...(index === 0 && decor.options.demandWeightedAverage
            ? [
                {
                  value: scalarOf(decor.overlays.demandWeighted),
                  label: "Demand-weighted average",
                  dotted: true,
                },
              ]
            : []),
        ].flatMap((line) =>
          line.value === null
            ? []
            : [
                {
                  value: line.value,
                  label:
                    series.length > 1 && line.label === "Average"
                      ? ""
                      : `${line.label} ${formatAmount(line.value)} ${table.unit}`,
                  color: line.dotted ? colors.strongText : (color ?? BAR_COLOR),
                  dotted: line.dotted,
                },
              ],
        );
        return {
          type: "line" as const,
          name: item.name,
          showSymbol: false,
          lineStyle: { width: 1.5 },
          color,
          ...(lines.length > 0 ? { markLine: markLineAt(lines) } : {}),
          data: durationPoints(item.values),
        };
      }),
    };
  }, [result, decor, colors, recordColors]);
  return <EChart option={option} />;
}

function tableDelta(value: number | null, compared: number | null) {
  const delta = deltaOf(value, compared);
  return delta === null ? "—" : signedAmount(delta);
}

function ResultTablePanel({
  result,
  comparison,
}: {
  result: QueryResult;
  comparison: QueryResult | null;
}) {
  return (
    <div className="absolute inset-0 overflow-auto text-[12px]">
      <table className="w-full border-collapse">
        <thead className="bg-surface-900 text-surface-400 sticky top-0 text-left">
          <tr>
            {result.xColumn && (
              <th className="border-surface-700 border-b px-3 py-1.5 font-medium whitespace-nowrap">
                {result.xColumn}
              </th>
            )}
            {result.series.map((item) => (
              <th
                key={item.name}
                className="border-surface-700 border-b px-3 py-1.5 text-right font-medium whitespace-nowrap"
              >
                {item.name} [{result.table.unit}]
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {result.xLabels.map((label, index) => (
            <tr key={label} className="text-surface-200 hover:bg-surface-800">
              {result.xColumn && (
                <td className="border-surface-800 text-surface-100 border-b px-3 py-1 font-mono whitespace-nowrap">
                  {label}
                </td>
              )}
              {result.series.map((item) => (
                <td
                  key={item.name}
                  className="border-surface-800 text-surface-300 border-b px-3 py-1 text-right whitespace-nowrap tabular-nums"
                >
                  {item.values[index] === null ? "—" : formatAmount(item.values[index]!)}
                  {comparison && (
                    <div className="text-surface-400 text-[11px]">
                      {tableDelta(item.values[index], valueAt(comparison, item.name, label))}
                    </div>
                  )}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function NumberPanel({
  result,
  aggregate,
  runName,
  comparison,
  comparisonName,
}: {
  result: QueryResult;
  aggregate: string;
  runName: string;
  comparison: QueryResult | null;
  comparisonName: string;
}) {
  const value = result.series[0]?.values[0] ?? null;
  const delta = deltaOf(value, comparison?.series[0]?.values[0] ?? null);
  return (
    <div className="absolute inset-0 flex flex-col items-center justify-center gap-1 text-center">
      <div className="text-surface-400 text-[11px] tracking-wide uppercase">
        {aggregate} of {result.table.valueLabel.toLowerCase()}
      </div>
      <div className="text-surface-50 text-[32px] leading-none font-semibold tabular-nums">
        {value === null ? "—" : formatAmount(value)}
        <span className="text-surface-400 ml-1.5 text-[16px] font-medium">{result.table.unit}</span>
      </div>
      {delta !== null ? (
        <div
          className="text-[12px] tabular-nums"
          style={{ color: delta === 0 ? undefined : delta > 0 ? HIGHER_COLOR : LOWER_COLOR }}
        >
          {signedAmount(delta)} vs {comparisonName}
        </div>
      ) : (
        <div className="text-surface-400 text-[12px]">Results of {runName}</div>
      )}
    </div>
  );
}

/** The bounding box of the regions' polygons, as [[west, south], [east, north]]. */
function regionBounds(
  features: { geometry: { coordinates: unknown } }[],
): [[number, number], [number, number]] | null {
  let [west, south, east, north] = [Infinity, Infinity, -Infinity, -Infinity];
  const visit = (value: unknown) => {
    if (!Array.isArray(value)) return;
    if (typeof value[0] === "number" && typeof value[1] === "number") {
      west = Math.min(west, value[0]);
      east = Math.max(east, value[0]);
      south = Math.min(south, value[1]);
      north = Math.max(north, value[1]);
    } else value.forEach(visit);
  };
  features.forEach((feature) => visit(feature.geometry.coordinates));
  return Number.isFinite(west)
    ? [
        [west, south],
        [east, north],
      ]
    : null;
}

/** What a map's hover shows besides the colouring result: both runs' values at the shape. */
export interface MapHover {
  run: QueryResult;
  comparison: QueryResult;
  runLabel: string;
  comparisonLabel: string;
}

const NO_SCALE: MapScale = { diverging: false, domain: null };

export function ResultMapPanel({
  result,
  domain,
  viewState,
  onViewStateChange,
  hover = null,
  diverging = false,
  overlay = null,
  scale = NO_SCALE,
}: {
  result: QueryResult;
  domain: [number, number];
  viewState: ViewState;
  onViewStateChange: (viewState: ViewState) => void;
  hover?: MapHover | null;
  /** Colours the values as differences around zero instead of along one scale. */
  diverging?: boolean;
  /** A second result drawn as coloured lines between locations, over the shapes. */
  overlay?: QueryResult | null;
  scale?: MapScale;
}) {
  const theme = useElementColorScheme();
  const regions = useRegionFeatures();
  const basemapKeys = useBasemapKeys();
  const cartoKey = basemapKeys?.carto_api_key ?? null;
  const transformRequest = useMemo(() => cartoRequests(cartoKey), [cartoKey]);
  const [hovered, setHovered] = useState<{ name: string; value: number | null } | null>(null);
  const [hoveredLine, setHoveredLine] = useState<{
    from: string;
    to: string;
    value: number;
  } | null>(null);
  const linesOnly = isConnectionResult(result);
  const lineResult = linesOnly ? result : overlay;
  const lines = useMapLines(lineResult, scale);
  const areaData = useMemo(() => {
    const values = linesOnly ? [] : (result.series[0]?.values ?? []);
    const valueByBus = new globalThis.Map(
      (linesOnly ? [] : result.xLabels).map((label, index) => [label, values[index] ?? null]),
    );
    return {
      type: "FeatureCollection" as const,
      features: regions.map((area) => ({
        ...area,
        properties: { ...area.properties, value: valueByBus.get(area.properties.name) ?? null },
      })),
    };
  }, [regions, result, linesOnly]);
  // Opens on the record's regions, wherever the main map was.
  const bounds = useMemo(() => regionBounds(areaData.features), [areaData]);
  const [low, high] = domain;
  const span = high - low || 1;
  const combined = !linesOnly && lines !== null;
  const { ramp, label } = mapLayerStyle(
    result.table.valueLabel,
    diverging || scale.diverging,
    combined ? "Locations" : null,
  );
  const lineStyle =
    lineResult &&
    mapLayerStyle(lineResult.table.valueLabel, scale.diverging, combined ? "Lines" : null);
  const fillColor = [
    "case",
    ["==", ["get", "value"], null],
    "rgba(0,0,0,0)",
    [
      "interpolate",
      ["linear"],
      ["get", "value"],
      ...ramp.flatMap((color, index) => [low + (span * index) / (ramp.length - 1), color]),
    ],
  ] as unknown as string;
  const unit = result.table.unit;
  const at = (source: QueryResult, name: string) =>
    source.series[0] ? valueAt(source, source.series[0].name, name) : null;
  const shown = (value: number | null) => (value === null ? "—" : `${formatAmount(value)} ${unit}`);

  const handleMouseMove = (event: MapLayerMouseEvent) => {
    const line = event.features?.find((feature) => feature.layer.id === LINE_LAYER_ID)?.properties;
    setHoveredLine(
      line ? { from: line.from as string, to: line.to as string, value: Number(line.value) } : null,
    );
    const properties = event.features?.find(
      (feature) => feature.layer.id !== LINE_LAYER_ID,
    )?.properties;
    setHovered(
      properties
        ? {
            name: properties.name as string,
            value:
              properties.value === null ||
              properties.value === undefined ||
              properties.value === "null"
                ? null
                : Number(properties.value),
          }
        : null,
    );
  };

  return (
    <div className="absolute inset-0 overflow-hidden">
      {basemapKeys !== undefined && (
        <Map
          {...viewState}
          onLoad={(event) => bounds && event.target.fitBounds(bounds, { padding: 24, duration: 0 })}
          onMove={(event) => onViewStateChange(event.viewState)}
          onMouseMove={handleMouseMove}
          onMouseLeave={() => {
            setHovered(null);
            setHoveredLine(null);
          }}
          interactiveLayerIds={[
            ...(linesOnly ? [] : ["custom-values-fill"]),
            ...(lines ? [LINE_LAYER_ID] : []),
          ]}
          cursor={hovered || hoveredLine ? "pointer" : undefined}
          mapStyle={CARTO_BASEMAP_STYLE[theme]}
          transformRequest={transformRequest}
          cooperativeGestures
          attributionControl={false}
          style={{ position: "absolute", inset: 0 }}
        >
          <Source id="custom-values" type="geojson" data={areaData}>
            <Layer
              id="custom-values-fill"
              type="fill"
              paint={{
                "fill-color": fillColor,
                "fill-opacity": ["case", ["==", ["get", "name"], hovered?.name ?? ""], 0.95, 0.8],
              }}
            />
            <Layer
              id="custom-values-outline"
              type="line"
              paint={{ "line-color": "#ffffff", "line-width": 0.5, "line-opacity": 0.6 }}
            />
          </Source>
          {lines && lineStyle && (
            <MapLineLayers data={lines} ramp={lineStyle.ramp} dark={theme === "dark"} />
          )}
          <NavigationControl position="top-right" showCompass={false} />
          <ScaleControl position="bottom-left" />
          <AttributionControl position="bottom-right" compact />
        </Map>
      )}
      <div className="border-surface-600 bg-surface-900/90 pointer-events-none absolute top-2 left-2 w-44 rounded border px-2 py-1.5 backdrop-blur">
        {!linesOnly && (
          <>
            <div className="text-surface-400 truncate text-[10px] font-medium tracking-wide uppercase">
              {label} [{result.table.unit}]
            </div>
            <div
              className="mt-1 h-2 rounded-sm"
              style={{ background: `linear-gradient(to right, ${ramp.join(", ")})` }}
            />
            <div className="text-surface-400 mt-0.5 flex justify-between text-[10px] tabular-nums">
              <span>{formatAmount(low)}</span>
              <span>{formatAmount(high)}</span>
            </div>
          </>
        )}
        {lines && lineResult && lineStyle && (
          <div className={linesOnly ? "" : "border-surface-700 mt-1.5 border-t pt-1.5"}>
            <MapLineLegend
              data={lines}
              ramp={lineStyle.ramp}
              label={lineStyle.label}
              unit={lineResult.table.unit}
            />
          </div>
        )}
        {hoveredLine && lineResult && (
          <div className="border-surface-700 mt-1.5 border-t pt-1.5 text-[11px]">
            <div className="text-surface-100 truncate font-medium">
              {hoveredLine.from} – {hoveredLine.to}
            </div>
            <div className="text-surface-300 tabular-nums">
              {formatAmount(hoveredLine.value)} {lineResult.table.unit}
            </div>
          </div>
        )}
        {hovered && !linesOnly && (
          <div className="border-surface-700 mt-1.5 border-t pt-1.5 text-[11px]">
            <div className="text-surface-100 truncate font-medium">{hovered.name}</div>
            {hover ? (
              <div className="text-surface-300 tabular-nums">
                <div>
                  {hover.runLabel}: {shown(at(hover.run, hovered.name))}
                </div>
                <div>
                  {hover.comparisonLabel}: {shown(at(hover.comparison, hovered.name))}
                </div>
                <div>
                  Difference:{" "}
                  {tableDelta(at(hover.run, hovered.name), at(hover.comparison, hovered.name))}
                </div>
              </div>
            ) : (
              <div className="text-surface-300 tabular-nums">
                {hovered.value === null ? "Not in the query" : shown(hovered.value)}
              </div>
            )}
          </div>
        )}
      </div>
      {areaData.features.length === 0 && <ElementNoMap reason={NO_REGIONS} />}
    </div>
  );
}

/** A query whose X axis and series are the two ends of a connection: a map draws it as lines. */
function isConnectionQuery(groupBy: string[]) {
  return (groupBy[0] === "bus" || groupBy[0] === "bus0") && groupBy[1] === "bus1";
}

function SankeyPanel({ result }: { result: QueryResult }) {
  const colors = useChartColors();
  const recordColors = useRecordCarrierColors();
  const option = useMemo<EChartsOption>(() => {
    const { nodes, links } = sankeyGraph(edgesOf(result));
    const labels = new globalThis.Map(nodes.map((node) => [node.id, node.label]));
    const unit = result.table.unit;
    const labelNames = [...new Set(nodes.map((node) => node.label))];
    return {
      backgroundColor: "transparent",
      textStyle: { color: colors.text, fontSize: 11, fontFamily: "Inter, sans-serif" },
      tooltip: {
        trigger: "item",
        backgroundColor: colors.tooltipBackground,
        borderColor: colors.axisLine,
        textStyle: { color: colors.strongText, fontSize: 11 },
        formatter: (params) => {
          const item = params as unknown as {
            dataType: string;
            name: string;
            value: number;
            data: { source: string; target: string };
          };
          const amount = `${formatAmount(Number(item.value))} ${unit}`;
          return item.dataType === "edge"
            ? `${escapeHtml(String(labels.get(item.data.source)))} \u2192 ${escapeHtml(String(labels.get(item.data.target)))}: ${amount}`
            : `${escapeHtml(labels.get(item.name) ?? item.name)}: ${amount}`;
        },
      },
      series: [
        {
          type: "sankey",
          left: 8,
          right: 90,
          top: 8,
          bottom: 8,
          nodeAlign: "justify",
          nodeGap: 10,
          emphasis: { focus: "adjacency" },
          lineStyle: { color: "gradient", opacity: 0.45, curveness: 0.5 },
          label: {
            color: colors.strongText,
            fontSize: 11,
            formatter: (params) => labels.get(params.name) ?? params.name,
          },
          data: nodes.map((node) => ({
            name: node.id,
            itemStyle: {
              color: seriesColor(node.label, labelNames.indexOf(node.label), recordColors),
            },
          })),
          links,
        },
      ],
    };
  }, [result, colors, recordColors]);
  return <EChart option={option} />;
}

// Why the chart can't draw this query's shape, if it can't.
function shapeProblem(state: CustomElementState): string | null {
  const [x, series] = state.query.groupBy;
  if (state.chart === "number" && x)
    return "A single number needs a query without GROUP BY. Remove the X axis, or pick another chart.";
  if (state.chart === "map" && !(x === "bus" && !series) && !isConnectionQuery(state.query.groupBy))
    return "A map needs bus on the X axis and no series, or the two ends of a connection (bus and bus1, or bus0 and bus1) as the X axis and the series.";
  if (state.chart === "heatmap" && (!x || !series))
    return "A heat map needs two columns: one for the X axis and one for the series.";
  if (state.chart === "duration" && x !== "snapshot")
    return "A duration curve needs the snapshot on the X axis, and optionally a column for the series.";
  if (state.chart === "merit-order" && (x !== "carrier" || series !== "quantity"))
    return "A merit order needs carrier on the X axis and quantity as the series: use the merit_order table.";
  if (state.chart === "violin" && (x !== "snapshot" || !series))
    return "A violin plot needs the snapshot on the X axis and a column for the series.";
  if (state.chart === "sankey" && (x !== "source" || series !== "target"))
    return "A Sankey diagram needs source on the X axis and target as the series, as in the Energy flows table.";
  if (state.chart !== "number" && state.chart !== "table" && !x)
    return "Pick an X axis to draw this chart, or show it as a single number.";
  return null;
}

function ResultView({
  state,
  result,
  comparison,
  runName,
  comparisonName,
  range,
  decor,
  onMapViewStateChange,
  overlay,
}: {
  state: CustomElementState;
  result: QueryResult;
  comparison: QueryResult | null;
  runName: string;
  comparisonName: string;
  range: [number, number];
  decor: ChartDecor;
  onMapViewStateChange: (viewState: ViewState) => void;
  overlay: QueryResult | null;
}) {
  if (result.series.length === 0)
    return <ElementMessage>No data for the current filters.</ElementMessage>;
  if (state.chart === "table") return <ResultTablePanel result={result} comparison={comparison} />;
  if (state.chart === "number")
    return (
      <NumberPanel
        result={result}
        aggregate={AGGREGATE_LABELS[state.query.aggregate]}
        runName={runName}
        comparison={comparison}
        comparisonName={comparisonName}
      />
    );
  if (state.chart === "heatmap") return <ResultHeatmapPanel result={result} />;
  if (state.chart === "duration") return <ResultDurationPanel result={result} decor={decor} />;
  if (state.chart === "merit-order") return <MeritOrderPanel result={result} />;
  if (state.chart === "violin") return <ViolinPanel result={result} />;
  if (state.chart === "sankey") return <SankeyPanel result={result} />;
  if (state.chart === "map")
    return (
      <ResultMapPanel
        result={result}
        domain={range}
        viewState={state.mapViewState}
        onViewStateChange={onMapViewStateChange}
        overlay={overlay}
        scale={state.mapScale}
        diverging={state.mapScale?.diverging}
        hover={
          comparison && !isConnectionResult(result)
            ? { run: result, comparison, runLabel: runName, comparisonLabel: comparisonName }
            : null
        }
      />
    );
  return (
    <ResultChartPanel
      result={result}
      chart={state.chart}
      range={range}
      decor={decor}
      comparison={
        comparison
          ? { result: comparison, runLabel: runName, comparisonLabel: comparisonName }
          : null
      }
    />
  );
}

// With a comparison: the selected and compared result, then the difference.
function comparisonData(
  result: QueryResult,
  comparison: QueryResult,
  selectedRun: ResultRef,
  comparisonRun: ResultRef,
): ElementData {
  const unit = result.table.unit;
  const columns = [
    result.xColumn ?? "Value",
    ...(result.seriesColumn ? [result.seriesColumn] : []),
    `${selectedRun.label} [${unit}]`,
    `${comparisonRun.label} [${unit}]`,
    `Difference [${unit}]`,
  ];
  const labels = unionLabels(result, comparison);
  const rows = unionSeriesNames(result, comparison).flatMap((name) =>
    labels.map((label) => {
      const value = valueAt(result, name, label);
      const comparedValue = valueAt(comparison, name, label);
      const difference =
        value !== null && comparedValue !== null
          ? Math.round((value - comparedValue) * 1000) / 1000
          : null;
      return [label, ...(result.seriesColumn ? [name] : []), value, comparedValue, difference];
    }),
  );
  return { columns, rows };
}

/** The answers of the second queries a chart's options ask for; a query still loading, or failed, leaves its marks out. */
function useOverlayResults(queries: OverlayQueries, resultId: string): OverlayResults {
  const answer = (state: QueryState) => (state.status === "ready" ? state.data : null);
  const average = answer(useResultQuery(queries.average, resultId));
  const demandWeighted = answer(useResultQuery(queries.demandWeighted, resultId));
  const highest = answer(useResultQuery(queries.highest, resultId));
  const lowest = answer(useResultQuery(queries.lowest, resultId));
  const capturePrice = answer(useResultQuery(queries.capturePrice, resultId));
  const averagePrice = answer(useResultQuery(queries.averagePrice, resultId));
  return useMemo(
    () => ({ average, demandWeighted, highest, lowest, capturePrice, averagePrice }),
    [average, demandWeighted, highest, lowest, capturePrice, averagePrice],
  );
}

/** The value range widened to hold what the options draw beyond the query's own values. */
function widenedRange(range: [number, number], overlays: OverlayResults): [number, number] {
  const extra = [
    ...[overlays.capturePrice, overlays.highest, overlays.lowest].flatMap((result) =>
      (result?.series ?? []).flatMap((item) =>
        item.values.filter((value): value is number => value !== null),
      ),
    ),
    ...(scalarOf(overlays.averagePrice) === null ? [] : [scalarOf(overlays.averagePrice)!]),
  ];
  if (extra.length === 0) return range;
  const [low, high] = extent(extra);
  return [Math.min(range[0], low), Math.max(range[1], high)];
}

export function CustomElement({
  item,
  onChange,
  onDuplicate,
  selectedRun,
  comparisonRun,
  startsEditing,
  builtIn = false,
}: {
  item: CustomItem;
  onChange: (patch: Partial<CustomElementState>) => void;
  onDuplicate: () => void;
  selectedRun: ResultRef;
  comparisonRun: ResultRef | null;
  startsEditing: boolean;
  /** A built-in element: drawn the same, with its editor read-only (changed through "Edit a copy") and no duplicate. */
  builtIn?: boolean;
}) {
  const { tables, periods } = useResultCatalogue();
  const { filters } = useInspectFilters();
  const [isEditing, setEditing] = useState(startsEditing);
  const table = tables.find((entry) => entry.name === item.query.table) ?? null;
  const hasMap = useHasMapRegions();
  const noMap = item.chart === "map" && !hasMap;
  const awaitingSql =
    item.mode === "sql" &&
    JSON.stringify(item.query) === JSON.stringify(DEFAULT_QUERY) &&
    item.sql.trim() !== querySql(item.query).trim();
  const sqlParse = useMemo(
    () => (awaitingSql && tables.length > 0 ? parseQuerySql(item.sql, tables) : null),
    [awaitingSql, item.sql, tables],
  );
  const sqlQuery = sqlParse?.ok ? sqlParse.query : null;
  const isSqlApplied = sqlQuery !== null && JSON.stringify(sqlQuery) === JSON.stringify(item.query);
  useEffect(() => {
    if (sqlQuery && !isSqlApplied) onChange({ query: sqlQuery });
  }, [sqlQuery, isSqlApplied, onChange]);
  const sqlProblem =
    !awaitingSql || isSqlApplied
      ? null
      : sqlParse && !sqlParse.ok
        ? sqlParse.error
        : "Reading the SQL…";
  const problem = sqlProblem
    ? sqlProblem
    : table
      ? noMap
        ? NO_REGIONS
        : shapeProblem(item)
      : `This result has no "${item.query.table}" table. Pick another in the editor.`;
  // Nothing to ask while the query can't be drawn.
  const query = problem ? null : item.query;
  const thinnedFor =
    !comparisonRun && canThin({ query: item.query, filters }) ? thinnedChart(item) : undefined;
  const isDataOpen = useElementDataDrawer()?.isOpen ?? false;
  const primaryState = useResultQuery(query, selectedRun.id, thinnedFor);
  const everyHourState = useResultQuery(thinnedFor && isDataOpen ? query : null, selectedRun.id);
  const comparedState = useResultQuery(query, comparisonRun?.id ?? null);
  const overlayQuery = query && item.chart === "map" ? (item.overlay ?? null) : null;
  const overlayState = useResultQuery(overlayQuery, selectedRun.id);
  const overlayResult = overlayQuery && overlayState.status === "ready" ? overlayState.data : null;
  const result = primaryState.status === "ready" ? primaryState.data : null;
  const comparedData =
    comparisonRun && comparedState.status === "ready" ? comparedState.data : null;
  const pair = useMemo(
    () => (result && comparedData ? alignedPair(result, comparedData) : null),
    [result, comparedData],
  );
  const shown = pair?.primary ?? result;
  const comparison = pair?.other ?? null;
  const loadState = problem
    ? undefined
    : combineStates(
        primaryState,
        overlayQuery
          ? overlayState
          : comparisonRun
            ? comparedState
            : everyHourState.status === "loading"
              ? null
              : everyHourState,
      );
  const results = useMemo(
    () => [shown, comparison].filter((entry): entry is QueryResult => entry !== null),
    [shown, comparison],
  );
  const options = useMemo(
    () => activeOptions(item.chart, item.query, item.options),
    [item.chart, item.query, item.options],
  );
  const overlayDefinitions = useMemo(
    () => (problem ? NO_OVERLAYS : overlayQueries(item.chart, item.query, options, tables)),
    [problem, item.chart, item.query, options, tables],
  );
  const overlays = useOverlayResults(overlayDefinitions, selectedRun.id);
  const decor = useMemo<ChartDecor>(
    () => ({ options, overlays, resolution: item.query.resolution ?? "snapshot" }),
    [options, overlays, item.query.resolution],
  );
  const hasResolution = item.chart === "line" && item.query.groupBy[0] === "snapshot";
  const setResolution = (resolution: Resolution | "snapshot") => {
    const { resolution: _unused, ...rest } = item.query;
    const next: CustomQuery = resolution === "snapshot" ? rest : { ...rest, resolution };
    onChange({ query: next });
  };
  // One value scale for both results, so equal heights and shades mean equal values.
  const range = useMemo(() => {
    const own =
      item.chart === "stacked-bar" || item.chart === "area"
        ? stackedRange(results)
        : item.chart === "map"
          ? item.mapScale
            ? scaleDomain(
                results.flatMap((entry) => entry.series.flatMap((line) => line.values)),
                item.mapScale,
              )
            : dataRange(results)
          : valueRange(results);
    return item.chart === "bar" || item.chart === "stacked-bar" || item.chart === "line"
      ? widenedRange(own, overlays)
      : own;
  }, [results, item.chart, item.mapScale, overlays]);
  const title = customElementTitle(item, table?.valueLabel ?? "Custom chart");

  const everyHour = everyHourState.status === "ready" ? everyHourState.data : null;
  // After a change the thinned hours stay on screen until the new answer is there.
  const tabled = !shown?.isThinned ? shown : comparison ? null : everyHour;
  const data = useMemo<ElementData | null>(() => {
    if (!tabled) return shown ? null : { columns: [], rows: [] };
    if (comparison && comparisonRun)
      return comparisonData(tabled, comparison, selectedRun, comparisonRun);
    return categoryData(
      tabled.xColumn ?? "Value",
      tabled.xLabels,
      tabled.series,
      tabled.table.unit,
    );
  }, [tabled, shown, comparison, selectedRun, comparisonRun]);

  // Only SQL the builder couldn't have written makes it an SQL element; looking at the SQL tab doesn't.
  const isSql = item.sql.trim() !== querySql(item.query).trim();
  const baseSubtitle =
    item.subtitle.trim() ||
    `${AGGREGATE_LABELS[table ? effectiveAggregate(table.kind, item.query.aggregate) : item.query.aggregate]} of ${table?.valueLabel.toLowerCase() ?? "value"}${table ? ` [${table.unit}]` : ""} · ${isSql ? "SQL" : "custom"} element`;
  const shownPeriod = table ? periodContext(item, table, filters.period, periods) : null;
  const withPeriod = shownPeriod ? `${baseSubtitle} · ${shownPeriod}` : baseSubtitle;
  const subtitle =
    comparisonRun && table
      ? `${withPeriod} · ${selectedRun.label} vs ${comparisonRun.label}`
      : withPeriod;
  const setMapViewState = (mapViewState: ViewState) => onChange({ mapViewState });

  return (
    <ElementCard
      title={comparisonRun ? title : `${title}: ${selectedRun.label}`}
      subtitle={subtitle}
      filteredBy={queryFilteredBy(item.query)}
      data={data}
      dataSource={{
        element: title,
        run: selectedRun,
        comparison: comparisonRun,
        query,
      }}
      // A single number needs little room until it's being edited.
      size={isEditing ? "tall" : item.chart === "number" ? "compact" : "regular"}
      loadState={loadState}
      sidePanel={
        isEditing ? (
          <CustomElementEditor
            state={item}
            onChange={onChange}
            onClose={() => setEditing(false)}
            readOnly={builtIn}
          />
        ) : undefined
      }
      action={
        <>
          <ElementIconButton
            icon={LuSlidersHorizontal}
            label={isEditing ? "Close editor" : builtIn ? "How it’s built" : "Edit chart"}
            ariaLabel={
              isEditing ? "Close editor" : builtIn ? `How ${title} is built` : `Edit ${title}`
            }
            pressed={isEditing}
            onClick={() => setEditing((editing) => !editing)}
          />
          {!builtIn && (
            <ElementIconButton
              icon={LuCopy}
              label="Duplicate element"
              ariaLabel={`Duplicate ${title}`}
              onClick={onDuplicate}
            />
          )}
        </>
      }
    >
      {noMap && table ? (
        <ElementNoMap
          reason={NO_REGIONS}
          hint="Pick another chart in the editor, such as a bar chart by bus."
        />
      ) : problem ? (
        <ElementMessage>{problem}</ElementMessage>
      ) : (
        shown && (
          <div className="absolute inset-0 pt-2">
            {hasResolution && (
              <Segmented
                kind="radio"
                ariaLabel="Resolution"
                value={item.query.resolution ?? "snapshot"}
                onChange={setResolution}
                options={(["snapshot", "day", "week"] as const).map((value) => ({
                  value,
                  label: RESOLUTION_LABELS[value],
                }))}
                className="absolute top-2 right-0 z-10"
              />
            )}
            <ResultView
              state={item}
              result={shown}
              comparison={comparison}
              runName={selectedRun.label}
              comparisonName={comparisonRun?.label ?? ""}
              range={range}
              decor={decor}
              onMapViewStateChange={setMapViewState}
              overlay={overlayResult}
            />
          </div>
        )
      )}
    </ElementCard>
  );
}
