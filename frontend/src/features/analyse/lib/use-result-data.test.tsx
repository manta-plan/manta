// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { CustomQuery } from "./custom-query";
import { ElementNearContext } from "./element-visibility";
import { useResultQuery } from "./use-result-data";

const read = vi.hoisted(() => ({ args: [] as (readonly unknown[] | null)[] }));

// useResultQuery is rendered to markup, so what it asks the record for is what these tests read.
vi.mock("../../project/lib/record-data", () => ({
  useRecordData: (_key: string, _handle: unknown, args: readonly unknown[] | null) => {
    read.args.push(args);
    return { data: undefined, error: undefined, isLoading: false, mutate: () => {} };
  },
}));
vi.mock("../../project/store/project-store", () => ({
  useProjectStore: (select: (state: Record<string, unknown>) => unknown) =>
    select({ record: null }),
}));

vi.mock("./carrier-roles", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./carrier-roles")>()),
  useCarrierRoles: () => ({}),
}));

const QUERY: CustomQuery = {
  table: "supply",
  aggregate: "sum",
  groupBy: [],
  where: [],
  orderBy: null,
  limit: null,
};

function Probe({ isThinned = false }) {
  return <p>{useResultQuery(QUERY, "run", isThinned).status}</p>;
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
    renderToStaticMarkup(<Probe isThinned />);
    const [every, thinned] = read.args.slice(-2);
    expect(thinned).not.toEqual(every);
  });
});
