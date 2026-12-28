// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ElementBody } from "../../../../components/element-states";
import type { CustomQuery } from "../custom-query";
import { ElementNearContext } from "../element-visibility";
import { createFilterBatch, EMPTY_FILTERS, InspectFilterContext } from "../inspect-filters";
import { ResultCatalogueContext, useColumnValues, useResultQuery } from "../use-result-data";

const read = vi.hoisted(() => ({
  cached: false,
  args: [] as (readonly unknown[] | null)[],
  error: undefined as Error | undefined,
  roles: { variable: ["onwind"], shedding: "load" },
}));

// useResultQuery is rendered to markup, so what it asks the record for is what these tests read.
vi.mock("../../../project/lib/record-data", () => ({
  useRecordData: (_key: string, _handle: unknown, args: readonly unknown[] | null) => {
    read.args.push(args);
    return {
      data: read.cached ? { series: [] } : undefined,
      error: read.error,
      isLoading: false,
      mutate: () => {},
    };
  },
}));
vi.mock("../../../project/store/project-store", () => ({
  useProjectStore: (select: (state: Record<string, unknown>) => unknown) =>
    select({ record: null }),
}));

vi.mock("../carrier-roles", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../carrier-roles")>()),
  useCarrierRoles: () => read.roles,
}));

const QUERY: CustomQuery = {
  table: "supply",
  aggregate: "sum",
  groupBy: [],
  where: [],
  orderBy: null,
  limit: null,
};

function Probe({ thinnedFor }: { thinnedFor?: "area" }) {
  const state = useResultQuery(QUERY, "run", thinnedFor);
  return <ElementBody state={state}>Query result</ElementBody>;
}

function render(isNear: boolean | null) {
  read.args = [];
  const probe =
    isNear === null ? (
      <Probe />
    ) : (
      <ElementNearContext.Provider value={isNear}>
        <Probe />
      </ElementNearContext.Provider>
    );
  return renderToStaticMarkup(probe);
}

describe("dashboard filter changes", () => {
  it("holds a cached chart until the other chart has loaded", () => {
    const batch = createFilterBatch();
    const result = { id: "run", label: "Run", revision: "r", scenario: null, scenarioLabel: "" };
    const chart = () =>
      renderToStaticMarkup(
        <InspectFilterContext.Provider value={{ batch, filters: EMPTY_FILTERS, allBuses: [] }}>
          <ResultCatalogueContext.Provider value={{ results: [result], periods: [], tables: [] }}>
            <Probe />
          </ResultCatalogueContext.Provider>
        </InspectFilterContext.Provider>,
      );
    read.cached = true;
    const finish = batch.start();
    expect(chart()).toContain('aria-label="Loading"');
    finish();
    expect(chart()).toContain("Query result");
  });

  it("releases the charts together after the last read finishes or leaves", () => {
    const batch = createFilterBatch();
    const states: boolean[] = [];
    const unsubscribe = batch.subscribe(() => states.push(batch.busy()));
    const first = batch.start();
    const second = batch.start();
    first();
    expect(batch.busy()).toBe(true);
    expect(createFilterBatch().busy()).toBe(false);
    second();
    unsubscribe();
    expect(states).toEqual([true, false]);
  });
});

describe("useResultQuery", () => {
  beforeEach(() => {
    read.cached = false;
    read.args = [];
    read.error = undefined;
  });

  it("asks for nothing while its element is not near the screen, and shows loading", () => {
    expect(render(false)).toContain('aria-label="Loading"');
    expect(read.args.at(-1), "no query is asked for").toBeNull();
  });

  it("asks once its element is near the screen", () => {
    render(true);
    expect(read.args.at(-1)).not.toBeNull();
  });

  it("asks outside a grid that defers its cells", () => {
    render(null);
    expect(read.args.at(-1), "an element in an editor or a print is always near").not.toBeNull();
  });

  it.each([
    "Out of Memory Error: failed to pin block of size 256.0 KiB\nSET threads=X",
    "IO Error: Out of Memory Error: failed to pin block of size 256.0 KiB\nSET threads=X",
    "WebAssembly.Memory.grow(): Maximum memory size exceeded",
    "RangeError: WebAssembly.Memory.grow(): Maximum memory size exceeded",
  ])("offers a retry without showing the memory diagnostic for %s", (message) => {
    read.error = new Error(message);
    const html = render(true);
    expect(html).toContain('role="alert"');
    expect(html).toContain("Not enough memory to load this element.");
    expect(html).toMatch(/<button[^>]*>.*Try again<\/button>/);
    expect(html).not.toContain(message);
    expect(html).not.toContain("SET threads");
  });

  it("keeps other WebAssembly memory diagnostics visible", () => {
    const message = "RangeError: WebAssembly.Memory.grow(): Argument must be non-negative";
    read.error = new Error(message);
    expect(render(true)).toContain(message);
  });

  it("keeps other query diagnostics readable inside the element", () => {
    const detail = `Binder Error: Unknown column "Out of Memory Error: ${"x".repeat(300)}"`;
    read.error = new Error(detail);
    const html = render(true);
    expect(html).toContain("Binder Error: Unknown column");
    expect(html).toContain("x".repeat(300));
    expect(html).toContain("wrap-anywhere");
    expect(html).toContain("overflow-auto");
    expect(html).toContain("Try again");
  });

  it("keeps the fewer hours of a chart apart from every hour of its table", () => {
    renderToStaticMarkup(<Probe />);
    renderToStaticMarkup(<Probe thinnedFor="area" />);
    const [every, thinned] = read.args.slice(-2);
    expect(thinned).not.toEqual(every);
  });
});

function Labels() {
  return <p>{useColumnValues("supply", "carrier", "run")}</p>;
}

describe("useColumnValues", () => {
  it("lists the periods of the catalogue without asking for them", () => {
    const Periods = () => <p>{useColumnValues("supply", "period", "run")?.join(" ")}</p>;
    const catalogue = { results: [], periods: ["2030", "2040"], tables: [] };
    const html = renderToStaticMarkup(
      <ResultCatalogueContext.Provider value={catalogue}>
        <Periods />
      </ResultCatalogueContext.Provider>,
    );

    expect(html).toBe("<p>2030 2040</p>");
    expect(read.args.at(-1), "no list is asked for").toBeNull();
  });

  it("asks again once the project's carrier roles changed", () => {
    renderToStaticMarkup(<Labels />);
    read.roles = { ...read.roles, shedding: "VOLL" };
    renderToStaticMarkup(<Labels />);

    const [before, after] = read.args.slice(-2);
    expect(after).not.toEqual(before);
  });
});
