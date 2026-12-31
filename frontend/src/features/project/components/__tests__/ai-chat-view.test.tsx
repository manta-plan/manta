// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { COMMUNITY_URL, DOCUMENTATION_URL } from "../../../../components/documentation-link";
import {
  chatReducer,
  initialChatState,
  type ChatAction,
  type ChatState,
} from "../../../chat/conversation";
import type { ChatRun, ChatStatus, ChatStreamEvent } from "../../../chat/types";
import { AiChatPanel, type ChatAvailability } from "../ai-chat-view";

// The panel is rendered to markup, as the tests run without a DOM: what each state shows is
// checked here, what the handlers do in chat/__tests__/conversation.test.ts.
beforeEach(() => {
  vi.stubGlobal("window", { matchMedia: () => ({ matches: true }) });
});

const status: ChatStatus = {
  enabled: true,
  model: "google/gemini-3.5-flash-lite",
  max_messages: 12,
  max_message_chars: 2000,
  max_history_chars: 6000,
  daily_message_limit: 20,
  messages_used_today: 3,
};

function chatAfter(...events: ChatStreamEvent[]): ChatState {
  const actions: ChatAction[] = [
    { type: "send", userId: "u-0", assistantId: "a-0", text: "Why did this run fail?" },
    ...events.map((event): ChatAction => ({ type: "event", event })),
  ];

  return actions.reduce(chatReducer, initialChatState);
}

function render(
  props: {
    availability?: ChatAvailability;
    status?: ChatStatus | null;
    chat?: ChatState;
    draft?: string;
    run?: ChatRun;
  } = {},
) {
  return renderToStaticMarkup(
    <AiChatPanel
      availability={props.availability ?? "ready"}
      status={props.status === null ? undefined : (props.status ?? status)}
      chat={props.chat ?? initialChatState}
      draft={props.draft ?? ""}
      run={props.run ?? null}
      onDraftChange={() => {}}
      onSend={() => {}}
      onStop={() => {}}
      onRetry={() => {}}
      onRemoveRun={() => {}}
      onClear={() => {}}
    />,
  );
}

const sendButton = /<button[^>]*aria-label="Send message"[^>]*>/;
const textarea = /<textarea[^>]*>/;

