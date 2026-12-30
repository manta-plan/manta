// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

// @vitest-environment happy-dom

import { init, type ECharts, type EChartsOption } from "echarts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { chartFigure } from "../figure";

const WIDTH = 400;
const HEIGHT = 300;
const names = (count: number) => Array.from({ length: count }, (_, index) => `carrier ${index}`);

/** What each canvas had written on it: the text and its colour. */
const written = new Map<HTMLCanvasElement, { text: string; colour: string }[]>();
/** How many rectangles each canvas had drawn on it. */
const rectangles = new Map<HTMLCanvasElement, number>();
let chart: ECharts;

/** A drawing context that notes texts and rectangles, as happy-dom has none; a character is 6 pixels wide. */
function fakeContext(canvas: HTMLCanvasElement) {
  const texts: { text: string; colour: string }[] = [];
  written.set(canvas, texts);
  const state: Record<string, unknown> = { canvas, fillStyle: "" };
  const addRectangles = (count: number) =>
    rectangles.set(canvas, (rectangles.get(canvas) ?? 0) + count);
  const methods: Record<string, unknown> = {
    measureText: (text: string) => ({ width: text.length * 6 }),
    fillText: (text: string) => texts.push({ text, colour: String(state.fillStyle) }),
    rect: () => addRectangles(1),
    drawImage: (source: HTMLCanvasElement) => {
      texts.push(...(written.get(source) ?? []));
      addRectangles(rectangles.get(source) ?? 0);
    },
  };
  return new Proxy(state, {
    get: (target, key: string) =>
      methods[key] ?? (key in target ? target[key] : () => ({ addColorStop: () => {} })),
  });
}

function show(count: number, option: EChartsOption = {}) {
  chart.setOption({
    animation: false,
    legend: { type: "scroll", left: 0, right: 0, top: 4, inactiveColor: "#ccc" },
    grid: { left: 16, right: 16, top: 52, bottom: 8 },
    xAxis: { type: "category", data: ["AC", "H2"] },
    yAxis: { type: "value", min: 0, max: 100 },
    series: names(count).map((name) => ({ type: "bar", name, stack: "one", data: [1, 2] })),
    ...option,
  });
}

/** The picture of the chart, the text on it, and where its copy put 0 and 100 of the value axis. */
function draw() {
  const plots: number[][] = [];
  const prototype = Object.getPrototypeOf(chart) as ECharts;
  const original = prototype.dispose;
  const dispose = vi.spyOn(prototype, "dispose").mockImplementation(function (this: ECharts) {
    plots.push([0, 100].map((value) => this.convertToPixel({ yAxisIndex: 0 }, value)));
    original.call(this);
  });
  const { image, extraHeight } = chartFigure(chart, document.createElement("div")).draw();
  dispose.mockRestore();
  return { extraHeight, texts: written.get(image) ?? [], plot: plots[0] };
}

const plotOnScreen = () => [0, 100].map((value) => chart.convertToPixel({ yAxisIndex: 0 }, value));

beforeEach(() => {
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(
    function (this: HTMLCanvasElement) {
      return fakeContext(this) as never;
    },
  );
  chart = init(document.createElement("div"), null, {
    width: WIDTH,
    height: HEIGHT,
    devicePixelRatio: 1,
  });
});

afterEach(() => {
  chart.dispose();
  written.clear();
  rectangles.clear();
  vi.restoreAllMocks();
});

describe("chartFigure", () => {
  it.each([["scroll"], ["plain"]] as const)("writes every entry of a long %s legend", (type) => {
    show(40, { legend: { type, left: 0, right: 0, top: 4 } });
    const { texts, extraHeight } = draw();
    const shown = texts.map((entry) => entry.text);
    expect(shown, "no entry is left to a page nobody can turn").toEqual(
      expect.arrayContaining(names(40)),
    );
    expect(
      shown.filter((text) => /^\d+\/\d+$/.test(text)),
      "no page number",
    ).toEqual([]);
    expect(extraHeight, "the picture grows for the added rows").toBeGreaterThan(100);
  });

  it("moves the plot below the legend and keeps its size", () => {
    show(40);
    const { plot, extraHeight } = draw();
    expect(plot).toEqual(plotOnScreen().map((y) => y + extraHeight));
  });

  it("keeps the axis name clear of the legend where the chart has no room between them", () => {
    show(40);
    const roomy = draw();
    show(40, { grid: { left: 16, right: 16, top: 28, bottom: 8 } });
    const tight = draw();
    expect(tight.plot, "the plot keeps its size").toEqual(
      plotOnScreen().map((y) => y + tight.extraHeight),
    );
    expect(tight.plot[1], "the plot starts lower than the added rows alone put it").toBeGreaterThan(
      28 + roomy.extraHeight,
    );
  });

  it("adds the room below the plot for a legend at the bottom", () => {
    show(40, {
      legend: { type: "scroll", left: 0, right: 0, bottom: 4 },
      grid: { left: 16, right: 16, top: "10%", bottom: 40 },
    });
    const { plot, extraHeight } = draw();
    expect(extraHeight).toBeGreaterThan(100);
    expect(plot, "the plot stays where it is").toEqual(plotOnScreen());
  });

  it("keeps an entry the user switched off greyed out", () => {
    show(40);
    chart.dispatchAction({ type: "legendUnSelect", name: "carrier 30" });
    const { texts } = draw();
    const colourOf = (name: string) => texts.find((entry) => entry.text === name)?.colour;
    expect(colourOf("carrier 30")).toBe("#ccc");
    expect(colourOf("carrier 31")).not.toBe("#ccc");
  });

  it("leaves the chart on screen as it was", () => {
    show(40);
    chart.dispatchAction({ type: "legendScroll", scrollDataIndex: 10, legendId: undefined });
    const before = JSON.stringify(chart.getOption());
    const heard = vi.fn();
    for (const event of ["rendered", "finished", "legendselectchanged", "legendscroll", "datazoom"])
      chart.on(event, heard);
    const setOption = vi.spyOn(chart, "setOption");
    draw();
    expect(JSON.stringify(chart.getOption()), "same legend page, zoom and choices").toBe(before);
    expect([chart.getWidth(), chart.getHeight()]).toEqual([WIDTH, HEIGHT]);
    expect(setOption).not.toHaveBeenCalled();
    expect(heard).not.toHaveBeenCalled();
  });

  it.each([
    ["its legend fits one row", 2, {}],
    ["it has no legend", 40, { legend: undefined }],
  ])("adds no room when %s", (_name, count, option) => {
    show(count, option);
    const { plot, extraHeight } = draw();
    expect(extraHeight).toBe(0);
    expect(plot, "the plot stays where it is").toEqual(plotOnScreen());
  });

  it("draws every cell of a long heatmap right after its data is set, however slow the drawing", () => {
    let now = 0;
    const clock = vi.spyOn(Date, "now").mockReturnValue(now);
    const days = 365;
    const hours = 24;
    chart.setOption({
      xAxis: { type: "category", data: names(days) },
      yAxis: { type: "category", data: names(hours) },
      visualMap: { show: false, min: 0, max: hours },
      series: {
        type: "heatmap",
        data: Array.from({ length: days * hours }, (_, index) => [
          index % days,
          Math.floor(index / days),
          Math.floor(index / days),
        ]),
      },
    });
    clock.mockImplementation(() => now++);
    const figure = chartFigure(chart, document.createElement("div"));
    expect(figure.isReady(), "the button need not wait for the chart on screen").toBe(true);
    expect(
      rectangles.get(figure.draw().image),
      "no cell is left to a frame the screen has yet to draw",
    ).toBe(days * hours);
  });
});
