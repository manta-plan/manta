// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import { createQueue } from "./query-queue";

function deferred() {
  let resolve!: () => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<void>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { promise, resolve, reject };
}

describe("the query queue", () => {
  it("runs no more than its limit at once, and the rest in order as slots free", async () => {
    const queued = createQueue(2);
    const started: number[] = [];
    const gates = [deferred(), deferred(), deferred(), deferred()];
    const runs = gates.map((gate, index) =>
      queued(async () => {
        started.push(index);
        await gate.promise;
        return index;
      }),
    );

    await Promise.resolve();
    expect(started, "two start, two wait").toEqual([0, 1]);

    gates[0].resolve();
    await runs[0];
    expect(started, "a freed slot starts the next in line").toEqual([0, 1, 2]);

    gates[1].resolve();
    gates[2].resolve();
    gates[3].resolve();
    expect(await Promise.all(runs)).toEqual([0, 1, 2, 3]);
    expect(started).toEqual([0, 1, 2, 3]);
  });

  it("frees the slot of a task that fails, and hands the error to its caller", async () => {
    const queued = createQueue(1);
    const failing = deferred();
    const first = queued(() => failing.promise);
    const second = queued(async () => "next");

    failing.reject(new Error("out of memory"));

    await expect(first).rejects.toThrow("out of memory");
    expect(await second, "the waiting task still runs").toBe("next");
  });
});
