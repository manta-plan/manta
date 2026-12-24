// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useLevelStore } from "../../level-store";
import type { TableColumn } from "../columns";
import { DataTable } from "../data-table";
import type { useColumnResize } from "../use-column-resize";
import { MAX_WIDTH, MIN_WIDTH } from "../use-column-widths";

type Handle = ReturnType<typeof useColumnResize>;

const handles = vi.hoisted(() => [] as unknown[]);

vi.mock("../use-column-resize", async (importOriginal) => {
  const original = await importOriginal<typeof import("../use-column-resize")>();
  return {
    ...original,
    useColumnResize: (options: Parameters<typeof original.useColumnResize>[0]) => {
      const handle = original.useColumnResize(options);
      handles.push(handle);
      return handle;
    },
  };
});

const STORAGE_KEY = "level-table-column-widths";
const MEASURED = 150;

interface Load {
  entity: string;
  peak: number;
}

const columns: TableColumn<Load>[] = [
  {
    key: "entity",
    header: "Entity",
    kind: "text",
    value: (row) => row.entity,
    render: (row) => row.entity,
  },
  {
    key: "attr:p_set",
    header: "p_set [MW]",
    kind: "number",
    value: (row) => row.peak,
    render: (row) => String(row.peak),
  },
];
const rows: Load[] = [{ entity: "Manchester load", peak: 1200 }];

let stored: Map<string, string>;
let writes: number;
const onOpenRow = vi.fn();

function render(shownColumns = columns) {
  handles.length = 0;
  const html = renderToString(
    <DataTable
      title="Entities"
      noun="entities"
      columns={shownColumns}
      rows={rows}
      rowKey={(row) => row.entity}
      onOpenRow={onOpenRow}
    />,
  );
  return { html, handles: handles as Handle[] };
}

/** An event on a handle whose header is `MEASURED` wide, with pointer capture that works. */
function eventOn<E>(event: Record<string, unknown>) {
  let isCaptured = event.type === "pointermove";
  return {
    button: 0,
    pointerId: 1,
    preventDefault: vi.fn(),
    currentTarget: {
      closest: () => ({ getBoundingClientRect: () => ({ width: MEASURED }) }),
      setPointerCapture: () => (isCaptured = true),
      hasPointerCapture: () => isCaptured,
    },
    ...event,
  } as unknown as E;
}

const press = (handle: Handle, clientX: number, button = 0) =>
  handle.onPointerDown(eventOn({ clientX, button }));
const move = (handle: Handle, clientX: number) =>
  handle.onPointerMove(eventOn({ type: "pointermove", clientX }));
const key = (handle: Handle, name: string, modifiers = {}) =>
  handle.onKeyDown(eventOn({ key: name, ...modifiers }));
const saved = () => JSON.parse(stored.get(STORAGE_KEY) ?? "{}") as Record<string, number>;

beforeEach(() => {
  stored = new Map();
  writes = 0;
  onOpenRow.mockClear();
  vi.stubGlobal("localStorage", {
    getItem: (name: string) => stored.get(name) ?? null,
    setItem: (name: string, value: string) => {
      writes += 1;
      stored.set(name, value);
    },
  });
});
afterEach(() => vi.unstubAllGlobals());

