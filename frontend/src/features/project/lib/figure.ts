// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { createContext, useState } from "react";
import { init, type ECharts } from "echarts";
import type { Map as MapLibreMap } from "maplibre-gl";

// The charts and maps an element draws on a canvas, as the image of that element reads them.

/** Image pixels per CSS pixel, so an image stays sharp in a document. */
export const FIGURE_SCALE = 2;

export interface Drawing {
  image: HTMLCanvasElement;
  /** CSS pixels the picture is taller than the figure on the page, added below it. */
  extraHeight: number;
}

export interface Figure {
  element: HTMLElement;
  /** False while map tiles load, when a picture would be incomplete. */
  isReady: () => boolean;
  /** What it shows now, at FIGURE_SCALE or sharper. */
  draw: () => Drawing;
  /** The credit its licence asks to keep beside the picture; empty when none. */
  credit: () => string;
}

/** Announces a figure to the element around it, and returns how to take it back. */
export type RegisterFigure = (figure: Figure) => () => void;

export const FigureContext = createContext<RegisterFigure | null>(null);

/** The figures drawn inside a FigureContext given `register`. */
export function useFigures() {
  const [figures, setFigures] = useState<Figure[]>([]);
  const [register] = useState<RegisterFigure>(() => (figure: Figure) => {
    setFigures((current) => [...current, figure]);
    return () => setFigures((current) => current.filter((entry) => entry !== figure));
  });
  return { figures, register };
}

/** The parts of a chart's full option, as ECharts returns it, that a legend of more rows changes. */
interface FullOption {
  legend?: { orient: string; top?: Length }[];
  grid?: Record<"top" | "bottom" | "height", Length>[];
  series?: object[];
}

/** What ECharts draws, as far as finding a legend's entries in it needs. */
interface DrawnGroup {
  __ecComponentInfo?: { mainType: string } | null;
  y: number;
  childrenRef?: () => DrawnGroup[];
  getBoundingRect: () => { y: number; height: number };
}

/** The pixels a value axis's name takes above its plot. */
const AXIS_NAME_ROOM = 26;

/** A chart's legend: the pixels from its first row to its last (0 for one row), and where it ends. */
function legendRows(chart: ECharts): { height: number; bottom: number } {
  const roots = chart.getZr().storage.getRoots() as unknown as DrawnGroup[];
  const legend = roots.find((root) => root.__ecComponentInfo?.mainType === "legend");
  const entries = legend?.childrenRef?.()[0]?.childrenRef?.() ?? [];
  const tops = entries.map((entry) => entry.y);
  if (!legend || tops.length === 0) return { height: 0, bottom: 0 };
  const box = legend.getBoundingRect();
  return {
    height: Math.max(...tops) - Math.min(...tops),
    bottom: legend.y + box.y + box.height,
  };
}

type Length = string | number | null | undefined;

/** A length of a chart `height` high plus `added`, in pixels; one that ECharts works out stays so. */
function inPixels(length: Length, height: number, added = 0) {
  if (length === null || length === undefined || length === "auto") return length;
  const amount = parseFloat(String(length));
  return (String(length).endsWith("%") ? (amount / 100) * height : amount) + added;
}

/**
 * Makes `chart` taller by the room its first legend needs beyond one row, so the plot keeps its size.
 * Returns the pixels it added; `option` is the full option of the chart.
 */
function growForLegend(chart: ECharts, { legend: legends, grid: grids = [] }: FullOption): number {
  const legend = legends?.[0];
  const rows = legendRows(chart);
  if (legend?.orient !== "horizontal" || rows.height === 0) return 0;
  const height = chart.getHeight();
  const isLegendAtTop = typeof legend.top === "number";
  const plotTops = grids.flatMap((grid) => {
    const top = inPixels(grid.top, height);
    return typeof top === "number" ? [top] : [];
  });
  const needed = isLegendAtTop
    ? Math.max(rows.height, rows.bottom + AXIS_NAME_ROOM - Math.min(...plotTops))
    : rows.height;
  const extraHeight = Math.ceil(needed);
  chart.resize({ height: height + extraHeight });
  chart.setOption({
    grid: grids.map((grid) => ({
      ...grid,
      top: inPixels(grid.top, height, isLegendAtTop ? extraHeight : 0),
      bottom: inPixels(grid.bottom, height, isLegendAtTop ? 0 : extraHeight),
      height: inPixels(grid.height, height),
    })),
  });
  return extraHeight;
}

/** Below FIGURE_SCALE: ECharts draws an image sharper than its chart in one go, others in slices of 15 ms. */
const COPY_PIXEL_RATIO = 1;

/**
 * A chart as it looks once it has settled, with every entry of a horizontal legend. ECharts draws
 * a long series on screen over many frames, so this draws a copy off the page in one go, without
 * animation or progressive drawing. The copy is in ECharts' server mode, which paints nothing
 * before the image is asked for. The chart on screen keeps its zoom and its legend page.
 */
function drawChart(chart: ECharts): Drawing {
  const option = chart.getOption() as FullOption;
  const copy = init(document.createElement("div"), null, {
    width: chart.getWidth(),
    height: chart.getHeight(),
    devicePixelRatio: COPY_PIXEL_RATIO,
    ssr: true,
  });
  try {
    copy.setOption({
      ...option,
      animation: false,
      legend: option.legend?.map((legend, index) =>
        index === 0 && legend.orient === "horizontal" ? { ...legend, type: "plain" } : legend,
      ),
      series: option.series?.map((series) => ({ ...series, progressive: 0 })),
    });
    const extraHeight = growForLegend(copy, option);
    return { image: copy.renderToCanvas({ pixelRatio: FIGURE_SCALE }), extraHeight };
  } finally {
    copy.dispose();
  }
}

export function chartFigure(chart: ECharts, element: HTMLElement): Figure {
  return {
    element,
    isReady: () => true,
    draw: () => drawChart(chart),
    credit: () => "",
  };
}

/**
 * Sets the resolution a map draws at (null follows the screen) without its movement events.
 * MapLibre reports a new resolution as a move, which a dashboard would save as an edit.
 */
function setPixelRatioQuietly(map: MapLibreMap, ratio: number | null) {
  map.fire = () => map;
  try {
    map.setPixelRatio(ratio as number);
  } finally {
    Reflect.deleteProperty(map, "fire");
  }
}

/**
 * A map. WebGL drops what it drew once the browser has shown it, so the map draws again and is
 * copied in the same task; the screen never shows the larger drawing.
 */
export function mapFigure(map: MapLibreMap): Figure {
  const copy = () => {
    map.redraw();
    const source = map.getCanvas();
    const canvas = document.createElement("canvas");
    canvas.width = source.width;
    canvas.height = source.height;
    canvas.getContext("2d")?.drawImage(source, 0, 0);
    return { image: canvas, extraHeight: 0 };
  };
  return {
    element: map.getContainer(),
    isReady: () => map.loaded(),
    draw: () => {
      if (map.getPixelRatio() >= FIGURE_SCALE) return copy();
      setPixelRatioQuietly(map, FIGURE_SCALE);
      try {
        return copy();
      } finally {
        setPixelRatioQuietly(map, null);
        map.redraw();
      }
    },
    credit: () =>
      map.getContainer().querySelector(".maplibregl-ctrl-attrib-inner")?.textContent?.trim() ?? "",
  };
}
