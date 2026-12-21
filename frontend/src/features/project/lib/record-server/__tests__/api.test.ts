// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { beforeEach, describe, expect, it, vi } from "vitest";

const http = vi.hoisted(() => ({ postNdjson: vi.fn(), putNdjson: vi.fn() }));

vi.mock("../../../../../api/manta", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../../../api/manta")>()),
  ...http,
}));

import { ApiError } from "../../../../../api/manta";
import { TruncatedLineError } from "../../../../../api/ndjson";
import { LostSessionError, StreamError, openSession, putRegistration } from "../api";
import type { RegistrationRequest } from "../api";
import { useProgressStore } from "../progress";

const request: RegistrationRequest = {
  kind: "view",
  store: "s",
  revision: "r",
  packs: [],
};
const registration = {
  name: "v1",
  prefix: 'manta."v1"',
  kind: "view",
  views: {},
  manifest: {},
};
const opened = {
  status: "active",
  generation: 2,
  quack: { uri: "/quack", token: "t" },
};

async function* lines(...items: unknown[]) {
  yield* items;
}

const inFlight = () => Object.values(useProgressStore.getState().calls);

beforeEach(() => {
  http.postNdjson.mockReset();
  http.putNdjson.mockReset();
  useProgressStore.setState({ calls: {} });
});

describe("openSession", () => {
  it("publishes each step and resolves with the result", async () => {
    const seen: unknown[] = [];
    http.postNdjson.mockImplementation(async () =>
      (async function* () {
        yield { type: "step", step: "start" };
        seen.push(inFlight()[0]);
        yield { type: "step", step: "health" };
        seen.push(inFlight()[0]);
        yield { type: "result", result: opened };
      })(),
    );

    await expect(openSession("p")).resolves.toEqual(opened);

    expect(seen).toEqual([
      { kind: "session", step: "start" },
      { kind: "session", step: "health" },
    ]);
    expect(inFlight(), "the call leaves the store when it ends").toEqual([]);
  });

  it("joins an open of the same project in flight, and asks again once it ended", async () => {
    const held: (() => void)[] = [];
    http.postNdjson.mockImplementation(async () =>
      (async function* () {
        await new Promise<void>((resolve) => held.push(resolve));
        yield { type: "result", result: opened };
      })(),
    );

    const opens = [openSession("p"), openSession("p"), openSession("q")];
    await vi.waitFor(() => expect(held).toHaveLength(2));
    for (const release of held) release();

    await expect(Promise.all(opens)).resolves.toEqual([opened, opened, opened]);
    expect(
      http.postNdjson.mock.calls.map(([path]) => path),
      "one open per project in flight",
    ).toEqual(["/v1/projects/p/datarecord-session", "/v1/projects/q/datarecord-session"]);

    http.postNdjson.mockResolvedValue(lines({ type: "result", result: opened }));
    await openSession("p");
    expect(http.postNdjson, "an open that ended is not joined").toHaveBeenCalledTimes(3);
  });

  it("resolves with a result line alone", async () => {
    http.postNdjson.mockResolvedValue(lines({ type: "result", result: opened }));
    await expect(openSession("p")).resolves.toEqual(opened);
  });

  it("rejects with the step and detail of an error line", async () => {
    http.postNdjson.mockResolvedValue(
      lines(
        { type: "step", step: "health" },
        {
          type: "error",
          step: "health",
          detail: "The datarecord session did not become healthy",
        },
      ),
    );

    const failure = await openSession("p").catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(StreamError);
    expect(failure).toMatchObject({
      step: "health",
      detail: "The datarecord session did not become healthy",
    });
    expect(inFlight()).toEqual([]);
  });

  it("throws when the stream ends with no final line", async () => {
    http.postNdjson.mockResolvedValue(lines({ type: "step", step: "start" }));
    await expect(openSession("p")).rejects.toBeInstanceOf(LostSessionError);
    expect(inFlight()).toEqual([]);
  });

  it("passes on the status error of a call that failed before its first line", async () => {
    http.postNdjson.mockRejectedValue(new ApiError(404, "no such project"));
    await expect(openSession("p")).rejects.toMatchObject({ status: 404 });
  });
});

