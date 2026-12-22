// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { CustomQuery } from "../custom-query";
import { ElementNearContext } from "../element-visibility";
import { ResultCatalogueContext, useColumnValues, useResultQuery } from "../use-result-data";

const read = vi.hoisted(() => ({
  args: [] as (readonly unknown[] | null)[],
  roles: { variable: ["onwind"], shedding: "load" },
}));

// useResultQuery is rendered to markup, so what it asks the record for is what these tests read.
vi.mock("../../../project/lib/record-data", () => ({
  useRecordData: (_key: string, _handle: unknown, args: readonly unknown[] | null) => {
    read.args.push(args);
    return { data: undefined, error: undefined, isLoading: false, mutate: () => {} };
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
  return <p>{useResultQuery(QUERY, "run", thinnedFor).status}</p>;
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

describe("useResultQuery", () => {
  beforeEach(() => {
    read.args = [];
  });

  it("asks for nothing while its element is not near the screen, and shows loading", () => {
    expect(render(false)).toBe("<p>loading</p>");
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
