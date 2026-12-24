// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DurationNote, DurationSwitch } from "../chart/controls";
import { asDurationCurve, type ChartSpec, type TimeSpec } from "../chart/spec";
import { useShownSpec } from "../chart/use-shown-spec";
import { useLevelStore } from "../level-store";

vi.mock("../level-store", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../level-store")>();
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

afterEach(() => useLevelStore.setState({ isDurationCurve: false }));

/** A chart of `count` lines over two hours. */
const lines = (count: number): TimeSpec => ({
  kind: "time",
  unit: "GW",
  times: [0, 1],
  weights: [1, 1],
  series: Array.from({ length: count }, (_, index) => ({
    name: `line ${index}`,
    color: "#000",
    values: [1, 2],
  })),
});

const checked = () =>
  /<button[^>]*aria-checked="true"[^>]*>.*?<\/button>/.exec(
    renderToStaticMarkup(<DurationSwitch />),
  )?.[0];

describe("DurationSwitch", () => {
  it("is a named group of buttons, on the time series at first", () => {
    const markup = renderToStaticMarkup(<DurationSwitch />);
    expect(markup).toContain('role="radiogroup" aria-label="Show the chart as"');
    expect(checked()).toContain("Time series");
  });

  it("marks the duration curve once chosen", () => {
    useLevelStore.getState().setDurationCurve(true);
    expect(checked()).toContain("Duration curve");
  });
});

describe("useShownSpec", () => {
  function Kind({ spec }: { spec: ChartSpec }) {
    return useShownSpec(spec)?.kind;
  }
  const kind = (spec: ChartSpec) => renderToStaticMarkup(<Kind spec={spec} />);

  it("follows the choice, and leaves a stack as it is", () => {
    expect(kind(lines(1))).toBe("time");
    useLevelStore.getState().setDurationCurve(true);
    expect(kind(lines(1))).toBe("duration");
    expect(kind({ ...lines(2), stacked: true }), "a stack has no duration curve").toBe("time");
  });
});

describe("DurationNote", () => {
  const note = (spec: ChartSpec) => renderToStaticMarkup(<DurationNote spec={spec} />);

  it("says that several lines are each sorted by their own values", () => {
    expect(note(asDurationCurve(lines(2)))).toContain("Each line is sorted by its own values");
  });

  it("says nothing for one line or a time series", () => {
    expect(note(asDurationCurve(lines(1)))).toBe("");
    expect(note(lines(2))).toBe("");
  });
});