describe("DataTable column widths", () => {
  it("keeps every column automatic until one is resized", () => {
    const { html } = render();
    expect(html, "no width is set on the table").not.toMatch(/--column-[\w-]+:/);
    expect(html, "the header falls back to its width in characters").toContain(
      "min-width:var(--column-entity, 17ch)",
    );
    expect(html, "the cell falls back to its limit in characters").toContain(
      "max-width:var(--column-entity, 40ch)",
    );
    expect(html, "no filler column").not.toContain("<td aria-hidden");
    expect(html, "no tooltip is added").not.toContain('title="Manchester load"');
  });

  it("labels a separator per column, outside the header's buttons", () => {
    const { html } = render();
    const [, separator] = html.match(/<div role="separator"[^>]*>/g) ?? [];
    expect(separator).toContain('aria-label="Resize column p_set [MW]"');
    expect(separator).toContain('aria-orientation="vertical"');
    expect(separator).toContain('tabindex="0"');
    expect(separator).toContain(`aria-valuemin="${MIN_WIDTH}"`);
    expect(separator).toContain(`aria-valuemax="${MAX_WIDTH}"`);
    expect(html, "a button around the handle would sort on a drag").not.toMatch(
      /<button(?:(?!<\/button>).)*role="separator"/,
    );
  });

  it("sets the dragged column's width only, once, and neither sorts nor opens a row", () => {
    const sort = useLevelStore.getState().columnSort;
    const [entity] = render().handles;
    press(entity, 500);
    move(entity, 540);
    move(entity, 600);
    expect(writes, "nothing is stored during the drag").toBe(0);
    entity.onLostPointerCapture();
    expect(writes, "one write at the end").toBe(1);
    expect(saved()).toEqual({ Entity: MEASURED + 100 });
    expect(useLevelStore.getState().columnSort).toBe(sort);
    expect(onOpenRow).not.toHaveBeenCalled();
  });

  it("sets no width for a click, a jitter, a secondary button or a move without a press", () => {
    const [entity] = render().handles;
    move(entity, 900);
    press(entity, 500);
    move(entity, 502);
    entity.onLostPointerCapture();
    press(entity, 500, 2);
    move(entity, 700);
    entity.onLostPointerCapture();
    expect(writes).toBe(0);
  });

  it("stops a drag at the limits", () => {
    const [entity] = render().handles;
    press(entity, 500);
    move(entity, -5000);
    entity.onLostPointerCapture();
    expect(saved().Entity).toBe(MIN_WIDTH);
    press(entity, 500);
    move(entity, 5000);
    entity.onLostPointerCapture();
    expect(saved().Entity).toBe(MAX_WIDTH);
  });

  it("steps with the arrows, jumps with Home and End, and stores on release", () => {
    const [entity] = render().handles;
    key(entity, "ArrowRight");
    key(entity, "ArrowRight");
    expect(writes, "a held key stores nothing").toBe(0);
    entity.onKeyUp();
    expect(saved().Entity).toBe(MEASURED + 32);
    for (const [name, width] of [
      ["ArrowLeft", MEASURED - 16],
      ["Home", MIN_WIDTH],
      ["End", MAX_WIDTH],
    ] as const) {
      key(entity, name);
      entity.onKeyUp();
      expect(saved().Entity, name).toBe(width);
    }
  });

  it("leaves other keys and browser shortcuts alone", () => {
    const [entity] = render().handles;
    key(entity, "ArrowLeft", { altKey: true });
    key(entity, "Tab");
    entity.onKeyUp();
    expect(writes).toBe(0);
  });

  it("returns a column to its automatic width by Enter and by double-click", () => {
    for (const reset of [
      (handle: Handle) => key(handle, "Enter"),
      (handle: Handle) => handle.onDoubleClick(eventOn({})),
    ]) {
      stored.set(STORAGE_KEY, '{"Entity":300,"p_set [MW]":200}');
      reset(render().handles[0]);
      expect(saved(), "the other column keeps its width").toEqual({ "p_set [MW]": 200 });
    }
  });

  it("remembers a width by header on another level, and leaves the other columns automatic", () => {
    stored.set(STORAGE_KEY, '{"Entity":300}');
    const { html, handles: shown } = render([
      { ...columns[0], key: "entity-elsewhere" },
      columns[1],
    ]);
    expect(html).toContain("--column-entity-elsewhere:300px");
    expect(html, "the untouched column has no set width").not.toContain("--column-attr_p_set:");
    expect(shown[0]["aria-valuenow"]).toBe(300);
    expect(html, "a cell that may be cut off has its text as a tooltip").toContain(
      'title="Manchester load"',
    );
    expect(html, "a filler takes the space left").toContain("<td aria-hidden");
  });

  it("ignores corrupt storage and storage that throws", () => {
    stored.set(STORAGE_KEY, "{");
    expect(render().html).not.toMatch(/--column-[\w-]+:/);
    vi.stubGlobal("localStorage", {
      getItem: () => {
        throw new Error("storage is off");
      },
    });
    expect(render().html).not.toMatch(/--column-[\w-]+:/);
  });
});
