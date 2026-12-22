// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ConflictError, createListSync } from "../list-sync";

interface Item {
  id: string;
  text: string;
}

const item = (id: string, text = "a"): Item => ({ id, text });

function setup() {
  const put = vi.fn<(projectId: string, item: Item) => Promise<void>>().mockResolvedValue();
  const remove = vi.fn<(projectId: string, id: string) => Promise<void>>().mockResolvedValue();
  const onConflict = vi.fn().mockResolvedValue(undefined);
  const onFailure = vi.fn();
  const sync = createListSync<Item>({ debounceMs: 800, put, remove, onConflict, onFailure });
  return { sync, put, remove, onConflict, onFailure };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("saving a list", () => {
  it("does not save what it was given to start from", async () => {
    const { sync, put } = setup();
    const list = [item("a")];
    sync.adopt("p", list);

    sync.update(list, "p");
    await vi.advanceTimersByTimeAsync(2000);

    expect(put).not.toHaveBeenCalled();
  });

  it("saves a burst of changes to one item once, after it rests", async () => {
    const { sync, put } = setup();
    sync.adopt("p", [item("a")]);

    sync.update([item("a", "b")], "p");
    await vi.advanceTimersByTimeAsync(500);
    sync.update([item("a", "c")], "p");
    await vi.advanceTimersByTimeAsync(799);

    expect(put, "still resting").not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(1);

    expect(put).toHaveBeenCalledTimes(1);
    expect(put).toHaveBeenCalledWith("p", item("a", "c"));
  });

  it("saves a new item, and one changed again while its save was running", async () => {
    const { sync, put } = setup();
    let finish: () => void = () => {};
    put.mockImplementationOnce(() => new Promise<void>((resolve) => (finish = resolve)));
    sync.adopt("p", []);

    sync.update([item("a", "1")], "p");
    await vi.advanceTimersByTimeAsync(800);
    sync.update([item("a", "2")], "p");
    await vi.advanceTimersByTimeAsync(800);

    expect(put, "one save at a time per item").toHaveBeenCalledTimes(1);

    finish();
    await vi.advanceTimersByTimeAsync(800);

    expect(put.mock.calls.map(([, saved]) => saved.text)).toEqual(["1", "2"]);
  });

  it("ignores a list that is not for the project it started from", async () => {
    const { sync, put, remove } = setup();
    sync.adopt("p", [item("a")]);

    sync.update([], "other");
    await vi.advanceTimersByTimeAsync(2000);

    expect(put).not.toHaveBeenCalled();
    expect(remove).not.toHaveBeenCalled();
  });
});

describe("deleting from a list", () => {
  it("deletes an item that went, at once", async () => {
    const { sync, remove } = setup();
    sync.adopt("p", [item("a"), item("b")]);

    sync.update(
      [item("b")].map((kept) => kept),
      "p",
    );
    await vi.advanceTimersByTimeAsync(0);

    expect(remove).toHaveBeenCalledWith("p", "a");
  });

  it("never saves an item that was made and removed within the delay", async () => {
    const { sync, put, remove } = setup();
    sync.adopt("p", []);

    sync.update([item("a")], "p");
    sync.update([], "p");
    await vi.advanceTimersByTimeAsync(2000);

    expect(put).not.toHaveBeenCalled();
    expect(remove).not.toHaveBeenCalled();
  });

  it("deletes an item removed while its first save was running", async () => {
    const { sync, put, remove } = setup();
    let finish: () => void = () => {};
    put.mockImplementationOnce(() => new Promise<void>((resolve) => (finish = resolve)));
    sync.adopt("p", []);
    sync.update([item("a")], "p");
    await vi.advanceTimersByTimeAsync(800);

    sync.update([], "p");
    finish();
    await vi.advanceTimersByTimeAsync(0);

    expect(remove).toHaveBeenCalledWith("p", "a");
  });
});

describe("a save that goes wrong", () => {
  it("lets the owner take the backend's copy when the save conflicts", async () => {
    const { sync, put, onConflict } = setup();
    put.mockRejectedValueOnce(new ConflictError());
    sync.adopt("p", [item("a")]);

    sync.update([item("a", "b")], "p");
    await vi.advanceTimersByTimeAsync(800);

    expect(onConflict).toHaveBeenCalledWith("p", "a");
  });

  it("reports another failure, and tries the item again when it next changes", async () => {
    const { sync, put, onFailure } = setup();
    put.mockRejectedValueOnce(new Error("offline"));
    sync.adopt("p", [item("a")]);

    sync.update([item("a", "b")], "p");
    await vi.advanceTimersByTimeAsync(800);

    expect(onFailure).toHaveBeenCalledWith("save", item("a", "b"), expect.any(Error));

    sync.update([item("a", "c")], "p");
    await vi.advanceTimersByTimeAsync(800);

    expect(put).toHaveBeenCalledTimes(2);
  });
});

describe("a save that keeps failing", () => {
  it("is not tried again until the item changes or a flush asks", async () => {
    const { sync, put } = setup();
    put.mockRejectedValue(new Error("rejected"));
    sync.adopt("p", [item("a")]);

    sync.update([item("a", "b")], "p");
    await vi.advanceTimersByTimeAsync(5000);

    expect(put, "one attempt, not a loop").toHaveBeenCalledTimes(1);

    await sync.flush();

    expect(put, "a flush tries it once more").toHaveBeenCalledTimes(2);
  });
});

describe("saves of one item", () => {
  it("run one after the other even when several wait on the one running", async () => {
    const { sync, put } = setup();
    const finishes: (() => void)[] = [];
    put.mockImplementation(() => new Promise<void>((resolve) => finishes.push(resolve)));
    sync.adopt("p", [item("a")]);

    sync.update([item("a", "1")], "p");
    await vi.advanceTimersByTimeAsync(800);
    sync.update([item("a", "2")], "p");
    await vi.advanceTimersByTimeAsync(800);
    sync.update([item("a", "3")], "p");
    await vi.advanceTimersByTimeAsync(800);

    expect(put).toHaveBeenCalledTimes(1);

    finishes[0]();
    await vi.advanceTimersByTimeAsync(0);

    expect(put, "the next save starts alone").toHaveBeenCalledTimes(2);

    finishes[1]();
    await vi.advanceTimersByTimeAsync(0);
    finishes[2]?.();
    await vi.advanceTimersByTimeAsync(800);

    expect(put.mock.calls.map(([, saved]) => saved.text).at(-1)).toBe("3");
    expect(put.mock.calls.length, "no save is sent twice").toBeLessThanOrEqual(3);
  });
});

describe("flushing", () => {
  it("saves what is waiting without waiting out the delay", async () => {
    const { sync, put } = setup();
    sync.adopt("p", [item("a")]);
    sync.update([item("a", "b")], "p");

    await sync.flush();

    expect(put).toHaveBeenCalledWith("p", item("a", "b"));
  });
});
