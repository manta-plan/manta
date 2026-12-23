// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import { descriptionParts, descriptionText } from "../description-links";

const attribution =
  "Built with PyPSA-Eur (CC-BY-4.0) with this [configuration](https://github.com/x/config.yaml). Done.";

describe("descriptionParts", () => {
  it("splits a Markdown link out of the text around it", () => {
    expect(descriptionParts(attribution)).toEqual([
      { text: "Built with PyPSA-Eur (CC-BY-4.0) with this " },
      { text: "configuration", href: "https://github.com/x/config.yaml" },
      { text: ". Done." },
    ]);
  });

  it("keeps plain text as one part", () => {
    expect(descriptionParts("A small example.")).toEqual([{ text: "A small example." }]);
  });

  it("returns no parts for an empty description", () => {
    expect(descriptionParts("")).toEqual([]);
  });

  it("links several adjacent links and http URLs", () => {
    expect(descriptionParts("[a](http://a.example/)[b](https://b.example/)")).toEqual([
      { text: "a", href: "http://a.example/" },
      { text: "b", href: "https://b.example/" },
    ]);
  });

  it("keeps a URL's own parentheses in the link", () => {
    expect(descriptionParts("[wiki](https://en.example/Grid_(power)).")).toEqual([
      { text: "wiki", href: "https://en.example/Grid_(power)" },
      { text: "." },
    ]);
  });

  it.each([
    ["javascript:alert(1)"],
    ["data:text/html,hi"],
    ["/relative/path"],
    ["mailto:someone@example.org"],
  ])("keeps a link to %s as its text only", (target) => {
    expect(descriptionParts(`see [here](${target}) now`)).toEqual([{ text: "see here now" }]);
  });

  it("leaves brackets that are not a link as they are", () => {
    expect(descriptionParts("[draft] (2013)")).toEqual([{ text: "[draft] (2013)" }]);
  });

  it("does not turn HTML into markup", () => {
    expect(descriptionParts('<a href="https://x.example">x</a>')).toEqual([
      { text: '<a href="https://x.example">x</a>' },
    ]);
  });
});

describe("descriptionText", () => {
  it("drops the Markdown syntax for a tooltip", () => {
    expect(descriptionText(attribution)).toBe(
      "Built with PyPSA-Eur (CC-BY-4.0) with this configuration. Done.",
    );
  });

  it("keeps plain text unchanged", () => {
    expect(descriptionText("Unsolved, for 2013 only.")).toBe("Unsolved, for 2013 only.");
  });
});
