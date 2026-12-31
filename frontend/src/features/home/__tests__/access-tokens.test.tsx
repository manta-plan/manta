// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

// @vitest-environment happy-dom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { SWRConfig, type State } from "swr";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Router } from "wouter";
import { memoryLocation } from "wouter/memory-location";
import { HomePage } from "../../../pages/home";
import { startSession } from "../../auth/session";
import type { PersonalToken } from "../api";

vi.mock("../lib/tours", () => ({ startHomeTour: vi.fn() }));

const SECRET = "manta_pat_the-whole-secret-wxyz";

const laptop: PersonalToken = {
  uuid: "token-a",
  name: "Laptop",
  token_end: "abcd",
  created_at: "2026-01-01T10:00:00Z",
  expires_at: "2026-01-02T10:00:00Z",
  last_used_at: null,
  can_propose: false,
};

const server = {
  status: () =>
    Response.json({ enabled: true, changes_enabled: false }) as Response | Promise<Response>,
  create: () => Response.json({}, { status: 201 }),
  revoke: () => new Response(null, { status: 204 }),
  tokens: [] as PersonalToken[],
};

const answer = vi.fn(async (url: string, init?: RequestInit) => {
  const method = init?.method ?? "GET";
  if (url === "/v1/mcp/status") return server.status();
  if (url === "/v1/proposals") return Response.json({ enabled: false, items: [] });
  if (url.startsWith("/v1/projects")) return Response.json({ items: [] });
  if (url === "/v1/personal-tokens" && method === "GET")
    return Response.json({ items: server.tokens });
  if (url === "/v1/personal-tokens" && method === "POST") return server.create();
  if (url === "/v1/personal-tokens/token-a" && method === "DELETE") {
    const response = server.revoke();
    if (response.ok) server.tokens = [];
    return response;
  }
  throw new Error(`unexpected request: ${method} ${url}`);
});

function requests(method: string) {
  return answer.mock.calls.filter(([, init]) => (init?.method ?? "GET") === method);
}

let root: Root;
let cache: Map<string, State>;
let location: { navigate: (path: string) => void; history: string[] };

function signIn(method: "password" | "guest") {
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
    method,
  );
}

/** Lets the requests of the page answer and React draw what they bring. */
const settle = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 20)));

async function open(path: string) {
  const memory = memoryLocation({ path, record: true });
  location = memory;
  await act(async () => {
    root.render(
      <SWRConfig value={{ provider: () => cache }}>
        <Router hook={memory.hook}>
          <HomePage />
        </Router>
      </SWRConfig>,
    );
  });
  await settle();
}

async function click(label: string, within = "body") {
  const button = [...document.querySelectorAll<HTMLButtonElement>(`${within} button`)].find(
    (candidate) => (candidate.getAttribute("aria-label") ?? candidate.textContent) === label,
  );
  if (!button) throw new Error(`no button "${label}" in ${document.body.textContent}`);
  await act(async () => {
    button.focus();
    button.click();
  });
  await settle();
}

async function createToken(name: string) {
  const input = document.querySelector<HTMLInputElement>("form input")!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, name);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await click("Create token");
}

const pageText = () => document.body.textContent ?? "";
const menu = () => document.querySelector("nav")?.textContent ?? "";

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", answer);
  server.status = () => Response.json({ enabled: true, changes_enabled: false });
  server.create = () =>
    Response.json(
      { ...laptop, uuid: "token-b", token_end: "wxyz", token: SECRET },
      { status: 201 },
    );
  server.revoke = () => new Response(null, { status: 204 });
  server.tokens = [];
  cache = new Map();
  signIn("password");
  const container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  answer.mockClear();
  vi.unstubAllGlobals();
  document.body.replaceChildren();
  window.sessionStorage.clear();
});

describe("access to the page", () => {
  it("is offered when MCP is on", async () => {
    await open("/access-tokens");

    expect(menu()).toContain("Access tokens");
    expect(pageText()).toContain(`${window.location.origin}/v1/mcp`);
  });

  it.each([
    ["MCP is off", () => Response.json({ enabled: false })],
    ["the status cannot be read", () => Response.json({ detail: "down" }, { status: 500 })],
  ])("is hidden and falls back to Projects when %s", async (_, status) => {
    server.status = status;
    await open("/access-tokens");

    expect(menu()).toContain("Projects");
    expect(menu()).not.toContain("Access tokens");
    expect(location.history.at(-1), "a direct visit falls back like an unknown path").toBe("/");
    expect(pageText()).not.toContain("/v1/mcp");
  });

  it("is hidden from a guest, without asking for the status", async () => {
    signIn("guest");
    await open("/access-tokens");

    expect(menu()).not.toContain("Access tokens");
    expect(pageText()).not.toContain("/v1/mcp");
    expect(answer.mock.calls.map(([url]) => url)).not.toContain("/v1/mcp/status");
  });

  it("does not show the page while the status loads", async () => {
    server.status = () => new Promise<Response>(() => {});
    await open("/access-tokens");

    expect(menu()).not.toContain("Access tokens");
    expect(pageText()).not.toContain("/v1/mcp");
    expect(document.querySelector('main [aria-label="Loading"]')).not.toBeNull();
  });
});

