// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

/** A body that ended inside a line: the connection was cut, which is not a malformed line. */
export class TruncatedLineError extends Error {
  constructor() {
    super("The stream ended inside a line.");
  }
}

/**
 * Reads an `application/x-ndjson` body as one parsed JSON value per line. A chunk may end anywhere:
 * in the middle of a line or of a character, and may hold several lines. Blank lines are skipped,
 * and a last line without its `\n` still counts. A line that is not JSON throws a `SyntaxError`,
 * and a last line cut short throws a `TruncatedLineError`. Leaving the loop
 * early cancels the body.
 */
export async function* readNdjson(body: ReadableStream<Uint8Array>): AsyncGenerator<unknown> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  try {
    for (;;) {
      const { done, value } = await reader.read();
      buffer += done ? decoder.decode() : decoder.decode(value, { stream: true });

      let lineEnd = buffer.indexOf("\n");

      while (lineEnd !== -1) {
        const line = buffer.slice(0, lineEnd).trim();
        buffer = buffer.slice(lineEnd + 1);

        if (line !== "") {
          yield JSON.parse(line) as unknown;
        }

        lineEnd = buffer.indexOf("\n");
      }

      if (done) {
        if (buffer.trim() !== "") {
          yield parseLastLine(buffer);
        }

        return;
      }
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
}

function parseLastLine(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch (error) {
    if (error instanceof SyntaxError) throw new TruncatedLineError();
    throw error;
  }
}
