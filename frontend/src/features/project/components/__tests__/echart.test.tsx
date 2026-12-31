// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

// @vitest-environment happy-dom

import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { EChart } from "../echart";

const mocks = vi.hoisted(() => ({ setOption: vi.fn() }));
vi.mock("echarts", () => ({
  init: () => ({
    getZr: () => ({ on: () => {} }),
    setOption: mocks.setOption,
    resize: () => {},
    dispose: () => {},
  }),
}));

const container = document.createElement("div");
const root = createRoot(container);
afterEach(() => root.unmount());

/** Renders a chart with a legend beside it, and gives the total on the legend and on the chart once the page changes. */
function totalsAfterRendering(total: string) {
  const seen = new Promise((resolve) => {
    const observer = new MutationObserver(() => {
      observer.disconnect();
      resolve([container.textContent, mocks.setOption.mock.lastCall?.[0].title.text]);
    });
    observer.observe(container, { subtree: true, childList: true, characterData: true });
  });
  root.render(
    <>
      <p>{total}</p>
      <EChart option={{ title: { text: total } }} />
    </>,
  );
  return seen;
}

it("draws a chart in the same step as the legend beside it", async () => {
  expect(await totalsAfterRendering("10 GW"), "on the first render").toEqual(["10 GW", "10 GW"]);
  expect(await totalsAfterRendering("20 GW"), "after newer data").toEqual(["20 GW", "20 GW"]);
});
