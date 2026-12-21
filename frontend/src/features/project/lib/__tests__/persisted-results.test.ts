// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it, vi } from "vitest";
import {
  MAX_PERSISTED,
  createPersistedResults,
  persistedRead,
  type PersistedBackend,
} from "../persisted-results";

function memoryBackend() {
  const rows = new Map<string, { value: unknown; at: number }>();
  const backend: PersistedBackend = {
    get: async (key) => rows.get(key)?.value,
    put: async (key, value, at) => void rows.set(key, { value, at }),
    trim: vi.fn(async () => {}),
    clear: async () => rows.clear(),
  };
  return { rows, backend };
}

describe("persisted results", () => {
  it("keeps an answer and gives it back", async () => {
    const results = createPersistedResults(memoryBackend().backend, "build-1");
    await results.put("key", { labels: ["a"] });
    expect(await results.get("key")).toEqual({ labels: ["a"] });
    expect(await results.get("other")).toBeUndefined();
  });

  it("starts empty for another build of the app", async () => {
    const { backend } = memoryBackend();
    await createPersistedResults(backend, "build-1").put("key", 1);
    expect(
      await createPersistedResults(backend, "build-2").get("key"),
      "an answer computed by another build is not reused",
    ).toBeUndefined();
  });

  it("treats a failing storage as a miss and keeps going", async () => {
    const failing: PersistedBackend = {
      get: async () => {
        throw new Error("no storage");
      },
      put: async () => {
        throw new Error("no storage");
      },
      trim: async () => {},
      clear: async () => {
        throw new Error("no storage");
      },
    };
    const results = createPersistedResults(failing, "build-1");
    expect(await results.get("key")).toBeUndefined();
    await expect(results.put("key", 1)).resolves.toBeUndefined();
    await expect(results.clear()).resolves.toBeUndefined();
  });

  it("trims to a limit now and then, not on every write", async () => {
    const { backend } = memoryBackend();
    const results = createPersistedResults(backend, "build-1");
    for (let index = 0; index < 51; index += 1) await results.put(`key-${index}`, index);
    expect(backend.trim).toHaveBeenCalledTimes(2);
    expect(backend.trim).toHaveBeenCalledWith(MAX_PERSISTED);
  });

  it("forgets everything when cleared", async () => {
    const results = createPersistedResults(memoryBackend().backend, "build-1");
    await results.put("key", 1);
    await results.clear();
    expect(await results.get("key")).toBeUndefined();
  });
});

describe("persistedRead", () => {
  it("answers from what is kept without running the read", async () => {
    const results = createPersistedResults(memoryBackend().backend, "build-1");
    await results.put("key", "kept");
    const run = vi.fn(async () => "fresh");
    expect(await persistedRead("key", run, results)).toBe("kept");
    expect(run, "a kept answer asks the session nothing").not.toHaveBeenCalled();
  });

  it("runs the read on a miss and keeps its answer for the next time", async () => {
    const results = createPersistedResults(memoryBackend().backend, "build-1");
    const run = vi.fn(async () => "fresh");
    expect(await persistedRead("key", run, results)).toBe("fresh");
    await Promise.resolve();
    expect(await persistedRead("key", run, results)).toBe("fresh");
    expect(run).toHaveBeenCalledTimes(1);
  });

  it("keeps nothing when the read fails", async () => {
    const results = createPersistedResults(memoryBackend().backend, "build-1");
    await expect(
      persistedRead(
        "key",
        async () => {
          throw new Error("failed");
        },
        results,
      ),
    ).rejects.toThrow("failed");
    expect(await results.get("key")).toBeUndefined();
  });

  it("does not keep the answer of a read that was running when the cache was cleared", async () => {
    const results = createPersistedResults(memoryBackend().backend, "build-1");
    let finish!: (value: string) => void;
    const slow = persistedRead(
      "key",
      () => new Promise<string>((resolve) => (finish = resolve)),
      results,
    );
    await Promise.resolve();
    await results.clear();
    finish("answer of the user who left");
    expect(await slow, "the reader still gets its answer").toBe("answer of the user who left");
    await Promise.resolve();
    expect(await results.get("key"), "but nothing is kept after the clear").toBeUndefined();
  });

  it("keeps the answer of a read that started after the cache was cleared", async () => {
    const results = createPersistedResults(memoryBackend().backend, "build-1");
    await results.clear();
    await persistedRead("key", async () => "fresh", results);
    await Promise.resolve();
    expect(await results.get("key")).toBe("fresh");
  });
});
