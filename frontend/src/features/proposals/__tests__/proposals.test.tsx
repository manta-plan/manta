// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

// @vitest-environment happy-dom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { SWRConfig } from "swr";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Router } from "wouter";
import { memoryLocation } from "wouter/memory-location";
import type { Dashboard } from "../../analyse/data/dashboards";
import { startSession } from "../../auth/session";
import { useProjectStore } from "../../project/store/project-store";
import { useRunsStore } from "../../runs/store/runs-store";
import { ProposalCard } from "../components/proposal-card";
import { ProposalsButton } from "../components/proposals-button";
import { dashboardProposal, runProposal, type ProposalBody } from "./proposal-bodies";

const server = {
  enabled: true,
  proposals: [] as ProposalBody[],
  answer: (_proposal: ProposalBody, _answer: string): Response | Promise<Response> =>
    Response.json({}),
};

const find = (uuid: string) => server.proposals.find((proposal) => proposal.uuid === uuid);

/** Stores the proposal with `changes`, as the backend does when it is decided. */
function decide(uuid: string, changes: Partial<ProposalBody>) {
  server.proposals = server.proposals.map((proposal) =>
    proposal.uuid === uuid ? { ...proposal, ...changes } : proposal,
  );
  return Response.json(find(uuid));
}

const respond = vi.fn(async (url: string, init?: RequestInit) => {
  const [, uuid, answer] = /^\/v1\/proposals(?:\/([^/]+))?(?:\/(accept|reject))?$/.exec(url) ?? [];
  if (url === "/v1/proposals")
    return Response.json({
      enabled: server.enabled,
      items: server.enabled ? server.proposals : [],
    });
  if (uuid !== undefined) {
    const proposal = find(uuid);
    if (!server.enabled || !proposal)
      return Response.json({ detail: "No such proposal." }, { status: 404 });
    return init?.method === "POST" ? server.answer(proposal, answer) : Response.json(proposal);
  }
  if (url === "/v1/projects/project-1/dashboards/dashboard-1")
    return Response.json({
      uuid: "dashboard-1",
      name: "Costs",
      content: { result: "latest:base", comparison: null, tabs: [] },
      version: 1,
    });
  throw new Error(`unexpected request: ${url}`);
});

const posts = () =>
  respond.mock.calls.filter(([, init]) => init?.method === "POST").map(([url]) => url);
const reads = (url: string) => respond.mock.calls.filter(([called]) => called === url).length;

let root: Root;
let location: { history: string[] };

/** Lets the requests answer and React draw what they bring. */
const settle = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 20)));

async function show(card?: string) {
  const memory = memoryLocation({ path: "/", record: true });
  location = memory;
  await act(async () => {
    root.render(
      <SWRConfig value={{ provider: () => new Map() }}>
        <Router hook={memory.hook}>
          <ProposalsButton />
          {card && <ProposalCard uuid={card} />}
        </Router>
      </SWRConfig>,
    );
  });
  await settle();
}

const buttons = () => [...document.querySelectorAll<HTMLButtonElement>("button")];
const button = (label: string) =>
  buttons().find(
    (candidate) => (candidate.getAttribute("aria-label") ?? candidate.textContent) === label,
  );

async function click(label: string) {
  const target = button(label);
  if (!target) throw new Error(`no button "${label}" in ${document.body.textContent}`);
  await act(async () => {
    target.focus();
    target.click();
  });
  await settle();
}

const dialogs = () => [...document.querySelectorAll('[role="dialog"]')];
const review = () => dialogs().at(-1)?.textContent ?? "";
const pageText = () => document.body.textContent ?? "";