describe("putRegistration", () => {
  it("publishes the count of a step with the label, and resolves with the result", async () => {
    const seen: unknown[] = [];
    http.putNdjson.mockImplementation(async () =>
      (async function* () {
        yield { type: "step", step: "summary", done: 3, total: 40 };
        seen.push(inFlight()[0]);
        yield { type: "result", result: registration };
      })(),
    );

    await expect(putRegistration("p", "v1", request)).resolves.toEqual(registration);

    expect(seen).toEqual([
      { kind: "registration", name: "v1", step: "summary", done: 3, total: 40 },
    ]);
    expect(inFlight()).toEqual([]);
  });

  it("rejects with the error line", async () => {
    http.putNdjson.mockResolvedValue(
      lines({ type: "error", step: "static", detail: "static views failed" }),
    );
    await expect(putRegistration("p", "v1", request)).rejects.toMatchObject({
      step: "static",
      detail: "static views failed",
    });
  });

  it("opens the session and repeats once when the stream is lost", async () => {
    http.putNdjson
      .mockResolvedValueOnce(lines({ type: "step", step: "views" }))
      .mockResolvedValueOnce(lines({ type: "result", result: registration }));
    http.postNdjson.mockResolvedValue(lines({ type: "result", result: opened }));

    await expect(putRegistration("p", "v1", request)).resolves.toEqual(registration);

    expect(http.postNdjson).toHaveBeenCalledTimes(1);
    expect(http.putNdjson).toHaveBeenCalledTimes(2);
  });

  it("counts a stream cut inside a line, or a body that fails to read, as a lost session", async () => {
    http.putNdjson
      .mockImplementationOnce(async () =>
        (async function* () {
          yield { type: "step", step: "views" };
          throw new TruncatedLineError();
        })(),
      )
      .mockImplementationOnce(async () =>
        (async function* () {
          yield* [];
          throw new TypeError("network error");
        })(),
      );
    http.postNdjson.mockResolvedValue(lines({ type: "result", result: opened }));

    await expect(putRegistration("p", "v1", request)).rejects.toBeInstanceOf(LostSessionError);

    expect(
      http.putNdjson,
      "each cut stream opens the session and repeats once",
    ).toHaveBeenCalledTimes(2);
    expect(http.postNdjson).toHaveBeenCalledTimes(1);
  });

  it("keeps a malformed line as the SyntaxError it is, without repeating", async () => {
    http.putNdjson.mockImplementation(async () =>
      (async function* () {
        yield* [];
        throw new SyntaxError("Unexpected token");
      })(),
    );

    await expect(putRegistration("p", "v1", request)).rejects.toBeInstanceOf(SyntaxError);

    expect(http.putNdjson).toHaveBeenCalledTimes(1);
  });

  it("keeps the error line of a stream as it is", async () => {
    http.putNdjson.mockImplementation(async () =>
      lines({ type: "error", step: "views", detail: "x" }),
    );
    await expect(putRegistration("p", "v1", request)).rejects.toBeInstanceOf(StreamError);
    expect(http.putNdjson).toHaveBeenCalledTimes(1);
  });

  it("fails when the stream is lost again after the repeat", async () => {
    http.putNdjson.mockImplementation(async () => lines());
    http.postNdjson.mockResolvedValue(lines({ type: "result", result: opened }));

    await expect(putRegistration("p", "v1", request)).rejects.toBeInstanceOf(LostSessionError);

    expect(http.putNdjson).toHaveBeenCalledTimes(2);
  });

  it("still opens the session and repeats once on a 409 no_session", async () => {
    http.putNdjson
      .mockRejectedValueOnce(new ApiError(409, "no session", null, "no_session"))
      .mockResolvedValueOnce(lines({ type: "result", result: registration }));
    http.postNdjson.mockResolvedValue(lines({ type: "result", result: opened }));

    await expect(putRegistration("p", "v1", request)).resolves.toEqual(registration);

    expect(http.postNdjson).toHaveBeenCalledTimes(1);
  });
});
