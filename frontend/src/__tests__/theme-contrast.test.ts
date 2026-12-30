// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { chartColors } from "../features/project/lib/use-element-chart";

const css = readFileSync(new URL("../index.css", import.meta.url), "utf8");

const AA_SMALL_TEXT = 4.5;
const BACKGROUND_TOKENS = ["surface-950", "surface-900", "surface-800", "surface-700"] as const;

/** A fill over a panel, as `bg-<token>/<percent>`; without `percent` it hides the panel. */
type Fill = { token: string; percent?: number; panels?: readonly string[] };

const SELECTED_ROW: Fill = { token: "accent-600", percent: 25 };
const HOVERED_CONTROL: Fill = { token: "surface-600" };
const SIDEBAR = ["surface-800"] as const;
const HOME_PANELS = ["surface-900", "surface-800"] as const;

/** Every colour written as text, with the fills it sits on besides the plain panels. */
const TEXT_FILLS: Record<string, Fill[]> = {
  "surface-50": [SELECTED_ROW, HOVERED_CONTROL],
  "surface-100": [SELECTED_ROW, HOVERED_CONTROL],
  "surface-200": [SELECTED_ROW, HOVERED_CONTROL],
  "surface-300": [{ ...SELECTED_ROW, panels: SIDEBAR }],
  "surface-400": [],
  "accent-200": [{ token: "accent-600", percent: 15 }, SELECTED_ROW],
  "accent-300": [{ token: "accent-600", percent: 20 }, SELECTED_ROW],
  "accent-400": [
    { token: "accent-500", percent: 10 },
    { token: "accent-600", percent: 15 },
  ],
  "ok-500": [{ token: "ok-500", percent: 10 }],
  "warn-500": [
    { token: "warn-500", percent: 10 },
    { ...SELECTED_ROW, panels: SIDEBAR },
  ],
  "danger-400": [{ token: "danger-500", percent: 10 }],
  "danger-500": [{ token: "danger-500", percent: 10 }],
};

/** Fills that carry `text-white`, at rest and hovered. */
const WHITE_TEXT_FILLS = [
  "accent-600",
  "accent-700",
  "danger-600",
  "danger-700",
  "navigation-fill",
];

/** `text-accent-500` colours only Rai's mascot and a histogram; `text-secondary-500` only the loading wave. */
const GRAPHIC_ONLY = ["accent-500", "secondary-500"];

const TAILWIND_HUE_TEXT =
  /\btext-(?:red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)-\d+\b/g;

