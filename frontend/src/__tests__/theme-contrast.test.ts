// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const css = readFileSync(new URL("../index.css", import.meta.url), "utf8");

const AA_SMALL_TEXT = 4.5;
const TEXT_TOKENS = ["surface-300", "surface-400"] as const;
const BACKGROUND_TOKENS = ["surface-950", "surface-900", "surface-800", "surface-700"] as const;

/** The `--color-*` declarations of the first CSS block whose header matches `selector`. */
function themeTokens(selector: RegExp): Map<string, string> {
  const block = new RegExp(`${selector.source}\\s*\\{([^}]*)\\}`).exec(css);
  if (!block) throw new Error(`index.css has no block matching ${selector}`);
  const tokens = new Map<string, string>();
  for (const [, name, value] of block[1].matchAll(/--color-([\w-]+):\s*(#[0-9a-f]{6})\s*;/gi)) {
    tokens.set(name, value);
  }
  return tokens;
}

/** WCAG 2.1 relative luminance of a `#rrggbb` colour. */
function luminance(hex: string): number {
  const channel = (offset: number) => {
    const c = parseInt(hex.slice(offset, offset + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
}

function contrastRatio(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

const themes = {
  default: themeTokens(/@theme/),
  dark: themeTokens(/:root\[data-theme="dark"\]/),
  light: themeTokens(/:root\[data-theme="light"\]/),
};

describe("contrastRatio", () => {
  it("matches the WCAG reference values", () => {
    expect(contrastRatio("#000000", "#ffffff"), "black on white is 21:1").toBeCloseTo(21, 5);
    expect(contrastRatio("#ffffff", "#ffffff"), "a colour on itself is 1:1").toBe(1);
    expect(contrastRatio("#767676", "#ffffff"), "#767676 is the AA grey on white").toBeCloseTo(
      4.54,
      2,
    );
  });
});

describe("theme text tokens", () => {
  it("the default palette is the dark theme", () => {
    for (const token of [...TEXT_TOKENS, ...BACKGROUND_TOKENS]) {
      expect(themes.default.get(token), `--color-${token} differs between @theme and dark`).toBe(
        themes.dark.get(token),
      );
    }
  });

  for (const [theme, tokens] of Object.entries(themes)) {
    for (const text of TEXT_TOKENS) {
      for (const background of BACKGROUND_TOKENS) {
        it(`${theme}: ${text} on ${background} reaches AA for small text`, () => {
          const fg = tokens.get(text);
          const bg = tokens.get(background);
          if (!fg || !bg)
            throw new Error(`${theme} lacks --color-${text} or --color-${background}`);
          const ratio = contrastRatio(fg, bg);
          expect(
            ratio,
            `${theme} ${text} ${fg} on ${background} ${bg} is ${ratio.toFixed(2)}:1, below ${AA_SMALL_TEXT}:1`,
          ).toBeGreaterThanOrEqual(AA_SMALL_TEXT);
        });
      }
    }
  }
});