const REVIEW_RUN = "Review: Start a run of Long-term planning";
const REVIEW_DASHBOARD = "Review: Create the dashboard “Costs”";
const refreshRuns = vi.fn(async () => {});

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", respond);
  server.enabled = true;
  server.proposals = [runProposal];
  server.answer = (proposal, answer) =>
    decide(
      proposal.uuid,
      answer === "accept"
        ? {
            status: "accepted",
            result_uuid: proposal.kind === "start_run" ? "run-1" : "dashboard-1",
          }
        : { status: "rejected" },
    );
  useRunsStore.setState({ projectId: null, refresh: refreshRuns });
  useProjectStore.setState({ dashboards: [], dashboardsProjectId: null });
  const claims = btoa(JSON.stringify({ sub: "user-a", iss: "test" }));
  startSession(
    {
      access_token: `header.${claims}.signature`,
      refresh_token: "refresh",
      expires_in: 300,
      refresh_expires_in: 1800,
      token_type: "bearer",
    },
    false,
    "password",
  );
  const container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  respond.mockClear();
  refreshRuns.mockClear();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  document.body.replaceChildren();
  window.sessionStorage.clear();
});

describe("the button in the header", () => {
  it("counts the pending proposals and opens the list", async () => {
    server.proposals = [
      runProposal,
      dashboardProposal,
      { ...runProposal, uuid: "old", status: "expired" },
    ];
    await show();
    expect(button("2 changes wait for your answer")?.textContent).toBe("2");

    await click("2 changes wait for your answer");
    expect(dialogs()).toHaveLength(1);
    expect(review()).toContain("Laptop, through MCP");
    expect(review()).toContain("Expired");
  });

  it.each([
    ["changes are off", () => (server.enabled = false)],
    ["no proposal is pending", () => (server.proposals = [{ ...runProposal, status: "failed" }])],
    ["there are none", () => (server.proposals = [])],
  ])("is not there when %s", async (_, prepare) => {
    prepare();
    await show();

    expect(buttons()).toEqual([]);
    expect(pageText()).toBe("");
  });

  it("is not there, without an error, when the proposals cannot be read", async () => {
    respond.mockResolvedValueOnce(Response.json({ detail: "down" }, { status: 500 }));
    await show();

    expect(pageText()).toBe("");
  });

  it.each([
    [true, 2],
    [false, 1],
  ])("reads the proposals again on focus only while changes are on (%s)", async (on, count) => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    server.enabled = on;
    await show();
    expect(reads("/v1/proposals")).toBe(1);

    await act(() => vi.advanceTimersByTimeAsync(10_000));
    await act(async () => window.dispatchEvent(new Event("focus")));
    await settle();

    expect(reads("/v1/proposals")).toBe(count);
  });

  it("does not read the proposals again while the page is hidden", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    await show();
    const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    await act(() => vi.advanceTimersByTimeAsync(70_000));
    expect(reads("/v1/proposals"), "hidden").toBe(1);

    visibility.mockRestore();
    await act(() => vi.advanceTimersByTimeAsync(70_000));
    expect(reads("/v1/proposals"), "visible").toBe(2);
  });

  it("keeps the list open, and the focus in the page, after the last answer", async () => {
    await show();
    await click("1 change waits for your answer");
    await click(REVIEW_RUN);
    await click("Reject");
    expect(posts()).toEqual(["/v1/proposals/proposal-run/reject"]);
    expect(review()).toContain("You rejected this change.");
    expect(dialogs(), "the list stays under the review").toHaveLength(2);

    for (const left of [1, 0]) {
      const close = dialogs().at(-1)!.querySelector<HTMLElement>('[aria-label="Close"]')!;
      await act(async () => close.click());
      await settle();
      expect(dialogs()).toHaveLength(left);
    }
    expect(document.activeElement, "the button that opened the list is gone").not.toBe(
      document.body,
    );
  });
});

