// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import useSWR, { unstable_serialize } from "swr";
import { isDropped, readShown, recordKey, useShownData } from "../record-data";
import { RecordHandle } from "../record-server/handle";
import type { RecordInfo } from "../record-server/types";
import { useProjectStore } from "../../store/project-store";
import * as store from "../../store/project-store";
import type { LoadedRecord } from "../../store/types";
import { deferred } from "../record-server/__tests__/fake-session";

vi.mock("swr", async (original) => ({
  ...(await original<typeof import("swr")>()),
  default: vi.fn(),
}));

const handleIn = (project: string, signal?: AbortSignal) =>
  new RecordHandle(project, "pypsa-eur", "base", new Map(), signal);

const aborted = () => AbortSignal.abort();

describe("recordKey", () => {
  it.each([
    ["two projects' stores of the same name and scenario", handleIn("alpha"), handleIn("beta")],
    ["two revisions of one store", handleIn("alpha"), handleIn("alpha").withRevision("result_1")],
  ])("keeps %s apart", (_, one, other) => {
    const keys = [one, other].map((handle) => unstable_serialize(recordKey("buses", handle, [])));
    expect(new Set(keys).size, "each has its own cache entry").toBe(2);
  });

  it.each([
    ["no handle", null, []],
    ["no args", handleIn("alpha"), null],
  ])("skips the read with %s", (_, handle, args) => {
    expect(recordKey("buses", handle, args)).toBeNull();
  });
});

describe("useShownData", () => {
  afterEach(() => vi.restoreAllMocks());

  it("offers a retry when refreshing cached counts for the same revision fails", () => {
    const handle = handleIn("alpha");
    const info: Pick<RecordInfo, "revisions"> = { revisions: [] };
    const record = { handle, info, scenario: "base" } as LoadedRecord;
    const state = { ...useProjectStore.getInitialState(), record };
    vi.spyOn(store, "useProjectStore").mockImplementation((select) => select(state));
    const mutate = vi.fn();
    const read = vi.mocked(useSWR).mockReturnValue({
      data: { which: unstable_serialize(["tree-counts", "2030"]), value: 32 },
      error: new Error("Refresh failed"),
      isLoading: false,
      isValidating: false,
      mutate,
    });
    let retry: () => void;
    function Counts() {
      const state = useShownData("tree-counts", ["2030"], async () => 32, {
        keepPreviousData: false,
      });
      if (state.status !== "error") return state.status;
      retry = state.retry;
      return state.error;
    }
    expect(renderToStaticMarkup(createElement(Counts))).toBe("Refresh failed");
    expect(read).toHaveBeenCalledWith(
      recordKey("shown-tree-counts", handle, ["2030"]),
      expect.any(Function),
      expect.objectContaining({ keepPreviousData: false }),
    );
    retry!();
    expect(mutate).toHaveBeenCalledOnce();
  });
});

describe("readShown", () => {
  const show = (handle: RecordHandle) =>
    useProjectStore.setState({ record: { handle } as LoadedRecord, switchingScenario: null });

  afterEach(() => useProjectStore.setState({ record: null, switchingScenario: null }));

  it.each([
    ["keeps a read when the scenario shown again has a new handle object", "base", true],
    ["drops a read when another scenario is shown", "other", false],
  ])("%s", async (_, shownRevision, kept) => {
    const first = handleIn("alpha");
    show(first);
    const rows = deferred<string>();
    const read = readShown("buses", first, [], () => rows.promise).read();
    show(first.withRevision(shownRevision));
    rows.resolve("rows");

    const outcome = await read.then(
      (value) => value,
      (error: unknown) => (isDropped(error) ? "dropped" : error),
    );
    expect(outcome, "a read is judged by the revision it read, not the handle object").toBe(
      kept ? "rows" : "dropped",
    );
  });
});

describe("a read whose record load was aborted", () => {
  afterEach(() => useProjectStore.setState({ record: null, switchingScenario: null }));

  /** Rejects like a server query under an aborted signal. */
  const load = async (handle: RecordHandle) => {
    handle.signal?.throwIfAborted();
    return "rows";
  };

  it.each([
    ["reads again when the same record was loaded again", handleIn("alpha"), "rows"],
    ["fails when the record loaded since was aborted too", handleIn("alpha", aborted()), "aborted"],
  ])("%s", async (_, shown, outcome) => {
    useProjectStore.setState({
      record: { handle: shown } as LoadedRecord,
      switchingScenario: null,
    });
    const read = readShown("buses", handleIn("alpha", aborted()), [], load).read();

    expect(
      await read.catch((error: unknown) => (error as Error).name === "AbortError" && "aborted"),
    ).toBe(outcome);
  });
});
