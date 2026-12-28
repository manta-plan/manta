// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SeriesTable, type SeriesColumn } from "../chart/series-table";
import { ChartSpaceContext } from "../chart/use-chart-height";
import { InFullscreen } from "../fullscreen/fullscreen-context";

const HOUR = 3_600_000;
const START = Date.UTC(2013, 0, 1);

const hours = (count: number) => Array.from({ length: count }, (_, index) => START + index * HOUR);

const column = (label: string, values: (number | null)[]): SeriesColumn => ({
  label,
  unit: "MW",
  color: "#5699ff",
  values,
});

/** The table's markup on the page, in a drawer body that gives `space`. */
function markup(times: number[], columns: SeriesColumn[], space: number | null = 480) {
  return renderToStaticMarkup(
    <InFullscreen.Provider value={false}>
      <ChartSpaceContext.Provider value={space}>
        <SeriesTable times={times} columns={columns} />
      </ChartSpaceContext.Provider>
    </InFullscreen.Provider>,
  );
}

const count = (html: string, pattern: RegExp) => html.match(pattern)?.length ?? 0;

describe("SeriesTable", () => {
  beforeEach(() => {
    vi.stubGlobal("window", { innerHeight: 1000 });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("renders only the visible window of a year of hours", () => {
    const times = hours(8760);
    const html = markup(times, [
      column(
        "p_set · load",
        times.map((_, index) => index),
      ),
    ]);
    expect(count(html, /<td class="[^"]*sticky/g), "464px of 24px rows and 10 rows over").toBe(30);
    expect(html, "the first hour").toContain("1 Jan 00:00");
    expect(html, "an hour far below the window").not.toContain("31 Dec 23:00");
    expect(html, "one spacer row holds the height of the 8,730 rows below").toContain(
      `<tr style="height:${8730 * 24}px" aria-hidden="true"></tr>`,
    );
  });

  it("starts from the space less its margin, and from 260px without space", () => {
    expect(markup(hours(3), []), "480 - 16").toContain('style="height:464px"');
    expect(markup(hours(3), [], null), "a body that doesn't scroll").toContain(
      'style="height:260px"',
    );
  });

  it("marks every header as a column header and names the table", () => {
    const html = markup(hours(2), [column("p_set · load", [1, 2]), column("p_set · wind", [3, 4])]);
    expect(count(html, /<th /g), "Time and two series").toBe(3);
    expect(count(html, /<th scope="col"/g), "every header has the scope").toBe(3);
    expect(html).toContain('<caption class="sr-only">');
  });

  it("is as wide as its columns, with Time held at the left", () => {
    const html = markup(hours(1), [column("p_set · load", [1])]);
    expect(html, "no full-width table").not.toMatch(/<table class="[^"]*w-full/);
    expect(html, "the Time header sticks").toMatch(/<th scope="col" class="[^"]*sticky left-0/);
    expect(html, "the Time cells stick").toMatch(/<td class="[^"]*sticky left-0/);
  });

  it("shows a dash for a null or missing value", () => {
    const html = markup(hours(3), [column("p_set · load", [1.5, null])]);
    expect(count(html, />—<\/td>/g), "the null and the hour past the values' end").toBe(2);
    expect(html).toContain(">1.5</td>");
  });

  it("renders the header alone without snapshots", () => {
    const html = markup([], [column("p_set · load", [])]);
    expect(html).toContain("<tbody></tbody>");
  });
});