describe("the review", () => {
  it("shows the whole change of a run", async () => {
    await show("proposal-run");
    await click(REVIEW_RUN);

    for (const text of [
      "Laptop, through MCP",
      "Croatia",
      "Expires on",
      "Long-term planning (long-term-planning)",
      "example",
      "base",
      "revision-1",
      'label"1"',
      "count1",
      "2050",
      "Step solve/dispatch",
      'solver"highs"',
      "threads4",
    ])
      expect(review()).toContain(text);
  });

  it("shows the whole change of a dashboard", async () => {
    server.proposals = [dashboardProposal];
    await show("proposal-dashboard");
    await click(REVIEW_DASHBOARD);

    for (const text of [
      "Proposed byRai",
      "Costs",
      "The latest run of the scenario “base”",
      "Overview",
      "Total cost (total-cost)",
      "Load (load)",
    ])
      expect(review()).toContain(text);
  });

  it("answers nothing when it opens, and puts the focus on the title", async () => {
    await show("proposal-run");
    await click(REVIEW_RUN);

    expect(document.activeElement?.textContent).toBe("Start a run of Long-term planning");
    expect(document.activeElement?.tagName, "a title, which no key activates").toBe("H2");
    expect(dialogs()[0].querySelector("form"), "no form for Enter to send").toBeNull();
    expect(dialogs()[0].querySelector("a"), "no link before the answer").toBeNull();
    for (const type of ["keydown", "keyup"])
      await act(async () =>
        document.activeElement!.dispatchEvent(
          new KeyboardEvent(type, { key: "Enter", bubbles: true }),
        ),
      );
    await settle();
    expect(posts()).toEqual([]);
  });

  it("ignores the second click of a double click", async () => {
    await show("proposal-run");
    await click(REVIEW_RUN);
    await act(async () =>
      button("Accept")!.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 2 })),
    );

    expect(posts()).toEqual([]);
  });

  it("shows text of the AI as plain text, whole and wrapped", async () => {
    const long = "x".repeat(5000);
    const markup = '<img src=x onerror="alert(1)"> **bold** [link](https://evil.example)';
    server.proposals = [
      { ...runProposal, change: { ...runProposal.change, store: markup, inputs: { long } } },
    ];
    await show("proposal-run");
    await click(REVIEW_RUN);

    expect(review()).toContain(markup);
    expect(review()).toContain(long);
    expect(document.querySelector("img, strong, a")).toBeNull();
    const value = [...document.querySelectorAll("dd")].find((dd) => dd.textContent?.includes(long));
    expect(value?.className).toContain("wrap-anywhere");
    expect(value?.className).not.toMatch(/truncate|line-clamp|overflow-hidden/);
  });

  it.each([
    ["of an unknown kind", { kind: "delete_project" }],
    ["that is truncated", { change: { ...runProposal.change, truncated: true } }],
  ])("offers only to reject a proposal %s", async (_, changes) => {
    server.proposals = [{ ...runProposal, ...changes }];
    await show("proposal-run");
    await click("Review: A change that cannot be shown here");

    expect(button("Accept")).toBeUndefined();
    expect(review()).toContain("you can't accept it");
    await click("Reject");
    expect(posts()).toEqual(["/v1/proposals/proposal-run/reject"]);
  });
});

