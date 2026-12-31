// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import { citedSources, numberMarkers, toMarkers } from "../citations";
import type { ChatMessage } from "../conversation";
import type { ChatCitation } from "../types";

const logs = { title: "Run", heading_path: "Logs", url: "run.md#logs" };
const start = { title: "Run", heading_path: "Start", url: "run.md#start" };

function reply(
  text: string,
  citations: ChatCitation[],
  status: ChatMessage["status"] = "complete",
): ChatMessage {
  return {
    id: "a-0",
    role: "assistant",
    text,
    status,
    tools: [],
    citations,
    proposals: [],
    note: null,
  };
}

describe("toMarkers", () => {
  it("reads a list of positive whole numbers", () => {
    expect(toMarkers([1, 3], 1)).toEqual([1, 3]);
  });

  it("cites a citation without markers by its own index", () => {
    expect(toMarkers(undefined, 2), "a citation from before markers were sent").toEqual([2]);
    expect(toMarkers(undefined, "2")).toBeNull();
  });

  it.each([[[]], [[0]], [[1.5]], [["1"]], ["1"], [null]])("refuses %j", (value) => {
    expect(toMarkers(value, 1)).toBeNull();
  });
});

describe("citedSources", () => {
  it("keeps only the sources the text cites", () => {
    const message = reply("The log says so [1].", [
      { index: 1, markers: [1], ...logs },
      { index: 2, markers: [2], ...start },
    ]);

    expect(citedSources(message)).toEqual([{ index: 1, markers: [1], ...logs }]);
  });

  it("reads every number of a list marker", () => {
    const message = reply("Both [1, 2].", [
      { index: 1, markers: [1], ...logs },
      { index: 2, markers: [2], ...start },
    ]);

    expect(citedSources(message)).toHaveLength(2);
  });

  it("lists a section sent twice once, with the markers of both", () => {
    const message = reply("The log [1], and its end [3].", [
      { index: 1, markers: [1], ...logs },
      { index: 2, markers: [3], ...logs },
    ]);

    expect(citedSources(message)).toEqual([{ index: 1, markers: [1, 3], ...logs }]);
  });

  it.each([
    [
      "no marker",
      reply("The documentation does not describe this.", [{ index: 1, markers: [1], ...logs }]),
    ],
    ["a marker with no source", reply("See [7].", [{ index: 1, markers: [1], ...logs }])],
    ["a stopped reply", reply("The log [1]", [{ index: 1, markers: [1], ...logs }], "stopped")],
    [
      "an interrupted reply",
      reply("The log [1]", [{ index: 1, markers: [1], ...logs }], "interrupted"),
    ],
    ["a failed reply", reply("The log [1]", [{ index: 1, markers: [1], ...logs }], "error")],
  ])("is empty for %s", (_case, message) => {
    expect(citedSources(message)).toEqual([]);
  });
});

describe("numberMarkers", () => {
  const sources: ChatCitation[] = [
    { index: 1, markers: [2, 4], ...logs },
    { index: 2, markers: [5], ...start },
  ];

  it("numbers each marker as its source is listed", () => {
    expect(numberMarkers("Logs [4], start [5], both [2,5].", sources)).toBe(
      "Logs [1], start [2], both [1, 2].",
    );
  });

  it("shows a number once when two of a marker point to the same source", () => {
    expect(numberMarkers("Logs [2, 4].", sources)).toBe("Logs [1].");
  });

  it("leaves a marker that points to no listed source as it is", () => {
    expect(numberMarkers("Unknown [7,9], mixed [7, 2].", sources)).toBe(
      "Unknown [7,9], mixed [7, 1].",
    );
  });

  it("leaves the text as it is without sources", () => {
    expect(numberMarkers("Logs [2].", [])).toBe("Logs [2].");
  });
});
