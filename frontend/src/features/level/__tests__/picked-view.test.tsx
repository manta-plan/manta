// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ShapeSwitch } from "../chart/picked-view";
import type { PickedShape } from "../level-store";

const html = (shape: PickedShape) =>
  renderToStaticMarkup(<ShapeSwitch shape={shape} onChange={() => {}} />);

/** The opening tag of the option whose label is `label`. */
function option(markup: string, label: string) {
  const tag = markup
    .split("<button")
    .slice(1)
    .find((button) => button.includes(`${label}</button>`));
  return tag?.slice(0, tag.indexOf(">")) ?? "";
}

describe("ShapeSwitch", () => {
  it("is a named group of two labelled options", () => {
    const markup = html("chart");
    expect(markup).toContain('role="radiogroup" aria-label="Show the picked series as"');
    expect(markup.split("<button").length - 1, "Chart and Table").toBe(2);
    expect(option(markup, "Chart"), "the label is text, not an icon alone").not.toBe("");
    expect(option(markup, "Table"), "the label is text, not an icon alone").not.toBe("");
  });

  it.each<[PickedShape, string, string]>([
    ["chart", "Chart", "Table"],
    ["table", "Table", "Chart"],
  ])("checks the %s option alone", (shape, checked, other) => {
    const markup = html(shape);
    expect(option(markup, checked)).toContain('aria-checked="true"');
    expect(option(markup, other)).toContain('aria-checked="false"');
  });

  it.each(["Chart", "Table"])("reaches %s by keyboard", (label) => {
    const tag = option(html("chart"), label);
    expect(tag, "a native button: Tab reaches it, Enter and Space choose it").toContain(
      'type="button"',
    );
    expect(tag, "not taken out of the tab order").not.toContain("tabindex");
    expect(tag, "not disabled").not.toMatch(/disabled/);
  });
});
