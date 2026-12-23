// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { RangeSlider } from "../range-slider";

function render(value: [number, number]) {
  return renderToStaticMarkup(
    <RangeSlider
      value={value}
      min={1}
      max={366}
      label="Time"
      formatValue={(day) => `day ${day}`}
      onChange={() => {}}
    />,
  );
}

describe("RangeSlider", () => {
  it("renders two focusable sliders named for their end", () => {
    const html = render([10, 200]);
    expect(html.match(/role="slider"/g)).toHaveLength(2);
    expect(html.match(/tabindex="0"/g)).toHaveLength(2);
    expect(html).toContain('aria-label="Time, start"');
    expect(html).toContain('aria-label="Time, end"');
  });

  it("reports each handle's value and the range it can move in", () => {
    const html = render([10, 200]);
    expect(html).toContain('aria-valuenow="10"');
    expect(html).toContain('aria-valuenow="200"');
    expect(html).toMatch(/aria-valuemin="1"[^>]*aria-valuemax="200"/);
    expect(html).toMatch(/aria-valuemin="10"[^>]*aria-valuemax="366"/);
    expect(html).toContain('aria-valuetext="day 10"');
    expect(html).toContain('aria-valuetext="day 200"');
  });

  it("places the handles along the track", () => {
    const html = render([1, 366]);
    expect(html).toContain("left:0%");
    expect(html).toContain("left:100%");
  });
});