describe("accepting", () => {
  it("sends one answer, also after the review is closed and opened again", async () => {
    let finish = () => {};
    server.answer = (proposal) =>
      new Promise((resolve) => {
        finish = () => resolve(decide(proposal.uuid, { status: "accepted", result_uuid: "run-1" }));
      });
    await show("proposal-run");
    await click(REVIEW_RUN);
    await act(async () => {
      button("Accept")!.click();
      button("Accept")!.click();
    });
    await settle();
    expect(button("Accepting…")?.getAttribute("aria-disabled")).toBe("true");
    await click("Accepting…");
    await click("Reject");

    await click("Close");
    await click(REVIEW_RUN);
    await click("Accepting…");
    expect(posts()).toEqual(["/v1/proposals/proposal-run/accept"]);

    finish();
    await settle();
    expect(review()).toContain("Manta started the run.");
  });

  it("links to the run, refreshes the open project's runs and moves the focus", async () => {
    useRunsStore.setState({ projectId: "project-1" });
    await show("proposal-run");
    await click(REVIEW_RUN);
    await click("Accept");

    expect(refreshRuns).toHaveBeenCalledTimes(1);
    expect(document.activeElement?.getAttribute("role")).toBe("status");
    expect(button("Accept")).toBeUndefined();
    expect(button("1 change waits for your answer"), "nothing waits any more").toBeUndefined();
    const link = document.querySelector<HTMLAnchorElement>('[role="dialog"] a')!;
    expect(link.textContent).toBe("Open the run");

    await act(async () => link.click());
    await settle();
    expect(location.history.at(-1)).toBe("/project/project-1/run/run-1");
    expect(dialogs()).toHaveLength(0);
  });

  it("lists an accepted dashboard in the open project, next to the edited ones", async () => {
    const edited = { id: "mine", name: "Edited, not saved" } as Dashboard;
    useProjectStore.setState({
      dashboards: [edited],
      dashboardsProjectId: "project-1",
      dashboardsStatus: "ready",
    });
    server.proposals = [dashboardProposal];
    await show("proposal-dashboard");
    await click(REVIEW_DASHBOARD);
    await click("Accept");

    const { dashboards } = useProjectStore.getState();
    expect(dashboards.map((dashboard) => dashboard.name)).toEqual(["Costs", "Edited, not saved"]);
    expect(dashboards[1], "the edited dashboard is untouched").toBe(edited);
    expect(document.querySelector('[role="dialog"] a')?.getAttribute("href")).toBe(
      "/project/project-1/analyse/dashboard-1",
    );
  });

  it.each([
    ["expired", "This proposal expired on"],
    ["accepted", "You accepted this change."],
    ["rejected", "You rejected this change."],
    ["applying", "Manta is making this change."],
  ])("shows the real state after a 409: %s", async (status, text) => {
    server.answer = (proposal) => {
      decide(proposal.uuid, { status });
      return Response.json({ detail: "Not pending." }, { status: 409 });
    };
    await show("proposal-run");
    await click(REVIEW_RUN);
    await click("Accept");

    expect(review()).toContain(text);
    expect(button("Accept")).toBeUndefined();
    expect(document.querySelector('[role="alert"]')).toBeNull();
  });

  it("says why the change failed", async () => {
    server.answer = (proposal) =>
      decide(proposal.uuid, { status: "failed", error: "The scenario has changed." });
    await show("proposal-run");
    await click(REVIEW_RUN);
    await click("Accept");

    expect(review()).toContain("Manta couldn't make this change: The scenario has changed.");
  });

  it("says when the answer did not arrive, and lets the user try again", async () => {
    server.answer = () => Response.json({ detail: "Too busy." }, { status: 503 });
    await show("proposal-run");
    await click(REVIEW_RUN);
    await click("Accept");

    expect(document.querySelector('[role="alert"]')?.textContent).toBe(
      "Couldn't accept the change: Too busy.",
    );
    expect(button("Accept")?.getAttribute("aria-disabled")).not.toBe("true");
    await click("Reject");
  });
});

describe("the card in the chat", () => {
  it("shows the state of now, not the one it was made in", async () => {
    server.proposals = [{ ...runProposal, status: "accepted", result_uuid: "run-1" }];
    await show("proposal-run");

    expect(pageText()).toContain("Accepted");
    expect(pageText()).not.toContain("Waiting for your answer");
    expect(button("View: Start a run of Long-term planning")).toBeDefined();
  });

  it("is left out when the proposal is gone or changes are off", async () => {
    server.enabled = false;
    await show("proposal-run");

    expect(pageText()).toBe("");
  });

  it("makes the header count a proposal its list does not have yet", async () => {
    respond.mockResolvedValueOnce(Response.json({ enabled: true, items: [] }));
    await show("proposal-run");

    expect(button("1 change waits for your answer")).toBeDefined();
  });
});
