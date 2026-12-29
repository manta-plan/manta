// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { FIGURE_SCALE, type Figure } from "../../project/lib/figure";

// The PNG of an element: its title and subtitle in full, its charts and maps, the text and
// legends beside them, and the credit of a map.

const PADDING = 16;
const TITLE = { size: 14, weight: 600, lineHeight: 20 };
const SUBTITLE = { size: 12, weight: 400, lineHeight: 17 };
const CREDIT = { size: 10, weight: 400, lineHeight: 14 };
const HEADER_GAP = 8;

type TextStyle = typeof TITLE;

/** Drawn by the figures themselves, or a control that does nothing in a picture. */
const NOT_IN_IMAGE = [
  "[_echarts_instance_]",
  "canvas",
  ".maplibregl-ctrl-group",
  ".maplibregl-ctrl-attrib",
  ".maplibregl-cooperative-gesture-screen",
  'div:has(> [role="radiogroup"])',
];

/** `text` in lines no wider than `maxWidth`, broken at spaces, or inside a word wider than a line. */
export function wrapText(
  text: string,
  maxWidth: number,
  widthOf: (text: string) => number,
): string[] {
  const lines: string[] = [];
  let line = "";
  for (const word of text.split(/\s+/).filter(Boolean)) {
    const joined = line ? `${line} ${word}` : word;
    if (widthOf(joined) <= maxWidth) {
      line = joined;
      continue;
    }
    if (line) lines.push(line);
    line = "";
    for (const character of word) {
      if (line && widthOf(line + character) > maxWidth) {
        lines.push(line);
        line = "";
      }
      line += character;
    }
  }
  return line ? [...lines, line] : lines;
}

/** Checks `isDone` until it holds; false when it still does not after `timeoutMs`. */
export async function waitUntil(isDone: () => boolean, timeoutMs = 10_000, everyMs = 100) {
  for (let waited = 0; !isDone(); waited += everyMs) {
    if (waited >= timeoutMs) return false;
    await new Promise((resolve) => setTimeout(resolve, everyMs));
  }
  return true;
}

/** The text and legends the page lays over or beside the figures, on a clear background. */
async function drawPageParts(body: HTMLElement): Promise<HTMLCanvasElement> {
  const { snapdom } = await import("@zumer/snapdom");
  const result = await snapdom(body, { scale: FIGURE_SCALE, dpr: 1, exclude: NOT_IN_IMAGE });
  return result.toCanvas();
}

/**
 * A PNG of an element, `body` being the part under its header. Colours and font are those on
 * screen, so the image follows the theme.
 */
export async function figureImage({
  title,
  subtitle,
  figures,
  body,
}: {
  title: string;
  subtitle: string;
  figures: Figure[];
  body: HTMLElement;
}): Promise<Blob> {
  const box = body.getBoundingClientRect();
  if (!box.width || !box.height) throw new Error("The element has no size on the page.");
  const placed = figures.map((figure) => ({
    ...figure.draw(),
    at: figure.element.getBoundingClientRect(),
  }));
  const bodyHeight = box.height + Math.max(0, ...placed.map((figure) => figure.extraHeight));
  const credit = figures
    .map((figure) => figure.credit())
    .filter(Boolean)
    .join(" · ");
  const page = getComputedStyle(body);
  const root = getComputedStyle(document.documentElement);
  const colour = (step: number) => root.getPropertyValue(`--color-surface-${step}`).trim();

  const canvas = document.createElement("canvas");
  const context = canvas.getContext("2d");
  if (!context) throw new Error("The browser gave no canvas to draw on.");
  const fontOf = (style: TextStyle) => `${style.weight} ${style.size}px ${page.fontFamily}`;
  const linesOf = (text: string, style: TextStyle) => {
    context.font = fontOf(style);
    return wrapText(text, box.width, (part) => context.measureText(part).width);
  };
  const titleLines = linesOf(title, TITLE);
  const subtitleLines = linesOf(subtitle, SUBTITLE);
  const creditLines = linesOf(credit, CREDIT);
  const bodyTop =
    PADDING +
    titleLines.length * TITLE.lineHeight +
    subtitleLines.length * SUBTITLE.lineHeight +
    HEADER_GAP;
  const creditTop = bodyTop + bodyHeight + (creditLines.length ? HEADER_GAP : 0);

  canvas.width = Math.ceil((box.width + 2 * PADDING) * FIGURE_SCALE);
  canvas.height = Math.ceil(
    (creditTop + creditLines.length * CREDIT.lineHeight + PADDING) * FIGURE_SCALE,
  );
  context.scale(FIGURE_SCALE, FIGURE_SCALE);
  context.fillStyle = colour(900);
  context.fillRect(0, 0, canvas.width, canvas.height);

  const write = (lines: string[], style: TextStyle, top: number, fill: string) => {
    context.font = fontOf(style);
    context.fillStyle = fill;
    context.textBaseline = "middle";
    lines.forEach((line, index) =>
      context.fillText(line, PADDING, top + (index + 0.5) * style.lineHeight),
    );
  };
  write(titleLines, TITLE, PADDING, colour(100));
  write(subtitleLines, SUBTITLE, PADDING + titleLines.length * TITLE.lineHeight, colour(300));
  write(creditLines, CREDIT, creditTop, colour(300));

  const parts = await drawPageParts(body);
  for (const { image, extraHeight, at } of placed)
    context.drawImage(
      image,
      PADDING + at.left - box.left,
      bodyTop + at.top - box.top,
      at.width,
      at.height + extraHeight,
    );
  context.drawImage(parts, PADDING, bodyTop, box.width, box.height);

  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
  if (!blob) throw new Error("The browser could not make a PNG.");
  return blob;
}
