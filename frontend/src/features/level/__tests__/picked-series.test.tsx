// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { pickedFileName, pickInfos } from "../chart/attributes";
import { AttributesView } from "../chart/attributes-view";
import type { ChartSpec } from "../chart/spec";
import { InFullscreen } from "../fullscreen/fullscreen-context";
import { LevelPageContext } from "../level-page-context";
import { useLevelStore, type PickedSeries } from "../level-store";
import { ChartAll } from "../table/data-table";

const drawn = vi.hoisted(() => ({
  specs: [] as ChartSpec[],
  /** Each picked series' values, in pick order; the rest count up from their position. */
  values: [] as (number | null)[][],
}));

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
vi.mock("../use-level-data", () => ({
  useLevelData: (name: string, _scope: unknown, args: readonly unknown[] | null) => {
    const axis = { times: [0, 3_600_000], weights: [1, 1] };
    if (name === "level-chart-axis") return { status: "ready", data: axis, refreshing: false };
    if (name !== "level-chart-picked") return { status: "loading", refreshing: false };
    const queries = JSON.parse(String(args?.[0])) as unknown[];
    const values = queries.map((_, index) => drawn.values[index] ?? [index, index + 1]);
    return { status: "ready", data: { axis, values }, refreshing: false };
  },
}));
vi.mock("../chart/spec-chart", () => ({
  SpecChart: ({ spec }: { spec: ChartSpec }) => {
    drawn.specs.push(spec);
    return null;
  },
}));

const series = (
  attribute: string,
  entity: string,
  unit: string | null,
  bus: string | null = null,
  ctype = "Generator",
): PickedSeries => ({ entity, ctype, attribute, bus, unit });

const wind = series("p_max_pu", "wind", "per unit");
const load = series("p_set", "town", "MW", null, "Load");
const many = (count: number) =>
  Array.from({ length: count }, (_, index) => series("p_set", `load ${index}`, "MW", null, "Load"));

/** The drawer's Attributes mode on Inspect, with `picks` picked. */
function markup(picks: PickedSeries[]) {
  drawn.specs.length = 0;
  useLevelStore.getState().setPickedSeries(picks);
  return renderToStaticMarkup(
    <LevelPageContext.Provider
      value={{
        level: { kind: "all-entities" },
        stage: "inspect",
        result: null,
        scope: { level: { kind: "all-entities" }, period: "2030", timeWindow: null },
        openLevel: () => {},
      }}
    >
      <InFullscreen.Provider value={false}>
        <AttributesView inspect />
      </InFullscreen.Provider>
    </LevelPageContext.Provider>,
  );
}

beforeEach(() => {
  vi.stubGlobal("window", { innerHeight: 1000, addEventListener: () => {} });
});
afterEach(() => {
  drawn.values = [];
  useLevelStore.setState(useLevelStore.getInitialState());
  vi.unstubAllGlobals();
});

describe("a mix of picked series in the drawer", () => {
  it("shows them side by side in the table the store keeps chosen", () => {
    useLevelStore.getState().setPickedShape("table");
    const html = markup([wind, load]);
    const headers = [...html.matchAll(/<th scope="col".*?<\/th>/g)].map(([header]) =>
      [...header.matchAll(/>([^<]+)/g)].map(([, text]) => text).join(""),
    );
    expect(headers, "a column per series, in pick order").toEqual([
      "Time",
      "p_max_pu · wind [per unit]",
      "p_set · town [MW]",
    ]);
  });

  it("draws one plot per unit, and names a missing one", () => {
    const html = markup([wind, load, series("status", "wind", null)]);
    expect(drawn.specs.map((spec) => spec.unit)).toEqual(["per unit", "MW", ""]);
    expect(html).toContain(">No unit</span>");
  });

  it("names the mix in the attribute picker, not the first pick's attribute", () => {
    const picker = (picks: PickedSeries[]) =>
      /<button[^>]*aria-label="Attribute".*?<\/button>/.exec(markup(picks))?.[0];
    expect(picker([wind, load])).toContain("2 attributes");
    expect(picker([wind])).toContain("Generator · p_max_pu");
  });

  it("counts the line threshold per unit", () => {
    const html = markup([wind, ...many(13)]);
    const [perUnit, power] = drawn.specs;
    expect(perUnit, "one series stays a line").toMatchObject({ series: [{}] });
    expect(power, "13 series are a distribution").toMatchObject({ distribution: { count: 13 } });
    expect(html.split('aria-label="Remove ').length - 1, "only the lines have chips").toBe(1);
    expect(html, "a distribution has no duration curve").not.toContain("Duration curve");
  });

  it("keeps the duration curve while the series of another unit have no values", () => {
    drawn.values = [
      [1, 2],
      [null, null],
    ];
    useLevelStore.getState().setDurationCurve(true);
    expect(markup([wind, load])).toContain("Duration curve");
    expect(drawn.specs[0].kind).toBe("duration");
  });
});

describe("pickInfos of a mix", () => {
  it("adds the bus where the attribute and entity are the same", () => {
    const labels = pickInfos(
      [
        series("p", "plant", "MW", "b1"),
        series("p", "plant", "MW", "b2"),
        series("p", "wind", "MW", "b1"),
      ],
      undefined,
    ).map((info) => info.label);
    expect(labels).toEqual(["p · plant · b1", "p · plant · b2", "p · wind"]);
  });

  it("gives no two lines of one plot the same colour", () => {
    const perUnit = Array.from({ length: 11 }, (_, index) =>
      series("p_max_pu", `gen ${index}`, "per unit"),
    );
    const [first, ...rest] = many(12);
    const infos = pickInfos([first, ...perUnit, ...rest], undefined);
    const colors = infos.filter((info) => info.unit === "MW").map((info) => info.color);
    expect(new Set(colors).size, "12 lines, 12 colours, though 23 series are picked").toBe(12);
  });
});

describe("pickedFileName", () => {
  const name = (...picks: PickedSeries[]) => pickedFileName(pickInfos(picks, undefined));

  it("names one series, or the attribute that all of them share", () => {
    expect(name(wind)).toBe("p_max_pu-wind");
    expect(name(...many(2))).toBe("p_set-picked");
  });

  it("names no attribute for a mix", () => {
    expect(name(wind, load)).toBe("series-picked");
  });
});

describe("ChartAll", () => {
  const button = () =>
    renderToStaticMarkup(
      <ChartAll
        column={{
          key: "profile",
          header: "p_max_pu",
          kind: "series",
          value: () => null,
          render: () => null,
          series: (entity: string) => series("p_max_pu", entity, "per unit"),
        }}
        rows={["wind", "solar"]}
      />,
    );

  it("is on while the chart shows every series, not while it shows picked ones", () => {
    useLevelStore.setState({
      chartMode: "attributes",
      chartAttribute: "Generator · p_max_pu",
      chartAggregation: "all",
    });
    expect(button()).toContain('aria-pressed="true"');
    useLevelStore.getState().togglePickedSeries(load);
    useLevelStore.getState().togglePickedSeries(wind);
    expect(button(), "a mix is charted").toContain('aria-pressed="false"');
  });
});