/** The custom properties of the first CSS block whose header matches `selector`. */
function declarations(selector: RegExp): Map<string, string> {
  const block = new RegExp(`${selector.source}\\s*\\{([^}]*)\\}`).exec(css);
  if (!block) throw new Error(`index.css has no block matching ${selector}`);
  return new Map([...block[1].matchAll(/--([\w-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]));
}

const palette = declarations(/@theme/);
const themes = {
  default: palette,
  dark: new Map([...palette, ...declarations(/:root\[data-theme="dark"\]/)]),
  light: new Map([...palette, ...declarations(/:root\[data-theme="light"\]/)]),
};
type ThemeName = keyof typeof themes;
const themeNames = Object.keys(themes) as ThemeName[];

/** The `#rrggbb` value of a custom property, following `var()`. */
function hexOf(theme: ThemeName, property: string): string {
  const value = themes[theme].get(property);
  const reference = /^var\(--([\w-]+)\)$/.exec(value ?? "");
  if (reference) return hexOf(theme, reference[1]);
  if (!value || !/^#[0-9a-f]{6}$/i.test(value))
    throw new Error(`${theme} has no #rrggbb value for --${property}, but ${value}`);
  return value;
}

const fillHex = (theme: ThemeName, token: string) => hexOf(theme, `color-${token}`);

/** What `text-<token>` paints: Tailwind reads `--text-color-*` before `--color-*`. */
const textHex = (theme: ThemeName, token: string) =>
  hexOf(theme, themes[theme].has(`text-color-${token}`) ? `text-color-${token}` : `color-${token}`);

type Rgb = [number, number, number];

const rgb = (hex: string) =>
  [1, 3, 5].map((offset) => parseInt(hex.slice(offset, offset + 2), 16)) as Rgb;

/** `top` painted over `bottom` with the given opacity. */
const blend = (top: Rgb, bottom: Rgb, alpha: number) =>
  top.map((channel, index) => channel * alpha + bottom[index] * (1 - alpha)) as Rgb;

/** WCAG 2.1 relative luminance. */
function luminance(color: Rgb): number {
  const [r, g, b] = color.map((channel) => {
    const c = channel / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrastRatio(a: Rgb, b: Rgb): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

function expectReadable(text: string, background: Rgb, claim: string) {
  const ratio = contrastRatio(rgb(text), background);
  expect(
    ratio,
    `${claim}: ${text} is ${ratio.toFixed(2)}:1, below ${AA_SMALL_TEXT}:1`,
  ).toBeGreaterThanOrEqual(AA_SMALL_TEXT);
}

/** The non-test sources under `src`, by path, with `/` between folders on Windows too. */
const sources = readdirSync(new URL("..", import.meta.url), { recursive: true, encoding: "utf8" })
  .map((path) => path.replaceAll("\\", "/"))
  .filter((path) => /\.tsx?$/.test(path) && !/__tests__|\.test\./.test(path))
  .map((path) => ({ path, code: readFileSync(new URL(`../${path}`, import.meta.url), "utf8") }));

/** The code of `match`'s line, and of its JSX tag from the opening bracket. */
function surroundings(code: string, index: number) {
  const lineEnd = code.indexOf("\n", index);
  const line = code.slice(code.lastIndexOf("\n", index) + 1, lineEnd);
  const tag = code.slice(code.slice(0, index).search(/<\w[^<]*$/), code.indexOf("<", index));
  return { line, tag };
}

/** WCAG 1.4.3 exempts disabled controls and pure decoration: bullets, separators and hidden icons. */
function isExempt(code: string, index: number): boolean {
  if (/(?:disabled|\[disabled\]|marker):$/.test(code.slice(0, index))) return true;
  const { line, tag } = surroundings(code, index);
  if (/cursor-not-allowed|cursor-default|\bdisabled \?/.test(line)) return true;
  return />\s*[|/]\s*$/.test(tag) || /^<Lu\w+\s[^>]*aria-hidden/.test(tag);
}

describe("contrastRatio", () => {
  it("matches the WCAG reference values", () => {
    const white = rgb("#ffffff");
    expect(contrastRatio(rgb("#000000"), white), "black on white is 21:1").toBeCloseTo(21, 5);
    expect(contrastRatio(white, white), "a colour on itself is 1:1").toBe(1);
    expect(contrastRatio(rgb("#767676"), white), "#767676 is the AA grey on white").toBeCloseTo(
      4.54,
      2,
    );
  });
});

describe("theme text tokens", () => {
  it("the default palette is the dark theme", () => {
    for (const token of [...Object.keys(TEXT_FILLS), ...BACKGROUND_TOKENS]) {
      expect(textHex("default", token), `${token} differs between @theme and dark`).toBe(
        textHex("dark", token),
      );
    }
  });

  for (const theme of themeNames) {
    for (const [token, fills] of Object.entries(TEXT_FILLS)) {
      it(`${theme}: text-${token} reaches AA on the panels and its fills`, () => {
        const text = textHex(theme, token);
        for (const panel of BACKGROUND_TOKENS)
          expectReadable(text, rgb(fillHex(theme, panel)), `${theme} text-${token} on ${panel}`);
        for (const { token: fill, percent = 100, panels = BACKGROUND_TOKENS } of fills)
          for (const panel of panels)
            expectReadable(
              text,
              blend(rgb(fillHex(theme, fill)), rgb(fillHex(theme, panel)), percent / 100),
              `${theme} text-${token} on bg-${fill}/${percent} over ${panel}`,
            );
      });
    }

    it(`${theme}: white text reaches AA on the filled controls`, () => {
      for (const fill of WHITE_TEXT_FILLS)
        expectReadable("#ffffff", rgb(fillHex(theme, fill)), `${theme} white on bg-${fill}`);
    });

    it(`${theme}: the active home link reaches AA on its tint`, () => {
      const fill = rgb(fillHex(theme, "navigation-fill"));
      for (const panel of HOME_PANELS)
        expectReadable(
          textHex(theme, "navigation"),
          blend(fill, rgb(fillHex(theme, panel)), 0.15),
          `${theme} text-navigation on bg-navigation-fill/15 over ${panel}`,
        );
    });
  }

  for (const theme of ["dark", "light"] as const) {
    it(`${theme}: chart text reaches AA on the panels`, () => {
      const colors = chartColors(theme);
      for (const role of ["text", "strongText", "higherText", "lowerText"] as const)
        for (const panel of BACKGROUND_TOKENS)
          expectReadable(colors[role], rgb(fillHex(theme, panel)), `${theme} ${role} on ${panel}`);
      expectReadable(
        colors.tooltipBackground,
        rgb(colors.strongText),
        `${theme} number in a chart pin`,
      );
    });
  }
});

describe("text classes in the sources", () => {
  it("surface-500 and surface-600 are only for disabled controls and decoration", () => {
    const found = sources.flatMap(({ path, code }) =>
      [...code.matchAll(/text-surface-[56]00\b/g)]
        .filter((match) => !isExempt(code, match.index))
        .map((match) => `${path}: ${surroundings(code, match.index).line.trim()}`),
    );
    expect(found, "text-surface-500 and -600 are below 4.5:1; use text-surface-400").toEqual([]);
  });

  it("every other palette colour used as text is measured above", () => {
    const known = [...Object.keys(TEXT_FILLS), ...GRAPHIC_ONLY, "surface-500", "surface-600"];
    const found = sources.flatMap(({ path, code }) =>
      [...code.matchAll(/\btext-((?:surface|accent|secondary|ok|warn|danger)-\d+)\b/g)]
        .filter((match) => !known.includes(match[1]))
        .map((match) => `${path}: ${match[0]}`),
    );
    expect(found, "add the colour to TEXT_FILLS with the fills it is used on").toEqual([]);
  });

  it("Tailwind's own hues are not text colours, as they do not follow the theme", () => {
    const allowed = ["pages/login.tsx", "features/home/data/playbooks.ts"];
    const mapPin = "text-sky-400";
    const found = sources
      .filter(({ path }) => !allowed.includes(path))
      .flatMap(({ path, code }) =>
        [...code.matchAll(TAILWIND_HUE_TEXT)]
          .filter((match) => match[0] !== mapPin)
          .map((match) => `${path}: ${match[0]}`),
      );
    expect(found, "use the danger, warn, ok or accent token").toEqual([]);
  });

  it("white text sits on no lighter fill than the measured ones", () => {
    const found = sources.flatMap(({ path, code }) =>
      code
        .split("\n")
        .filter((line) => /\btext-white\b/.test(line))
        .flatMap((line) => line.match(/\bbg-(?:accent|danger|ok|warn)-[1-5]00\b/g) ?? [])
        .map((fill) => `${path}: ${fill}`),
    );
    expect(found, "white on a 500 fill or lighter is below 4.5:1; use 600 or 700").toEqual([]);
  });
});
