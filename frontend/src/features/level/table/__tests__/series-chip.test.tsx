// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SeriesChip } from "../cells";
import { useLevelStore, type PickedSeries } from "../../level-store";

vi.mock("../../level-store", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../level-store")>();
  type State = ReturnType<typeof actual.useLevelStore.getState>;
  return {
    ...actual,
    /** The real store, but hooks read its current state, which a server render otherwise skips. */
    useLevelStore: Object.assign(
      <T,>(selector: (state: State) => T) => selector(actual.useLevelStore.getState()),
      actual.useLevelStore,
    ),
  };
});

const series: PickedSeries = {
  entity: "wind 1",
  ctype: "Generator",
  attribute: "p",
  bus: "bus 1",
  unit: "MW",
};

/** The chip's `<button>` tag and its markup. */
function chip() {
  const markup = renderToStaticMarkup(<SeriesChip series={series} hours={8760} />);
  const tag = /<button[^>]*>/.exec(markup)?.[0];
  if (!tag) throw new Error(`no <button> in the chip's markup: ${markup}`);
  return { tag, markup };
}

describe("SeriesChip", () => {
  afterEach(() => useLevelStore.setState({ pickedSeries: [] }));

  it("offers to add a series the chart does not show", () => {
    const { tag } = chip();
    expect(tag).toContain('aria-pressed="false"');
    expect(tag).toContain('title="Add to the chart"');
  });

  it("says its highlight means the chart drawer shows the series", () => {
    const plain = chip().markup;
    useLevelStore.setState({ pickedSeries: [series] });
    const { tag, markup } = chip();
    expect(tag).toContain('aria-pressed="true"');
    expect(tag, "the tooltip explains the highlight colour").toMatch(
      /title="Highlighted because the chart drawer shows this series\. Click to remove it from the chart"/,
    );
    const icon = (html: string) => /<svg[^>]*>.*?<\/svg>/.exec(html)?.[0];
    expect(icon(markup), "a picked chip changes its icon too, not only its colour").not.toBe(
      icon(plain),
    );
  });
});
