// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { type RefObject, useContext, useEffect, useLayoutEffect, useRef } from "react";
import * as echarts from "echarts";
import type { EChartsOption } from "echarts";
import { chartFigure, FigureContext } from "../lib/figure";

// Thin imperative wrapper (init/setOption/resize/dispose) rather than a
// dependency like echarts-for-react — mirrors how MapView drives maplibre
// directly via refs, so the two "external viz library in a React shell"
// integrations in this app follow the same pattern.
// `group` links every chart sharing it via echarts.connect, so hover
// (tooltip/axis pointer), legend toggles and data zoom stay in sync.
// `onCanvasClick` fires for any click on the canvas (not just on a series
// item) with the chart and pixel point, so callers can resolve it against
// the grid themselves — e.g. a click anywhere in a category's column.
// The chart is drawn in layout effects, so it never lags behind the DOM around
// it (a legend, a title) that the same render updated.
export function EChart({
  option,
  className,
  group,
  onCanvasClick,
  instanceRef,
}: {
  option: EChartsOption;
  instanceRef?: RefObject<echarts.ECharts | null>;
  className?: string;
  group?: string;
  onCanvasClick?: (chart: echarts.ECharts, point: [number, number]) => void;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const localRef = useRef<echarts.ECharts | null>(null);
  const chartRef = instanceRef ?? localRef;
  const onCanvasClickRef = useRef(onCanvasClick);
  useEffect(() => {
    onCanvasClickRef.current = onCanvasClick;
  }, [onCanvasClick]);

  useLayoutEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const chart = echarts.init(container);
    chartRef.current = chart;
    chart
      .getZr()
      .on("click", (event) => onCanvasClickRef.current?.(chart, [event.offsetX, event.offsetY]));
    const observer = new ResizeObserver(() => chart.resize());
    observer.observe(container);
    return () => {
      observer.disconnect();
      chart.dispose();
      chartRef.current = null;
    };
  }, [chartRef]);

  const registerFigure = useContext(FigureContext);
  useLayoutEffect(() => {
    if (!chartRef.current || !containerRef.current) return;
    return registerFigure?.(chartFigure(chartRef.current, containerRef.current));
  }, [chartRef, registerFigure]);

  useEffect(() => {
    const chart = chartRef.current;
    if (!chart || !group) return;
    chart.group = group;
    echarts.connect(group);
    return () => {
      chart.group = "";
    };
  }, [chartRef, group]);

  useLayoutEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;
    chart.setOption(option, true);
  }, [chartRef, option]);

  return <div ref={containerRef} className={className ?? "h-full w-full"} />;
}
