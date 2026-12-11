// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import { TruncatedLineError, readNdjson } from "../ndjson";

function bodyOf(...chunks: (string | Uint8Array)[]) {
  const encoder = new TextEncoder();
  return new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) {
        controller.enqueue(typeof chunk === "string" ? encoder.encode(chunk) : chunk);
      }
      controller.close();
    },
  });
}

async function linesOf(body: ReadableStream<Uint8Array>) {
  const lines: unknown[] = [];
  for await (const line of readNdjson(body)) lines.push(line);
  return lines;
}

describe("readNdjson", () => {
  it("reads one value per line", async () => {
    expect(await linesOf(bodyOf('{"a":1}\n{"b":2}\n'))).toEqual([{ a: 1 }, { b: 2 }]);
  });

  it("joins a line that a chunk boundary splits", async () => {
    const lines = await linesOf(bodyOf('{"type":"st', 'ep","step":"sta', 'rt"}\n{"x":', "1}\n"));
    expect(lines).toEqual([{ type: "step", step: "start" }, { x: 1 }]);
  });

  it("reads several lines of one chunk in order", async () => {
    const lines = await linesOf(bodyOf('{"n":1}\n{"n":2}\n{"n":3}\n'));
    expect(lines).toEqual([{ n: 1 }, { n: 2 }, { n: 3 }]);
  });

  it("reads a last line without its newline", async () => {
    expect(await linesOf(bodyOf('{"n":1}\n{"n":2}'))).toEqual([{ n: 1 }, { n: 2 }]);
  });

  it("skips blank lines", async () => {
    expect(await linesOf(bodyOf('\n{"n":1}\n\n'))).toEqual([{ n: 1 }]);
  });

  it("joins a character that a chunk boundary splits", async () => {
    const bytes = new TextEncoder().encode('{"label":"Käse"}\n');
    const cut = bytes.indexOf(0xc3) + 1;
    const lines = await linesOf(bodyOf(bytes.slice(0, cut), bytes.slice(cut)));
    expect(lines).toEqual([{ label: "Käse" }]);
  });

  it("throws on a line that is not JSON", async () => {
    await expect(linesOf(bodyOf("not json\n"))).rejects.toThrow(SyntaxError);
  });

  it("throws a TruncatedLineError on a last line cut short", async () => {
    await expect(linesOf(bodyOf('{"n":1}\n{"n":'))).rejects.toThrow(TruncatedLineError);
  });

  it("yields nothing for an empty body", async () => {
    expect(await linesOf(bodyOf())).toEqual([]);
  });
});
