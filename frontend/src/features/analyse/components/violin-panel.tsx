// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { useMemo } from "react";
import type { CustomSeriesRenderItem, EChartsOption } from "echarts";
import { EChart } from "../../project/components/echart";
import { BAR_COLOR, useChartColors } from "../../project/lib/use-element-chart";
import type { QueryResult } from "../lib/custom-query";
import { formatAmount } from "../lib/format-amount";
import { escapeHtml } from "../lib/escape-html";
import { violinsOf } from "../lib/violin";

const HALF_BAND = 0.42;

/** One violin per series: the kernel density of its values, a dot at the median, a bar over the middle half, and a dashed line at the mean of all values. */
export function ViolinPanel({ result }: { result: QueryResult }) {
  const colors = useChartColors();
  const option = useMemo<EChartsOption>(() => {
    const { grid, violins, mean, cap, above } = violinsOf(result.series);
    const render: CustomSeriesRenderItem = (_params, api) => {
      const index = api.value(0) as number;
      const violin = violins[index];
      const half = (api.size!([1, 0]) as number[])[0] * HALF_BAND;
      const centre = api.coord([index, grid[0]])[0];
      const left = grid.map((value, step) => [
        centre - violin.density[step] * half,
        api.coord([index, value])[1],
      ]);
      const right = grid
        .map((value, step) => [centre + violin.density[step] * half, api.coord([index, value])[1]])
        .reverse();
      const clamp = (value: number) =>
        api.coord([index, Math.min(Math.max(value, grid[0]), cap)])[1];
      return {
        type: "group",
        children: [
          {
            type: "polygon",
            shape: { points: [...left, ...right] },
            style: { fill: BAR_COLOR, opacity: 0.45, stroke: BAR_COLOR, lineWidth: 1 },
          },
          {
            type: "line",
            shape: {
              x1: centre,
              y1: clamp(violin.lowerQuartile),
              x2: centre,
              y2: clamp(violin.upperQuartile),
            },
            style: { stroke: colors.strongText, lineWidth: 4 },
          },
          {
            type: "circle",
            shape: { cx: centre, cy: clamp(violin.median), r: 3 },
            style: { fill: colors.tooltipBackground, stroke: colors.strongText, lineWidth: 1.5 },
          },
        ],
      };
    };
    return {
      backgroundColor: "transparent",
      textStyle: { color: colors.text, fontSize: 11, fontFamily: "Inter, sans-serif" },
      grid: { left: 16, right: 24, top: 28, bottom: 28, containLabel: true },
      tooltip: {
        trigger: "item",
        backgroundColor: colors.tooltipBackground,
        borderColor: colors.axisLine,
        textStyle: { color: colors.strongText, fontSize: 11 },
        formatter: (params) => {
          const violin = violins[(params as unknown as { value: number[] }).value[0]];
          if (!violin) return "";
          return `${escapeHtml(violin.name)}<br/>Median ${formatAmount(violin.median)} ${result.table.unit}<br/>Middle half ${formatAmount(violin.lowerQuartile)} to ${formatAmount(violin.upperQuartile)}<br/>${violin.count} values`;
        },
      },
      xAxis: {
        type: "category",
        data: violins.map((violin) => violin.name),
        axisLine: { lineStyle: { color: colors.axisLine } },
        axisLabel: { color: colors.text, fontSize: 10, hideOverlap: true },
        axisTick: { show: false },
      },
      yAxis: {
        type: "value",
        min: Math.min(0, ...grid),
        max: Math.max(0, cap),
        name: result.table.unit,
        nameTextStyle: { color: colors.text, fontSize: 10 },
        axisLabel: { color: colors.text, fontSize: 10, formatter: (v: number) => formatAmount(v) },
        splitLine: { lineStyle: { color: colors.splitLine } },
      },
      graphic:
        above > 0
          ? [
              {
                type: "text",
                right: 24,
                top: 0,
                style: {
                  text: `${above} ${above === 1 ? "value" : "values"} above ${formatAmount(cap)} not shown`,
                  fill: colors.text,
                  fontSize: 10,
                },
              },
            ]
          : [],
      series: [
        {
          type: "custom",
          renderItem: render,
          data: violins.map((_violin, index) => [index]),
          clip: true,
          markLine:
            mean === null
              ? undefined
              : {
                  silent: true,
                  symbol: "none",
                  lineStyle: { type: "dashed", color: colors.text },
                  label: {
                    formatter: `Mean ${formatAmount(mean)}`,
                    color: colors.text,
                    fontSize: 10,
                  },
                  data: [{ yAxis: mean }],
                },
        },
      ],
    };
  }, [result, colors]);
  return <EChart option={option} />;
}