describe("AiChatPanel", () => {
  it("greets, and shows the disclaimer once and the questions left", () => {
    const html = render({ draft: "Hello" });

    expect(html).toContain("Hi, I&#x27;m Rai, Manta&#x27;s AI assistant.");
    expect(html).toContain("In this beta I read and explain, and I never change anything myself.");
    expect(html).toContain('role="log"');
    expect(html).toContain('aria-live="polite"');
    expect(html.match(/Rai is AI and can make mistakes./g)).toHaveLength(1);
    expect(html.match(/kept only in this browser tab, for up to 2 hours/g)).toHaveLength(1);
    expect(html).toContain("17 of 20 questions left today");
    expect(html).not.toContain("Clear chat");
    expect(html.match(textarea)?.[0]).not.toContain("disabled=");
    expect(html.match(sendButton)?.[0]).not.toContain("disabled=");
  });

  it("does not send an empty message", () => {
    expect(render({ draft: "   " }).match(sendButton)?.[0]).toContain('disabled=""');
  });

  it("turns Send into Stop while a reply is written, and keeps it out of the log until done", () => {
    const html = render({ chat: chatAfter({ type: "text_delta", text: "The solver" }) });

    expect(html).toContain('aria-label="Stop answering"');
    expect(html).not.toMatch(sendButton);
    expect(html.match(/<button[^>]*aria-label="Stop answering"[^>]*>/)?.[0]).not.toContain(
      "disabled=",
    );
    expect(html).toContain("Why did this run fail?");
    expect(html).toContain('aria-hidden="true"><svg');
    expect(html).toContain('<p class="break-words whitespace-pre-wrap">The solver</p>');
    expect(html.match(/Rai is AI and can make mistakes./g)).toHaveLength(1);
    expect(html.match(/kept only in this browser tab, for up to 2 hours/g)).toHaveLength(1);
  });

  it("shows Rai typing before the first word, and a lookup in plain words while it runs", () => {
    expect(render({ chat: chatAfter() })).toContain("Rai is typing…");

    const html = render({
      chat: chatAfter({ type: "tool_call", name: "get_run_logs", label: "Checking run logs" }),
    });

    expect(html).toContain("Checking run logs…");
    expect(html).not.toContain("get_run_logs");
    expect(html).not.toContain("<details");
  });

  it("shows a finished reply with its lookups folded away", () => {
    const html = render({
      chat: chatAfter(
        { type: "tool_call", name: "get_run_logs", label: "Checking run logs" },
        { type: "tool_result_summary", name: "get_run_logs", ok: false },
        { type: "tool_call", name: "search_docs", label: "Searching the docs" },
        { type: "tool_result_summary", name: "search_docs", ok: true },
        { type: "text_delta", text: "Line one\nLine two" },
        { type: "done", finish_reason: "stop" },
      ),
    });

    expect(html).toMatch(sendButton);
    expect(html).not.toContain("Stop answering");
    expect(html).toContain("Line one\nLine two");
    expect(html).toMatch(/<details[^>]*><summary[^>]*>2 lookups<\/summary>/);
    expect(html).not.toMatch(/<details[^>]*open/);
    expect(html).toContain("Checking run logs (failed)");
    expect(html).toContain("<li>Searching the docs</li>");
    expect(html).not.toContain("get_run_logs");
    expect(html).not.toContain("Retry");
  });

  it("offers Clear chat once there is a conversation", () => {
    const html = render({ chat: chatAfter({ type: "done", finish_reason: "stop" }) });

    expect(html.match(/<button[^>]*>Clear chat<\/button>/g)).toHaveLength(1);
    expect(render({ run: { id: "r1", name: "Base case 2030" } })).not.toContain("Clear chat");
  });

  it("does not show the blank lines a reply opens with after a lookup", () => {
    const html = render({
      chat: chatAfter(
        { type: "tool_call", name: "get_run_logs", label: "Checking run logs" },
        { type: "tool_result_summary", name: "get_run_logs", ok: true },
        { type: "text_delta", text: "\n\nThe solver" },
      ),
    });

    expect(html).toContain('<p class="break-words whitespace-pre-wrap">The solver</p>');
  });

  it("shows HTML in model text as text, never as markup", () => {
    const html = render({
      chat: chatAfter(
        { type: "text_delta", text: '<img src=x onerror="alert(1)"> done' },
        { type: "done", finish_reason: "stop" },
      ),
    });

    expect(html).not.toContain("<img");
    expect(html).toContain("&lt;img src=x onerror=&quot;alert(1)&quot;&gt; done");
  });

  it("formats the Markdown of a reply: bold, lists, and code", () => {
    const html = render({
      chat: chatAfter(
        {
          type: "text_delta",
          text: "## Steps\n\n1. Open the **Run** tab\n2. Set `p_nom_opt`\n\n- one\n- two [1]",
        },
        { type: "done", finish_reason: "stop" },
      ),
    });

    expect(html).toContain('<p class="font-semibold">Steps</p>');
    expect(html).toMatch(/<ol[^>]*>\s*<li>Open the <strong>Run<\/strong> tab<\/li>/);
    expect(html).toMatch(/<code[^>]*>p_nom_opt<\/code>/);
    expect(html).toMatch(/<ul[^>]*>\s*<li>one<\/li>\s*<li>two \[1\]<\/li>/);
    expect(html).not.toContain("**");
  });

  it("shows a link in a reply as its text only, and leaves an image out", () => {
    const html = render({
      chat: chatAfter(
        {
          type: "text_delta",
          text: "See [the log](https://evil.test/?q=secret) ![x](https://evil.test/pixel.png) and https://evil.test/bare",
        },
        { type: "done", finish_reason: "stop" },
      ),
    });

    expect(html).toContain("See the log");
    expect(html).not.toMatch(/<a[^>]*evil\.test/);
    expect(html).not.toContain("<img");
    expect(html).not.toContain("pixel.png");
  });

  it("marks a stopped reply and offers no retry", () => {
    const html = render({
      chat: [{ type: "stopped" } as const].reduce(
        chatReducer,
        chatAfter({ type: "text_delta", text: "The sol" }),
      ),
    });

    expect(html).toContain("The sol");
    expect(html).toContain("Stopped.");
    expect(html).toMatch(sendButton);
    expect(html).not.toContain("Retry");
  });

  it("links numbered sources in order to the published page and index sections", () => {
    const html = render({
      chat: chatAfter(
        { type: "text_delta", text: "See the scenario definition [1] and what to do next [2]." },
        {
          type: "citation",
          index: 2,
          markers: [2],
          title: "User guide",
          heading_path: "User guide › Next steps",
          url: "user-guide/index.md#next-steps",
        },
        {
          type: "citation",
          index: 1,
          markers: [1],
          title: "Concepts",
          heading_path: "Concepts > Scenario",
          url: "user-guide/concepts.md#scenario",
        },
        { type: "done", finish_reason: "stop" },
      ),
    });

    expect(html).toContain("Sources");
    const sources = html.slice(html.indexOf("Sources"), html.indexOf("</ol>"));
    expect(sources).toMatch(
      /\[1\].*>Concepts &gt; Scenario<\/a>.*\[2\].*>User guide › Next steps<\/a>/,
    );
    const links = Array.from(sources.matchAll(/<a [^>]*>/g), ([tag]) => tag);
    expect(links).toHaveLength(2);
    expect(links[0]).toContain(`href="${DOCUMENTATION_URL}user-guide/concepts/#scenario"`);
    expect(links[1]).toContain(`href="${DOCUMENTATION_URL}user-guide/#next-steps"`);
    for (const link of links) {
      expect(link).toContain('target="_blank"');
      expect(link).toContain('rel="noopener noreferrer"');
    }
  });

  it("links the root index without repeating its title", () => {
    const html = render({
      chat: chatAfter(
        { type: "text_delta", text: "Manta plans energy systems [1]." },
        {
          type: "citation",
          index: 1,
          markers: [1],
          title: "Manta",
          heading_path: "Manta",
          url: "index.md",
        },
        { type: "done", finish_reason: "stop" },
      ),
    });

    expect(html).toContain(`href="${DOCUMENTATION_URL}"`);
    expect(html).toContain(">Manta</a>");
  });

  it("links a PyPSA source to its section on docs.pypsa.org", () => {
    const url = "https://docs.pypsa.org/v1.4.0/user-guide/components/generators/#capacity";
    const html = render({
      chat: chatAfter(
        { type: "text_delta", text: "A generator has a capacity [1]." },
        {
          type: "citation",
          index: 1,
          markers: [1],
          title: "PyPSA: Generators",
          heading_path: "Generators > Capacity",
          url,
        },
        { type: "done", finish_reason: "stop" },
      ),
    });

    const sources = html.slice(html.indexOf("Sources"), html.indexOf("</ol>"));
    expect(sources).toContain(`href="${url}"`);
    expect(sources).toContain(">PyPSA: Generators · Generators &gt; Capacity</a>");
  });

  it.each([
    "https://example.org/page.md",
    "https://docs.pypsa.org.example.org/v1.4.0/user-guide/",
    "http://docs.pypsa.org/v1.4.0/user-guide/",
    "//example.org/page.md",
    "javascript:alert(1)",
    "/page.md",
    "../page.md",
    "%2e%2e/page.md",
    "",
  ])("keeps an invalid source unlinked for %j", (url) => {
    const html = render({
      chat: chatAfter(
        { type: "text_delta", text: "A scenario is a set of choices [1]." },
        { type: "citation", index: 1, markers: [1], title: "Concepts", heading_path: "", url },
        { type: "done", finish_reason: "stop" },
      ),
    });

    const sources = html.slice(html.indexOf("Sources"), html.indexOf("</ol>"));
    expect(sources).toContain("Concepts (link unavailable)");
    expect(sources).not.toContain("<a ");
  });

  it("lists only the sources the reply cites, each section once, numbered as listed", () => {
    const concepts = { title: "Concepts", heading_path: "Concepts > Scenario" };
    const html = render({
      chat: chatAfter(
        { type: "text_delta", text: "A scenario is a set of choices [2], kept per project [4]." },
        { type: "citation", index: 1, markers: [2], ...concepts, url: "concepts.md#scenario" },
        {
          type: "citation",
          index: 2,
          markers: [3],
          title: "Runs",
          heading_path: "",
          url: "runs.md",
        },
        { type: "citation", index: 3, markers: [4], ...concepts, url: "concepts.md#scenario" },
        { type: "done", finish_reason: "stop" },
      ),
    });

    expect(html, "the text points to the source as listed").toContain(
      "A scenario is a set of choices [1], kept per project [1].",
    );
    const sources = html.slice(html.indexOf("Sources"), html.indexOf("</ol>"));
    expect(sources.match(/<li/g), "one entry, for the one cited section").toHaveLength(1);
    expect(sources).toMatch(/\[1\]<\/span>.*>Concepts &gt; Scenario<\/a>/);
    expect(sources, "the uncited page is not a source").not.toContain("Runs");
  });

  it("lists no sources under a reply that cites none", () => {
    const html = render({
      chat: chatAfter(
        { type: "text_delta", text: "The documentation does not describe this." },
        {
          type: "citation",
          index: 1,
          markers: [1],
          title: "Runs",
          heading_path: "",
          url: "user-guide/runs.md",
        },
        { type: "done", finish_reason: "stop" },
      ),
    });

    expect(html).toContain("The documentation does not describe this.");
    expect(html).not.toContain("Sources");
  });

  it("lists no sources under a stopped reply", () => {
    const html = render({
      chat: [{ type: "stopped" } as const].reduce(
        chatReducer,
        chatAfter(
          { type: "text_delta", text: "A scenario is [1]" },
          {
            type: "citation",
            index: 1,
            markers: [1],
            title: "Concepts",
            heading_path: "",
            url: "concepts.md",
          },
        ),
      ),
    });

    expect(html).toContain("Stopped.");
    expect(html).not.toContain("Sources");
  });

  it("shows an error as an alert with a retry", () => {
    const html = render({
      chat: chatAfter(
        { type: "text_delta", text: "The" },
        { type: "error", code: "timeout", message: "upstream read timeout" },
      ),
    });

    expect(html).toMatch(/<p[^>]*role="alert"[^>]*>.*The answer took too long/);
    expect(html).not.toContain("upstream read timeout");
    expect(html).toMatch(/<button[^>]*>Retry<\/button>/);
  });

  it("shows an interrupted reply with what was written and a retry", () => {
    const html = render({
      chat: chatAfter({ type: "text_delta", text: "The solver" }, { type: "interrupted" }),
    });

    expect(html).toContain("The solver");
    expect(html).toMatch(/role="alert"[^>]*>.*The answer was interrupted before it finished/);
    expect(html).toMatch(/<button[^>]*>Retry<\/button>/);
  });

  it("offers a retry on the last reply only", () => {
    const failed = chatAfter({ type: "interrupted" });
    const chat = [
      { type: "send", userId: "u-1", assistantId: "a-1", text: "And now?" } as const,
      { type: "event", event: { type: "done", finish_reason: "stop" } } as const,
    ].reduce(chatReducer, failed);

    expect(render({ chat })).not.toContain("Retry");
  });

  it("invites to the community forum in the greeting only when chat is ready", () => {
    const html = render();
    const link = html.match(/<a [^>]*>on our Discourse community<\/a>/)?.[0] ?? "";

    expect(html).toContain("You can also ask questions or start a discussion,");
    expect(link, "the greeting links the forum").toContain(`href="${COMMUNITY_URL}"`);
    expect(link).toContain('target="_blank"');
    expect(link).toContain('rel="noopener noreferrer"');
    expect(render({ availability: "disabled" }), "no invitation when chat is off").not.toContain(
      COMMUNITY_URL,
    );
  });

  it("names the model in the greeting only when the status has one", () => {
    expect(render(), "the model shows when set").toContain(
      "Running on google/gemini-3.5-flash-lite.",
    );
    expect(render({ status: { ...status, model: null } }), "no model line when null").not.toContain(
      "Running on",
    );
  });

  it.each([
    ["chat is turned off", { ...status, enabled: false }],
    ["the status cannot be read", null],
  ])("is disabled and says so when %s", (_case, disabledStatus) => {
    const html = render({ availability: "disabled", status: disabledStatus, draft: "Hello" });

    expect(html).toContain(
      "Rai, the AI assistant, isn&#x27;t available in this deployment yet. Once it is, you can ask it about Manta and your runs here.",
    );
    expect(html).not.toContain("Coming soon");
    expect(html).not.toContain("Manta&#x27;s AI assistant");
    expect(html).not.toContain("Running on");
    expect(html.match(textarea)?.[0]).toContain('disabled=""');
    expect(html.match(sendButton)?.[0]).toContain('disabled=""');
    expect(html.match(sendButton)?.[0]).toContain(
      'title="The AI assistant isn&#x27;t available in this deployment"',
    );
    expect(html).not.toContain("questions left today");
  });

  it("waits for the status before greeting, and does not send meanwhile", () => {
    const html = render({ availability: "loading", status: null, draft: "Hello" });

    expect(html).toContain("Rai is typing…");
    expect(html).not.toContain("Manta&#x27;s AI assistant");
    expect(html).not.toContain("isn&#x27;t available in this deployment");
    expect(html.match(sendButton)?.[0]).toContain('disabled=""');
  });

  it("says in words when the daily questions are used up, and stops taking input", () => {
    const html = render({
      status: { ...status, messages_used_today: 20 },
      draft: "One more",
      chat: chatAfter({ type: "interrupted" }),
    });

    expect(html).toMatch(
      /role="status".*You have used all of today&#x27;s questions \(20 of 20\)\. Try again tomorrow\./,
    );
    expect(html).toContain("0 of 20 questions left today");
    expect(html.match(textarea)?.[0]).toContain('disabled=""');
    expect(html.match(sendButton)?.[0]).toContain('disabled=""');
    expect(html).not.toContain("Retry");
  });

  it("shows no meter when the deployment sets no daily limit", () => {
    const html = render({ status: { ...status, daily_message_limit: 0 }, draft: "Hello" });

    expect(html).not.toContain("questions left today");
    expect(html.match(sendButton)?.[0]).not.toContain("disabled=");
  });

  it("counts characters near the limit and refuses a message over it", () => {
    const short = { ...status, max_message_chars: 10 };

    expect(render({ status: short, draft: "1234567" })).not.toContain("characters");
    expect(render({ status: short, draft: "12345678" })).toContain("8 of 10 characters");

    const over = render({ status: short, draft: "123456789012" });

    expect(over).toContain("Too long by 2 characters (the limit is 10).");
    expect(over.match(sendButton)?.[0]).toContain('disabled=""');
    expect(over.match(textarea)?.[0]).toContain('aria-invalid="true"');
  });

  it("holds a message to the history limit when that is the smaller one", () => {
    const html = render({
      status: { ...status, max_message_chars: 2000, max_history_chars: 10 },
      draft: "123456789012",
    });

    expect(html).toContain("Too long by 2 characters (the limit is 10).");
    expect(html.match(sendButton)?.[0]).toContain('disabled=""');
  });

  it("shows the run it is about, removable until the conversation starts", () => {
    const run = { id: "r1", name: "Base case 2030" };
    const before = render({ run });
    const after = render({ run, chat: chatAfter({ type: "done", finish_reason: "stop" }) });

    expect(before).toContain("Run: Base case 2030");
    expect(before).toContain('aria-label="Context: run Base case 2030, remove"');
    expect(after).toContain("Run: Base case 2030");
    expect(after).not.toContain("Context: run Base case 2030, remove");
    expect(render()).not.toContain("Run:");
  });
});
