// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { useMemo } from "react";
import type { EChartsOption } from "echarts";
import { useAppStore, type Theme } from "../../home/store";

// Shared look for the inspection elements. Literal hex, not CSS vars —
// echarts paints to canvas (see ChartCard.tsx).

export const BAR_COLOR = "#5699ff";

export const CARRIER_COLORS: Record<string, string> = {
  "solar-pv-utility": "#f9d002",
  "solar-pv-rooftop": "#ffea80",
  "Onshore Wind": "#235ebc",
  "offwind-ac": "#6895dd",
  "offwind-dc": "#74c6f2",
  biomass: "#dd88cc",
  "run of river": "#3dbfb0",
  "electricity distribution grid": "#97ad8c",
  "H2 pipeline": "#f081dc",
  "land transport oil": "#aaaaaa",
  DC: "#8a1caf",
  AC: "#70af1d",
  nuclear: "#ff8c00",
  gas: "#e05b09",
  "H2 Electrolysis": "#ff29d9",
  "gas boiler": "#db6a25",
  "Fischer-Tropsch": "#3a4a1c",
  "heat pump": "#e6a55f",
  "hydro-phs": "#08ad97",
  "hydro-phs-pure": "#51dbcc",
  hydro: "#298c81",
  "Battery Storage": "#ace37f",
  "home battery": "#80c944",
  "H2 Store": "#bf13a0",
};

// Shared, not value.toLocaleString(undefined, options): that builds a formatter on every call.
const ONE_DECIMAL = new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 });

export function formatValue(value: number) {
  return ONE_DECIMAL.format(value);
}

/** The chart colours of a theme. Its text colours reach WCAG AA on every panel. */
export function chartColors(theme: Theme) {
  return {
    text: theme === "dark" ? "#a0b6ca" : "#475569",
    axisLine: theme === "dark" ? "#2c4763" : "#cbd5e1",
    splitLine: theme === "dark" ? "#16253a" : "#f1f5f9",
    tooltipBackground: theme === "dark" ? "#0b1522" : "#ffffff",
    strongText: theme === "dark" ? "#e6eef6" : "#0f172a",
    higherText: theme === "dark" ? "#5699ff" : "#1d51c2",
    lowerText: theme === "dark" ? "#f2a541" : "#8a4b00",
  };
}

export function useChartColors() {
  const theme = useAppStore((s) => s.theme);
  return useMemo(() => chartColors(theme), [theme]);
}

type ChartColors = ReturnType<typeof useChartColors>;

const ZOOM_ACCENT = "#5699ff";

/**
 * The zoom slider's end handles: a grip 12px wide and 34px tall, drawn in a
 * 28x40 box. The two lone points (0,0 and 28,40) draw nothing but set the
 * box, and echarts hit-tests a handle by its box, so the grab area is
 * 28x40px, wider than the grip. Sized by ZOOM_HANDLE_HEIGHT (px).
 */
export const ZOOM_HANDLE_ICON =
  "path://M0,0M28,40" +
  "M8,6a3,3 0 0 1 3,-3h6a3,3 0 0 1 3,3v28a3,3 0 0 1 -3,3h-6a3,3 0 0 1 -3,-3Z" +
  "M12,14V26M16,14V26";
export const ZOOM_HANDLE_HEIGHT = 40;
const ZOOM_SLIDER_HEIGHT = 32;
const ZOOM_SLIDER_BOTTOM = 6;

const MIN_VISIBLE_INTERVALS = 3;

export function canZoomTime(times: number[]) {
  return times.length > MIN_VISIBLE_INTERVALS + 1 && times[0] !== times.at(-1);
}

function minimumSpan(count: number) {
  return (100 * MIN_VISIBLE_INTERVALS) / (count - 1);
}

export function timeWindow(
  start: number,
  end: number,
  action: "in" | "out" | "reset",
  times: number[],
) {
  if (action === "reset" || !canZoomTime(times)) return { start: 0, end: 100 };
  const span = end - start;
  const minSpan = minimumSpan(times.length);
  const width = action === "in" ? Math.max(minSpan, span / 2) : Math.min(100, span * 2);
  let center = (start + end) / 2;
  if (action === "in") {
    if (span <= minSpan + Number.EPSILON * 100) return { start, end };
    const duration = times[times.length - 1] - times[0];
    const middle = times[0] + (center / 100) * duration;
    const nearest = times.reduce((a, b) => (Math.abs(b - middle) < Math.abs(a - middle) ? b : a));
    const position = ((nearest - times[0]) / duration) * 100;
    if (Math.abs(position - center) > width / 3) center = position;
  }
  const left = Math.max(0, Math.min(100 - width, center - width / 2));
  return { start: left, end: left + width };
}

export function timeZoom(
  colors: ChartColors,
  times: number[],
): { dataZoom?: EChartsOption["dataZoom"]; gridBottom: number } {
  if (!canZoomTime(times)) return { gridBottom: 8 };
  const minSpan = minimumSpan(times.length);
  const inside = {
    type: "inside",
    zoomOnMouseWheel: "ctrl",
    moveOnMouseWheel: false,
    moveOnMouseMove: true,
    minSpan,
  } as const;
  if (times.length <= 48) return { gridBottom: 8, dataZoom: [{ ...inside, filterMode: "none" }] };
  return {
    // The handles stand out past the slider by half their extra height; keep
    // the plot 12px clear of them.
    gridBottom: ZOOM_SLIDER_BOTTOM + (ZOOM_SLIDER_HEIGHT + ZOOM_HANDLE_HEIGHT) / 2 + 12,
    dataZoom: [
      inside,
      {
        type: "slider",
        minSpan,
        height: ZOOM_SLIDER_HEIGHT,
        bottom: ZOOM_SLIDER_BOTTOM,
        borderColor: colors.axisLine,
        fillerColor: "rgba(86, 153, 255, 0.18)",
        // Ends resize (ew-resize cursor); the window between them moves (grab).
        handleIcon: ZOOM_HANDLE_ICON,
        handleSize: ZOOM_HANDLE_HEIGHT,
        handleStyle: { color: colors.tooltipBackground, borderColor: colors.text, borderWidth: 1 },
        moveHandleStyle: { color: colors.axisLine },
        emphasis: {
          handleStyle: { color: ZOOM_ACCENT, borderColor: colors.strongText, borderWidth: 1.5 },
        },
        dataBackground: {
          lineStyle: { color: colors.text, opacity: 0.5 },
          areaStyle: { color: colors.text, opacity: 0.12 },
        },
        selectedDataBackground: {
          lineStyle: { color: ZOOM_ACCENT },
          areaStyle: { color: ZOOM_ACCENT, opacity: 0.2 },
        },
        textStyle: { color: colors.text, fontSize: 10 },
        brushSelect: false,
      },
    ],
  };
}
