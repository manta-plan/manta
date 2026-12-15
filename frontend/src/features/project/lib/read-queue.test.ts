// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import { BATCH_SIZE, Dropped, queued, want } from "./read-queue";

function deferred<T = void>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => (resolve = done));
  return { promise, resolve };
}

const turn = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("queued", () => {
  it("starts a batch of reads together and holds the next ones until the batch is done", async () => {
    const order: string[] = [];
    const first = deferred();
    const batch = Array.from({ length: BATCH_SIZE }, (_, index) =>
      queued(`in-${index}`, async () => {
        order.push(`in-${index} starts`);
        await first.promise;
        return index;
      }),
    );
    const after = queued("after", async () => {
      order.push("after starts");
      return -1;
    });
    await turn();
    expect(order, "the batch starts at once and the next read waits").toEqual(
      batch.map((_, index) => `in-${index} starts`),
    );
    first.resolve();
    expect(await Promise.all([...batch, after])).toEqual([0, 1, 2, 3, -1]);
    expect(order.at(-1)).toBe("after starts");
  });

  it("answers a second ask for a waiting read with the first, and reads once", async () => {
    const hold = deferred();
    const blocker = queued("blocker", () => hold.promise);
    let reads = 0;
    const read = async () => {
      reads += 1;
      return reads;
    };
    const first = queued("same", read);
    const again = queued("same", read);
    hold.resolve();
    await blocker;
    expect(await first).toBe(1);
    expect(await again, "the second ask gets the first read's answer").toBe(1);
    expect(reads, "the data is read once").toBe(1);
  });

  it("reads again when the same key is asked after its read has started", async () => {
    const hold = deferred<number>();
    const first = queued("later", () => hold.promise);
    await turn();
    const again = queued("later", async () => 2);
    hold.resolve(1);
    expect(await first).toBe(1);
    expect(await again, "a read that already started is not waiting").toBe(2);
  });

  it("drops a waiting read whose every reader let go, and runs the ones after it", async () => {
    const hold = deferred();
    const release = want("held");
    const held = queued("held", () => hold.promise);
    const releaseGone = want("gone");
    let ran = false;
    const gone = queued("gone", async () => {
      ran = true;
    });
    const releaseKept = want("kept");
    const kept = queued("kept", async () => "kept");
    releaseGone();
    hold.resolve();
    await held;
    await expect(gone).rejects.toBeInstanceOf(Dropped);
    expect(ran, "a dropped read never runs").toBe(false);
    expect(await kept).toBe("kept");
    release();
    releaseKept();
  });

  it("keeps a waiting read a reader came back to", async () => {
    const hold = deferred();
    const releaseHeld = want("held");
    const held = queued("held", () => hold.promise);
    const releaseFirst = want("again");
    const again = queued("again", async () => "ran");
    releaseFirst();
    const releaseSecond = want("again");
    hold.resolve();
    await held;
    expect(await again, "a new reader keeps it").toBe("ran");
    releaseHeld();
    releaseSecond();
  });

  it("never drops a read nobody has said anything about yet", async () => {
    const hold = deferred();
    const held = queued("held", () => hold.promise);
    const fresh = queued("fresh", async () => "ran");
    hold.resolve();
    await held;
    expect(await fresh, "a reader still mounting has not wanted it yet").toBe("ran");
  });

  it("gives the turn on after a read fails", async () => {
    const failing = queued("fails", async () => {
      throw new Error("boom");
    });
    const next = queued("next", async () => "ran");
    await expect(failing).rejects.toThrow("boom");
    expect(await next).toBe("ran");
  });
});
