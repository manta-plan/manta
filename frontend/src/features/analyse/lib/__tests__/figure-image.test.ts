// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

// @vitest-environment happy-dom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { figureImage, waitUntil, wrapText } from "../figure-image";

const mocks = vi.hoisted(() => ({ snapdom: vi.fn() }));
vi.mock("@zumer/snapdom", () => ({ snapdom: mocks.snapdom }));

/** Every character is one unit wide. */
const wrap = (text: string, maxWidth: number) => wrapText(text, maxWidth, (part) => part.length);

describe("wrapText", () => {
  it.each([
    ["Installed capacity", 40, ["Installed capacity"]],
    ["Installed capacity by carrier", 18, ["Installed capacity", "by carrier"]],
    ["  two   spaces  ", 40, ["two spaces"]],
    ["", 10, []],
    ["abcdefgh", 3, ["abc", "def", "gh"]],
    ["a bcdefgh ij", 4, ["a", "bcde", "fgh", "ij"]],
    ["ab", 0, ["a", "b"]],
  ])("breaks %j at %i", (text, maxWidth, lines) => {
    expect(wrap(text, maxWidth)).toEqual(lines);
  });
});

describe("waitUntil", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it("does not wait for what is already done", async () => {
    await expect(waitUntil(() => true)).resolves.toBe(true);
  });

  it("answers once it is done", async () => {
    let isDone = false;
    const waiting = waitUntil(() => isDone, 1000, 100);
    await vi.advanceTimersByTimeAsync(250);
    isDone = true;
    await vi.advanceTimersByTimeAsync(100);
    await expect(waiting).resolves.toBe(true);
  });

  it("gives up after the timeout", async () => {
    const waiting = waitUntil(() => false, 1000, 100);
    await vi.advanceTimersByTimeAsync(1000);
    await expect(waiting).resolves.toBe(false);
  });

  it("keeps to the timeout when timers run late", async () => {
    const onTime = globalThis.setTimeout;
    vi.stubGlobal("setTimeout", (callback: () => void, ms: number) => onTime(callback, ms * 10));
    const onDone = vi.fn();
    void waitUntil(() => false, 1000, 100).then(onDone);
    await vi.advanceTimersByTimeAsync(1000);
    vi.unstubAllGlobals();
    expect(onDone, "the time that passed counts, not the delay asked for").toHaveBeenCalledWith(
      false,
    );
  });
});

describe("figureImage", () => {
  const IMAGE = new Blob(["png"], { type: "image/png" });
  let card: HTMLElement;
  let body: HTMLElement;
  let legend: HTMLElement;

  beforeEach(() => {
    card = document.createElement("section");
    card.innerHTML = '<div class="body"><p>AC 10 GW</p></div>';
    document.body.append(card);
    body = card.querySelector<HTMLElement>(".body")!;
    legend = card.querySelector("p")!;
    body.getBoundingClientRect = () => new DOMRect(0, 0, 400, 300);
    const context = { measureText: () => ({ width: 1 }) } as Record<string, unknown>;
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(
      new Proxy(context, { get: (target, key: string) => target[key] ?? (() => {}) }) as never,
    );
    vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation((give) => give(IMAGE));
  });
  afterEach(() => {
    vi.restoreAllMocks();
    card.remove();
  });

  /** Saves the element while its chart and legend go from 10 to 20 GW, and says what each showed. */
  async function saveDuringUpdate(updateAt: "import" | "capture") {
    let chart = "AC 10 GW";
    let drawn = "";
    let captured: string | null = "";
    const update = () => {
      chart = "AC 20 GW";
      legend.textContent = "AC 20 GW";
    };
    mocks.snapdom.mockImplementation(async (element: HTMLElement) => {
      if (updateAt === "capture") update();
      await Promise.resolve();
      captured = element.textContent;
      expect(element.isConnected, "styles apply only on the page").toBe(true);
      return { toCanvas: async () => document.createElement("canvas") };
    });
    const saving = figureImage({
      title: "Supply",
      subtitle: "GW",
      body,
      figures: [
        {
          element: document.createElement("div"),
          isReady: () => true,
          draw: () => {
            drawn = chart;
            return { image: document.createElement("canvas"), extraHeight: 0 };
          },
          credit: () => "",
        },
      ],
    });
    if (updateAt === "import") update();
    await expect(saving).resolves.toBe(IMAGE);
    return { drawn, captured };
  }

  it.each(["import", "capture"] as const)(
    "keeps the legend of the chart it drew when the element changes during the %s",
    async (updateAt) => {
      const { drawn, captured } = await saveDuringUpdate(updateAt);
      expect(captured, "chart and legend show the same data").toBe(drawn);
      expect(card.innerHTML, "the page keeps its newer legend and no copy").toBe(
        '<div class="body"><p>AC 20 GW</p></div>',
      );
    },
  );

  it("leaves no copy on the page when the capture fails", async () => {
    mocks.snapdom.mockRejectedValue(new Error("tainted"));
    await expect(figureImage({ title: "", subtitle: "", figures: [], body })).rejects.toThrow(
      "tainted",
    );
    expect(card.children).toHaveLength(1);
  });
});
