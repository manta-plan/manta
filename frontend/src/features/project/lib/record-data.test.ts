// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { afterEach, describe, expect, it } from "vitest";
import { unstable_serialize } from "swr";
import { isDropped, readShown, recordKey } from "./record-data";
import { RecordHandle } from "./record-server/handle";
import { useProjectStore } from "../store/project-store";
import type { LoadedRecord } from "../store/types";
import { deferred } from "./record-server/__tests__/fake-session";

const handleIn = (project: string) => new RecordHandle(project, "pypsa-eur", "base", new Map());

describe("recordKey", () => {
  it("keeps two projects' stores of the same name and scenario apart", () => {
    const keys = ["alpha", "beta"].map((project) =>
      unstable_serialize(recordKey("buses", handleIn(project), ["AC"])),
    );
    expect(new Set(keys).size, "each project has its own cache entry").toBe(2);
  });

  it("keeps two revisions of one store apart", () => {
    const handle = handleIn("alpha");
    const keys = [handle, handle.withRevision("result_1")].map((handle) =>
      unstable_serialize(recordKey("buses", handle, [])),
    );
    expect(new Set(keys).size, "each revision has its own cache entry").toBe(2);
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
    const first = new RecordHandle("alpha", "pypsa-eur", "base", new Map());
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
