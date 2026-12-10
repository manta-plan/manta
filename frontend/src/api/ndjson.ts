// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

/**
 * Reads an `application/x-ndjson` body as one parsed JSON value per line. A chunk may end anywhere:
 * in the middle of a line or of a character, and may hold several lines. Blank lines are skipped,
 * and a last line without its `\n` still counts. A line that is not JSON throws. Leaving the loop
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
          yield JSON.parse(buffer) as unknown;
        }

        return;
      }
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
}
