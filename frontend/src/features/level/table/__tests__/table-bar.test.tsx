// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { ALL_ENTITIES, ALL_LOCATIONS, type Level } from "../../level";
import { LevelPageContext, type LevelPageValue } from "../../level-page-context";
import { HighlightChip } from "../table-bar";

function pageValue(level: Level, returnToStart = vi.fn()): LevelPageValue {
  return { level, stage: "build", result: null, scope: null, openLevel: vi.fn(), returnToStart };
}

function chipHtml(level: Level): string {
  return renderToStaticMarkup(
    <LevelPageContext.Provider value={pageValue(level)}>
      <HighlightChip />
    </LevelPageContext.Provider>,
  );
}

describe("HighlightChip", () => {
  it.each<[Level, string]>([
    [{ kind: "location", location: "BE0 0" }, "BE0 0"],
    [{ kind: "bus", bus: "BE0 0 H2", location: "BE0 0" }, "Bus BE0 0 H2"],
    [{ kind: "component", ctype: "Generator" }, "Generator"],
    [{ kind: "carrier", ctype: "Generator", carrier: "solar" }, "Generator · solar"],
    [{ kind: "entity", entity: "BE0 0 onwind" }, "BE0 0 onwind"],
  ])("names the highlighted %o", (level, label) => {
    const html = chipHtml(level);
    expect(html).toContain(`aria-label="Remove the highlight: ${label}"`);
    expect(html).toContain(`title="Showing ${label}. Return to the start view"`);
  });

  it.each([ALL_ENTITIES, ALL_LOCATIONS])("is hidden on %o, which highlights nothing", (level) => {
    expect(chipHtml(level)).toBe("");
  });

  it("returns to the start view on its ×", () => {
    const returnToStart = vi.fn();
    let chip: ReactElement<{ onClick: () => void }> | null = null;
    function Probe() {
      chip = HighlightChip() as ReactElement<{ onClick: () => void }>;
      return chip;
    }
    renderToStaticMarkup(
      <LevelPageContext.Provider
        value={pageValue({ kind: "location", location: "A" }, returnToStart)}
      >
        <Probe />
      </LevelPageContext.Provider>,
    );
    chip!.props.onClick();
    expect(returnToStart, "the × is the start view's second trigger").toHaveBeenCalledOnce();
  });
});
