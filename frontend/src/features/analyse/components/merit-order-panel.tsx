// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { useMemo } from "react";
import type { CustomSeriesRenderItem, EChartsOption } from "echarts";
import { EChart } from "../../project/components/echart";
import { useChartColors } from "../../project/lib/use-element-chart";
import { useRecordCarrierColors, seriesColor } from "../lib/series-color";
import type { QueryResult } from "../lib/custom-query";
import { formatAmount } from "../lib/format-amount";
import { escapeHtml } from "../lib/escape-html";
import { demandLine, meritOrderExtent, meritOrderOf, type SupplyBlock } from "../lib/merit-order";

const GENERATED = 1;
const AVAILABLE = 0.3;

/** The least height in pixels of a supply block, so that a zero-cost carrier still shows. */
const MIN_BLOCK_HEIGHT = 3;

/** Blocks of width `available` and height `cost` against the step line of demand bids; the generated part of each block is solid, the rest faded. */
export function MeritOrderPanel({ result }: { result: QueryResult }) {
  const colors = useChartColors();
  const recordColors = useRecordCarrierColors();
  const option = useMemo<EChartsOption>(() => {
    const order = meritOrderOf(result);
    const { supply, demand, clearing } = order;
    const extent = meritOrderExtent(order);
    const fill = (block: SupplyBlock, index: number) =>
      seriesColor(block.carrier, index, recordColors);
    const rects =
      (generatedOnly: boolean): CustomSeriesRenderItem =>
      (_params, api) => {
        const index = api.value(0) as number;
        const block = supply[index];
        const width = generatedOnly ? block.generated : block.available;
        const [x0, y] = api.coord([block.start, block.cost]);
        const [x1, base] = api.coord([block.start + width, 0]);
        return {
          type: "rect",
          shape: {
            x: x0,
            y: y <= base ? Math.min(y, base - MIN_BLOCK_HEIGHT) : base,
            width: Math.max(x1 - x0, 0),
            height: Math.max(Math.abs(base - y), MIN_BLOCK_HEIGHT),
          },
          style: { fill: fill(block, index), opacity: generatedOnly ? GENERATED : AVAILABLE },
        };
      };
    const blockData = supply.map((_block, index) => [index]);
    const carriers = [...new Set(supply.map((block) => block.carrier))];
    const legendSeries = carriers.map((carrier) => {
      const first = supply.findIndex((block) => block.carrier === carrier);
      return {
        type: "line" as const,
        name: carrier,
        data: [],
        silent: true,
        itemStyle: { color: fill(supply[first], first) },
      };
    });
    return {
      backgroundColor: "transparent",
      textStyle: { color: colors.text, fontSize: 11, fontFamily: "Inter, sans-serif" },
      grid: { left: 16, right: 24, top: 28, bottom: 28, containLabel: true },
      legend: {
        top: 0,
        data: [...carriers, "Demand"],
        selectedMode: false,
        textStyle: { color: colors.text, fontSize: 11 },
      },
      tooltip: {
        trigger: "item",
        backgroundColor: colors.tooltipBackground,
        borderColor: colors.axisLine,
        textStyle: { color: colors.strongText, fontSize: 11 },
        formatter: (params) => {
          const { seriesIndex, value } = params as unknown as {
            seriesIndex: number;
            value: number[];
          };
          if (seriesIndex > 1) return "";
          const block = supply[value[0]];
          return `${escapeHtml(block.carrier)}<br/>Available ${formatAmount(block.available)} GW<br/>Generated ${formatAmount(block.generated)} GW<br/>${formatAmount(block.cost)} €/MWh`;
        },
      },
      xAxis: {
        type: "value",
        min: 0,
        max: extent.power,
        name: "Cumulative power (GW)",
        nameLocation: "middle",
        nameGap: 24,
        nameTextStyle: { color: colors.text, fontSize: 10 },
        axisLine: { lineStyle: { color: colors.axisLine } },
        axisLabel: { color: colors.text, fontSize: 10, formatter: (v: number) => formatAmount(v) },
        splitLine: { show: false },
      },
      yAxis: {
        type: "value",
        min: extent.priceMin,
        max: extent.priceMax,
        name: result.table.unit === "GW" ? "€/MWh" : result.table.unit,
        nameTextStyle: { color: colors.text, fontSize: 10 },
        axisLabel: { color: colors.text, fontSize: 10, formatter: (v: number) => formatAmount(v) },
        splitLine: { lineStyle: { color: colors.splitLine } },
      },
      series: [
        {
          type: "custom",
          name: "Available",
          renderItem: rects(false),
          data: blockData,
          silent: false,
        },
        { type: "custom", name: "Generated", renderItem: rects(true), data: blockData },
        {
          type: "line",
          name: "Demand",
          showSymbol: false,
          silent: true,
          color: colors.strongText,
          lineStyle: { width: 2 },
          data: demandLine(demand),
          markPoint: clearing
            ? {
                symbolSize: 10,
                label: { show: false },
                itemStyle: { color: colors.strongText },
                data: [{ name: "Market clears", coord: [clearing.volume, clearing.price] }],
              }
            : undefined,
        },
        ...legendSeries,
      ],
    };
  }, [result, colors, recordColors]);
  return <EChart option={option} />;
}
