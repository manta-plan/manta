// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

// @vitest-environment happy-dom

import { act, useContext, useEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { Tooltip } from "@base-ui/react/tooltip";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { LoadState } from "../../../../components/element-states";
import { FigureContext, type Figure } from "../../../project/lib/figure";
import { useProjectStore } from "../../../project/store/project-store";
import { ElementCard } from "../element-card";

const mocks = vi.hoisted(() => ({
  figureImage: vi.fn(),
  downloadFile: vi.fn(),
  showToast: vi.fn(),
}));
vi.mock("../../lib/figure-image", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../lib/figure-image")>()),
  figureImage: mocks.figureImage,
}));
vi.mock("../../lib/download-file", () => ({ downloadFile: mocks.downloadFile }));
vi.mock("../../../../utils/toasts", () => ({ showToast: mocks.showToast }));

const READY: LoadState = { status: "ready", isRefreshing: false };
const REFRESHING: LoadState = { status: "ready", isRefreshing: true };
const IMAGE = new Blob(["png"], { type: "image/png" });

let root: Root;
let container: HTMLElement;
let isDrawn = true;

/** Stands in for a chart: it registers a figure while it is on the page, as EChart does. */
function Chart() {
  const register = useContext(FigureContext);
  useEffect(() => {
    const figure: Figure = {
      element: document.createElement("div"),
      isReady: () => isDrawn,
      draw: () => ({ image: document.createElement("canvas"), extraHeight: 0 }),
      credit: () => "",
    };
    return register?.(figure);
  }, [register]);
  return <div>chart</div>;
}

function render(loadState: LoadState, children = <Chart />, title = "Supply") {
  root.render(
    <Tooltip.Provider>
      <ElementCard
        title={`${title}: Base · #14`}
        subtitle="GW"
        data={null}
        dataSource={{
          element: title,
          run: { id: "r1", label: "Base · #14" },
          comparison: null,
          query: null,
        }}
        loadState={loadState}
      >
        {children}
      </ElementCard>
    </Tooltip.Provider>,
  );
}
const show = (...shown: Parameters<typeof render>) => act(() => render(...shown));

const button = () =>
  container.querySelector<HTMLButtonElement>('button[aria-label*=" image of "]') ?? null;
const click = () => act(async () => button()?.click());
const wait = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.useFakeTimers();
  vi.clearAllMocks();
  mocks.figureImage.mockResolvedValue(IMAGE);
  isDrawn = true;
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  act(() => useProjectStore.setState({ isEditingLayout: false }));
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("downloads the chart under the name its CSV has", async () => {
  show(READY);
  expect(button()?.getAttribute("aria-label")).toBe("Download image of Supply: Base · #14");
  await click();
  expect(mocks.figureImage).toHaveBeenCalledWith(
    expect.objectContaining({ title: "Supply: Base · #14", subtitle: "GW" }),
  );
  expect(mocks.downloadFile).toHaveBeenCalledExactlyOnceWith("Supply_Base_14.png", IMAGE);
  expect(mocks.showToast).not.toHaveBeenCalled();
});

it.each<[string, LoadState]>([
  ["loads", { status: "loading" }],
  ["failed", { status: "error", error: "Boom", retry: () => {} }],
])("has no button while the element %s, also when a chart was there before", (_name, state) => {
  show(READY);
  expect(button(), "the chart can be saved").not.toBeNull();
  show(state);
  expect(button(), "there is no chart to save").toBeNull();
});

it("has no button for an element that draws no chart", () => {
  show(READY, <table />);
  expect(button()).toBeNull();
});

it("has no button while the layout is edited", () => {
  show(READY);
  act(() => useProjectStore.setState({ isEditingLayout: true }));
  expect(button()).toBeNull();
});

it("waits for newer data and saves that, under its own title", async () => {
  show(REFRESHING);
  await click();
  await wait(500);
  expect(mocks.figureImage, "the old chart is not saved").not.toHaveBeenCalled();
  expect(button()?.getAttribute("aria-label")).toBe("Saving image of Supply: Base · #14");
  await click();
  show(READY, <Chart />, "Demand");
  await wait(100);
  expect(mocks.downloadFile, "a second click does not save twice").toHaveBeenCalledExactlyOnceWith(
    "Demand_Base_14.png",
    IMAGE,
  );
});

it("says so when the chart does not finish", async () => {
  isDrawn = false;
  show(READY);
  await click();
  await wait(10_000);
  expect(mocks.downloadFile).not.toHaveBeenCalled();
  expect(mocks.showToast.mock.calls[0]?.[0].title).toBe("“Supply: Base · #14” is still loading");
  expect(button()?.getAttribute("aria-label"), "it can be tried again").toMatch(/^Download/);
});

it("says so when the image cannot be made, and can be tried again", async () => {
  mocks.figureImage.mockRejectedValueOnce(new Error("no canvas"));
  show(READY);
  await click();
  expect(mocks.downloadFile).not.toHaveBeenCalled();
  expect(mocks.showToast.mock.calls[0]?.[0].title).toBe(
    "Couldn't save an image of “Supply: Base · #14”",
  );
  await click();
  expect(mocks.downloadFile).toHaveBeenCalledOnce();
});

it("stops quietly when the element leaves the page", async () => {
  isDrawn = false;
  show(READY);
  await click();
  act(() => root.render(null));
  await wait(20_000);
  expect(mocks.figureImage).not.toHaveBeenCalled();
  expect(mocks.showToast).not.toHaveBeenCalled();
});

it.each([
  ["is made", () => IMAGE],
  ["fails", () => Promise.reject(new Error("no canvas"))],
])("stops quietly when the image %s after the element left the page", async (_name, outcome) => {
  let settle = () => {};
  const settled = new Promise<void>((resolve) => (settle = resolve));
  mocks.figureImage.mockReturnValueOnce(settled.then(outcome));
  show(READY);
  await click();
  expect(mocks.figureImage, "the image is being made").toHaveBeenCalledOnce();
  act(() => root.render(null));
  await act(async () => settle());
  expect(mocks.downloadFile, "nothing is saved for a removed element").not.toHaveBeenCalled();
  expect(mocks.showToast, "nothing is said about a removed element").not.toHaveBeenCalled();
});

it("saves the title on the page, also right after it changed", async () => {
  isDrawn = false;
  show(READY);
  await click();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", false);
  const titleOnPage = new Promise((resolve) => {
    const observer = new MutationObserver(() => {
      observer.disconnect();
      isDrawn = true;
      vi.advanceTimersByTime(100);
      resolve(container.querySelector(".truncate")?.textContent);
    });
    observer.observe(container, { subtree: true, childList: true, characterData: true });
  });
  render(READY, <Chart />, "Demand");
  expect(await titleOnPage).toBe("Demand: Base · #14");
  await vi.waitFor(() => expect(mocks.figureImage).toHaveBeenCalled());
  expect(mocks.figureImage.mock.calls[0]?.[0].title, "the image has the title of its chart").toBe(
    "Demand: Base · #14",
  );
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
});
