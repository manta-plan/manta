// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { afterEach, describe, expect, it } from "vitest";
import { unstable_serialize } from "swr";
import { isDropped, readShown, recordKey } from "../record-data";
import { RecordHandle } from "../record-server/handle";
import { useProjectStore } from "../../store/project-store";
import type { LoadedRecord } from "../../store/types";
import { deferred } from "../record-server/__tests__/fake-session";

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
