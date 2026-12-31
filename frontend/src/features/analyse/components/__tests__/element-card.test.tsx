// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  ElementDataDrawerContext,
  ElementItemContext,
  type ElementDataDrawerValue,
} from "../../lib/element-set-context";
import { LuSlidersHorizontal } from "react-icons/lu";
import { ElementCard } from "../element-card";
import { ElementIconButton } from "../element-icon-button";

const RESULT = "Energy system base case with high renewables and storage #12";
const COMPARISON = "Energy system reference scenario without new interconnectors #3";

const drawer: ElementDataDrawerValue = {
  openItemId: null,
  target: null,
  toggle: () => {},
  close: () => {},
};

/** A card as a frozen dashboard renders it: its runs are read-only names, not pickers. */
function renderFrozenCard() {
  return renderToStaticMarkup(
    <ElementDataDrawerContext.Provider value={drawer}>
      <ElementItemContext.Provider
        value={{
          item: { id: "item-1", kind: "preset", elementId: "capacity" },
          isFrozen: true,
          title: "Installed capacity",
          runs: {
            inherited: { result: "result-ref", comparison: "comparison-ref" },
            isNamedByPage: true,
            canCompare: true,
            onChange: () => {},
            labelOf: (ref) => (ref === "result-ref" ? RESULT : COMPARISON),
          },
        }}
      >
        <ElementCard
          title="Installed capacity"
          subtitle="GW"
          data={{ columns: [], rows: [] }}
          action={
            <ElementIconButton
              icon={LuSlidersHorizontal}
              label="How it’s built"
              ariaLabel="How Installed capacity is built"
              onClick={() => {}}
            />
          }
        >
          <div />
        </ElementCard>
      </ElementItemContext.Provider>
    </ElementDataDrawerContext.Provider>,
  );
}

function classOf(tag: string) {
  return tag.match(/class="([^"]*)"/)?.[1].split(" ") ?? [];
}

function tagWithTitle(html: string, title: string) {
  return html.match(new RegExp(`<span[^>]*title="${title}"[^>]*>`))?.[0] ?? "";
}

describe("ElementCard on a frozen dashboard", () => {
  it.each([RESULT, COMPARISON])("shortens the run name %s and keeps it whole on hover", (name) => {
    const html = renderFrozenCard();
    const tag = tagWithTitle(html, name);
    expect(tag, `a span carries the full name "${name}" as its title`).not.toBe("");
    expect(classOf(tag), "the name ends in an ellipsis instead of overflowing").toContain(
      "truncate",
    );
    expect(classOf(tag), "the name may shrink below its text width").toContain("min-w-0");
  });

  it("lets the header's actions shrink to the card, so long names cannot push them out", () => {
    const html = renderFrozenCard();
    const actions = html.match(/<div class="([^"]*)"><span class="text-surface-400 flex/)?.[1];
    expect(actions, "the run names sit in the header's action group").toBeDefined();
    expect(actions?.split(" "), "the action group may shrink to the card").toContain("min-w-0");
    expect(actions?.split(" "), "the action group no longer refuses to shrink").not.toContain(
      "shrink-0",
    );
  });

  it("puts the comparison under the result in a narrow tile, so the names never overlap", () => {
    const html = renderFrozenCard();
    const labels = html.match(/<span class="(text-surface-400 flex[^"]*)">/)?.[1].split(" ");
    expect(labels, "the result and the comparison wrap to two lines (#894)").toContain("flex-wrap");
    expect(labels, "the run names never grow past the card").toContain("max-w-full");
    for (const name of [RESULT, COMPARISON]) {
      const label = html.match(
        new RegExp(
          `<span class="([^"]*)"><span class="shrink-0">(Result|vs)</span>${tagWithTitle(html, name)}`,
        ),
      );
      expect(label, `"Result" or "vs" before ${name} keeps its width`).not.toBeNull();
      expect(label?.[1].split(" "), `the label of ${name} fits its line`).toContain("max-w-full");
    }
    const actions = html.match(/<div class="([^"]*)"><span class="text-surface-400 flex/)?.[1];
    expect(actions?.split(" "), "the buttons wrap under long names, not over them").toContain(
      "flex-wrap",
    );
  });

  it("keeps the info, data and save buttons at full size", () => {
    const buttons = renderFrozenCard().match(/<button[^>]*>/g) ?? [];
    const labels = buttons.map((tag) => tag.match(/aria-label="([^"]*)"/)?.[1]);
    expect(labels, "the frozen card shows its info, data and save buttons").toEqual(
      expect.arrayContaining([
        "How Installed capacity is built",
        "Show data for Installed capacity",
        "Save Installed capacity to My elements",
      ]),
    );
    for (const tag of buttons)
      expect(classOf(tag), `${tag} keeps its size beside a long name`).toContain("shrink-0");
  });
});