describe("the tokens", () => {
  it("says when there are none", async () => {
    await open("/access-tokens");

    expect(pageText()).toContain("No active tokens.");
  });

  it("shows a new token once, and only on the page", async () => {
    await open("/access-tokens");
    server.tokens = [{ ...laptop, uuid: "token-b", token_end: "wxyz" }];
    await createToken("  Laptop ");

    expect(requests("POST").map(([, init]) => init?.body)).toEqual(['{"name":"Laptop"}']);
    expect(pageText()).toContain(SECRET);
    expect(pageText()).toContain("it won't be shown again");
    expect(document.querySelector("tbody")?.textContent).toContain("…wxyz");
    const stored = [window.localStorage, window.sessionStorage].map((storage) =>
      Array.from({ length: storage.length }, (_, i) => storage.getItem(storage.key(i)!)).join(),
    );
    expect(stored.join(), "the token is not in the browser's storage").not.toContain(SECRET);
    expect(JSON.stringify([...cache]), "the token is not in the query cache").not.toContain(SECRET);

    await act(async () => location.navigate("/"));
    await settle();
    await act(async () => location.navigate("/access-tokens"));
    await settle();

    expect(pageText(), "the token is still listed").toContain("…wxyz");
    expect(pageText(), "leaving the page forgets the token").not.toContain(SECRET);
  });

  it("says how long a token lasts before it is created", async () => {
    await open("/access-tokens");

    expect(document.querySelector("form")?.textContent).toContain("A token lasts 7 days");
  });

  it("asks for a name before it sends anything", async () => {
    await open("/access-tokens");
    await createToken("   ");

    expect(document.querySelector('[role="alert"]')?.textContent).toBe(
      "Enter a name for the token.",
    );
    expect(requests("POST")).toHaveLength(0);
  });

  it("says why the backend refuses another token", async () => {
    server.create = () =>
      Response.json({ detail: "You already have 10 active tokens." }, { status: 409 });
    await open("/access-tokens");
    await createToken("Laptop");

    expect(document.querySelector('[role="alert"]')?.textContent).toBe(
      "Couldn't create the token: You already have 10 active tokens.",
    );
  });

  it("does not offer proposing where the instance does not allow it", async () => {
    await open("/access-tokens");

    expect(document.querySelector('form input[type="checkbox"]')).toBeNull();
    expect(pageText()).not.toContain("propose");
  });

  it("lets a token propose changes only when the user ticks the box", async () => {
    server.status = () => Response.json({ enabled: true, changes_enabled: true });
    await open("/access-tokens");
    const box = () => document.querySelector<HTMLInputElement>('form input[type="checkbox"]')!;
    expect(box().labels?.[0].textContent).toBe("May propose changes");
    expect(box().checked, "off by default").toBe(false);

    await createToken("Reader");
    await act(async () => box().click());
    await createToken("Writer");

    expect(requests("POST").map(([, init]) => init?.body)).toEqual([
      '{"name":"Reader"}',
      '{"name":"Writer","can_propose":true}',
    ]);
    expect(box().checked, "off again for the next token").toBe(false);
  });

  it("marks the tokens that may propose changes", async () => {
    server.tokens = [
      { ...laptop, can_propose: true },
      { ...laptop, uuid: "token-b", name: "Reader" },
    ];
    await open("/access-tokens");

    const rows = [...document.querySelectorAll("tbody tr")].map((row) => row.textContent);
    expect(rows.map((row) => row?.includes("May propose changes"))).toEqual([true, false]);
  });

  it("asks before it revokes a token, then removes it from the list", async () => {
    server.tokens = [laptop];
    await open("/access-tokens");
    expect(document.querySelector("tbody")?.textContent).toContain("Never");

    await click("Revoke Laptop");
    expect(pageText()).toContain("Revoke “Laptop”?");
    expect(requests("DELETE"), "nothing is revoked before the user confirms").toHaveLength(0);

    await click("Revoke", '[role="dialog"]');
    expect(requests("DELETE").map(([url]) => url)).toEqual(["/v1/personal-tokens/token-a"]);
    expect(pageText()).toContain("No active tokens.");
  });

  it("moves the focus to the list once a token is revoked, as its button is gone", async () => {
    server.tokens = [laptop];
    await open("/access-tokens");
    await click("Revoke Laptop");
    await click("Revoke", '[role="dialog"]');

    expect(document.activeElement?.textContent).toBe("Active tokens");
  });

  it("forgets a new token that is revoked, and moves the focus to the list", async () => {
    server.create = () => Response.json({ ...laptop, token: SECRET }, { status: 201 });
    await open("/access-tokens");
    server.tokens = [laptop];
    await createToken("Laptop");
    expect(pageText()).toContain(SECRET);
    await click("Revoke Laptop");
    await click("Revoke", '[role="dialog"]');

    expect(pageText()).not.toContain(SECRET);
    expect(document.activeElement?.textContent).toBe("Active tokens");
  });

  it("returns the focus to the token's button when the user cancels", async () => {
    server.tokens = [laptop];
    await open("/access-tokens");
    await click("Revoke Laptop");
    await click("Cancel", '[role="dialog"]');

    expect(requests("DELETE")).toHaveLength(0);
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Revoke Laptop");
  });

  it("keeps a token listed when the backend did not revoke it", async () => {
    server.tokens = [laptop];
    server.revoke = () => Response.json({ detail: "MCP is disabled." }, { status: 404 });
    await open("/access-tokens");
    await click("Revoke Laptop");
    await click("Revoke", '[role="dialog"]');

    expect(requests("DELETE")).toHaveLength(1);
    expect(document.querySelector("tbody")?.textContent).toContain("Laptop");
  });
});
