// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import { toProposal } from "../api";
import { proposerText, shownRunText, valueText, visibleText } from "../text";
import { dashboardProposal, runProposal } from "./proposal-bodies";

describe("toProposal", () => {
  it("reads the change of a run and of a dashboard", () => {
    expect(toProposal(runProposal)?.change).toEqual({ kind: "start_run", ...runProposal.change });
    expect(toProposal(dashboardProposal)?.change).toEqual({
      kind: "create_dashboard",
      ...dashboardProposal.change,
    });
  });

  const { settings: _settings, ...withoutSettings } = runProposal.change;

  it.each<[string, Record<string, unknown>]>([
    ["of an unknown kind", { ...runProposal, kind: "delete_project" }],
    ["that is truncated", { ...runProposal, truncated: true }],
    [
      "with a truncated change",
      { ...runProposal, change: { ...runProposal.change, truncated: true } },
    ],
    ["without a change", { ...runProposal, change: null }],
    ["with a part missing", { ...runProposal, change: withoutSettings }],
    [
      "with settings that are not by step",
      { ...runProposal, change: { ...runProposal.change, settings: { solve: "…" } } },
    ],
    [
      "with a part the review does not show",
      { ...dashboardProposal, change: { ...dashboardProposal.change, frozen: true } },
    ],
    [
      "with an element the review does not show whole",
      {
        ...dashboardProposal,
        change: {
          ...dashboardProposal.change,
          tabs: [{ label: "A", elements: [{ id: "load", title: "Load", query: "x" }] }],
        },
      },
    ],
  ])("keeps a proposal %s, with no change to accept", (_, body) => {
    const proposal = toProposal(body);

    expect(proposal?.uuid, "it is still listed, so the user can reject it").toBe(body.uuid);
    expect(proposal?.change).toBeNull();
  });

  it("refuses a proposal in a state it does not know", () => {
    expect(toProposal({ ...runProposal, status: "paused" })).toBeNull();
    expect(toProposal({ ...runProposal, uuid: 1 })).toBeNull();
  });
});

describe("text", () => {
  it("writes out characters that hide or reorder text", () => {
    expect(visibleText("safe\u202Egnp\u200B\u0007")).toBe("safe\\u{202e}gnp\\u{200b}\\u{7}");
    expect(visibleText("two\nlines\tand Ω, 日本")).toBe("two\nlines\tand Ω, 日本");
  });

  it("tells a text from a number, and shows a nested value whole", () => {
    expect([valueText("1"), valueText(1), valueText(null)]).toEqual(['"1"', "1", "null"]);
    expect(valueText({ a: [1, { b: true }] }).replace(/\s/g, "")).toBe('{"a":[1,{"b":true}]}');
  });

  it("names the proposer, so that a token called Rai is not taken for Rai", () => {
    expect(proposerText(toProposal(dashboardProposal)!)).toBe("Rai");
    expect(proposerText(toProposal({ ...runProposal, source_name: "Rai" })!)).toBe(
      "Rai, through MCP",
    );
  });

  it("names the run a dashboard shows", () => {
    expect(shownRunText("latest:base")).toBe("The latest run of the scenario “base”");
    expect(shownRunText("run-1")).toBe("The run run-1");
  });
});
