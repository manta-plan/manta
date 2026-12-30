// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

// @vitest-environment happy-dom

import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { querySql, type CustomQuery } from "../../lib/custom-query";
import type { CustomElementState } from "../../lib/element-sets";
import { queryTableInfo } from "../../lib/record-result-source";
import { BUILT_IN_QUERIES } from "../../lib/result-queries";
import { CustomElementEditor } from "../custom-element-editor";

vi.mock("../../lib/map-availability", () => ({ useHasMapRegions: () => true }));
vi.mock("../../lib/use-shown-result", () => ({ useShownResult: () => ({ id: "result" }) }));
vi.mock("../../lib/use-result-data", () => ({
  useColumnValues: () => null,
  useResultCatalogue: () => ({ tables: BUILT_IN_QUERIES.map(queryTableInfo) }),
}));

const query: CustomQuery = {
  table: "supply",
  aggregate: "max",
  groupBy: ["carrier"],
  where: [{ column: "carrier", values: ["wind"] }],
  orderBy: { by: "value", direction: "desc" },
  limit: 5,
};
const UNREADABLE_SQL = "SELECT * FROM supply";

let root: Root;
let container: HTMLElement;
let state: CustomElementState;

/** The editor on the SQL of `query`, with its changes kept as the element that holds it keeps them. */
function Host() {
  const [current, setCurrent] = useState<CustomElementState>({
    title: "",
    subtitle: "",
    mode: "sql",
    sql: querySql(query),
    query,
    chart: "bar",
    mapViewState: { longitude: 0, latitude: 0, zoom: 1, bearing: 0, pitch: 0 },
  });
  state = current;
  return (
    <CustomElementEditor
      state={current}
      onChange={(patch) => setCurrent((previous) => ({ ...previous, ...patch }))}
      onClose={() => {}}
    />
  );
}

/** The button or tab that reads `text`. */
function button(text: string) {
  const found = [...container.querySelectorAll("button")].find((item) => item.textContent === text);
  if (!found) throw new Error(`No button reads "${text}"`);
  return found;
}

/** Presses the button that reads `text`, which takes the focus first, as in a browser. */
function press(text: string) {
  act(() => {
    button(text).focus();
    button(text).click();
  });
}

function sqlInput() {
  return container.querySelector("textarea");
}

/** Types `sql` over the SQL in the editor. React only sees a value set through the prototype's setter. */
function typeSql(sql: string) {
  const setValue = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!;
  act(() => {
    setValue.call(sqlInput(), sql);
    sqlInput()!.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
  act(() => root.render(<Host />));
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

it("discards SQL the builder can't read and goes back to the builder", () => {
  typeSql(UNREADABLE_SQL);
  press("Builder");

  expect(state.mode, "SQL the builder can't read keeps the SQL editor open").toBe("sql");
  expect(sqlInput()?.value, "the edits stay until they are discarded").toBe(UNREADABLE_SQL);
  expect(container.querySelector('[role="alert"]')?.textContent).toContain(
    "The builder can't read this SQL",
  );

  press("Discard SQL edits and go back");

  expect(state, "the query from before the edits is back").toMatchObject({
    mode: "builder",
    query,
    sql: querySql(query),
  });
  expect(button("Builder").getAttribute("aria-selected")).toBe("true");
  expect(sqlInput(), "the builder replaces the SQL editor").toBeNull();
  expect(container.querySelector('[role="alert"]'), "the error goes with the edits").toBeNull();
  expect(document.activeElement, "the focus moves to the Builder tab").toBe(button("Builder"));

  press("SQL");

  expect(sqlInput()?.value, "the discarded edits don't come back").toBe(querySql(query));
});
