// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import { useStore } from "zustand";
import { LuCircleAlert, LuSend, LuSquare, LuWorkflow, LuX } from "react-icons/lu";
import { useChatStatus } from "../../chat/api";
import {
  canRetry,
  createChatSession,
  questionsLeft,
  scheduleRunQuestion,
  type ChatMessage,
  type ChatState,
} from "../../chat/conversation";
import { citedSources, numberMarkers } from "../../chat/citations";
import { chatRetentionMs } from "../../chat/storage";
import type { ChatRun, ChatStatus } from "../../chat/types";
import { ProposalCard } from "../../proposals/components/proposal-card";
import { RaiAnimated, RaiMascot } from "./rai-mascot";
import { COMMUNITY_URL, DOCUMENTATION_URL } from "../../../components/documentation-link";

const GREETING = `Hi, I'm Rai, Manta's AI assistant. Ask me about Manta, such as "What is a playbook?", and I'll answer from the documentation and list the pages I used. Or ask about your runs, such as "Why did my last run fail?", and I'll read the run's blocks and log and explain them.

In this beta I read and explain, and I never change anything myself. We plan to expand my capabilities so that I can draft scenarios, fill in run settings, explain and debug results, and build custom charts for you. I can also integrate with your favorite AI provider, or run on a local model!`;

// Shown when the deployment has chat turned off, and when its status cannot be read.
const DISABLED_GREETING =
  "Rai, the AI assistant, isn't available in this deployment yet. Once it is, you can ask it about Manta and your runs here.";

// The share of the message limit from which the character count shows.
const COUNTER_FROM = 0.8;

const prefersReducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

// How long the greeting takes to type out, whatever its length: quick enough to
// read as near-instant, slow enough that the typing still shows.
const TYPE_DURATION_MS = 600;

/**
 * Types `text` out once on mount, with a caret. The untyped rest is laid out
 * invisibly so the bubble keeps its final size and nothing reflows. Screen
 * readers get the full text at once; reduced motion skips the effect.
 */
function TypewriterText({ text }: { text: string }) {
  const [count, setCount] = useState(() => (prefersReducedMotion() ? text.length : 0));

  const typing = count < text.length;

  useEffect(() => {
    if (!typing) return;
    const start = performance.now();
    let frame = requestAnimationFrame(function tick(now) {
      const next = Math.min(
        text.length,
        Math.floor(((now - start) / TYPE_DURATION_MS) * text.length),
      );
      setCount(next);
      if (next < text.length) frame = requestAnimationFrame(tick);
    });
    return () => cancelAnimationFrame(frame);
    // Starts once; `typing` only flips when it finishes.
  }, [text, typing]);

  return (
    <>
      <span className="sr-only">{text}</span>
      <span aria-hidden>
        {text.slice(0, count)}
        {/* Zero-width anchor, so the caret can't push words onto the next line. */}
        {typing && (
          <span className="relative">
            <span className="bg-accent-400 absolute top-0 left-px h-[1.2em] w-[2px] animate-pulse" />
          </span>
        )}
        <span className="invisible">{text.slice(count)}</span>
      </span>
    </>
  );
}

/** `loading` until the chat status is known; `disabled` when chat is off or the status failed. */
export type ChatAvailability = "loading" | "disabled" | "ready";

const typingClassName = "text-surface-400 animate-pulse motion-reduce:animate-none";

function citationLabel(title: string, heading: string) {
  if (heading === "" || heading === title) return title;
  if (heading.startsWith(`${title} > `) || heading.startsWith(`${title} › `)) return heading;
  return `${title} · ${heading}`;
}

/**
 * The address a source opens, or null when `url` is neither a page of Manta's docs, as a path
 * such as `user-guide/concepts.md#scenario`, nor a full address on docs.pypsa.org.
 */
function citationHref(url: string) {
  if (/^https:\/\/docs\.pypsa\.org\/[\w.\-/]*(#.*)?$/.test(url)) return url;

  const match = /^((?:[\w-]+\/)*)([\w-]+)\.md(#.*)?$/.exec(url);
  if (!match) return null;

  const [, directory, page, fragment = ""] = match;
  const path = page === "index" ? directory : `${directory}${page}/`;
  return `${DOCUMENTATION_URL}${path}${fragment}`;
}

function CitationLink({ url, children }: { url: string; children: string }) {
  const href = citationHref(url);
  if (href === null) {
    return <span className="min-w-0 break-words">{children} (link unavailable)</span>;
  }

  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className="text-accent-200 hover:text-surface-50 min-w-0 break-words underline underline-offset-2"
    >
      {children}
    </a>
  );
}

const codeClassName = "bg-surface-900/60 rounded px-1 font-mono text-[11px]";

// A heading is shown as a bold line: a reply is a few sentences, not a page.
const heading: Components["h1"] = ({ children }) => <p className="font-semibold">{children}</p>;

const markdownComponents: Components = {
  // Keeps a single line break, which Markdown would fold away: log lines stay on their own lines.
  p: ({ children }) => <p className="break-words whitespace-pre-wrap">{children}</p>,
  ul: ({ children }) => <ul className="list-disc space-y-0.5 pl-4">{children}</ul>,
  ol: ({ children, start }) => (
    <ol start={start} className="list-decimal space-y-0.5 pl-4">
      {children}
    </ol>
  ),
  code: ({ children }) => <code className={codeClassName}>{children}</code>,
  pre: ({ children }) => <pre className="overflow-x-auto whitespace-pre-wrap">{children}</pre>,
  blockquote: ({ children }) => (
    <blockquote className="border-surface-500 border-l-2 pl-2">{children}</blockquote>
  ),
  h1: heading,
  h2: heading,
  h3: heading,
  h4: heading,
  h5: heading,
  h6: heading,
};

// The model repeats text from run names and logs, which a user of another tool may have
// written. A link or an image from it could send the reader, or their browser, anywhere,
// so neither is rendered; the sources below a reply are the only links.
const disallowedMarkdown = ["a", "img"];

/**
 * A reply's text, with its Markdown formatted: bold, lists, and code. HTML in it is
 * shown as text, a link is shown as its text only, and an image is left out.
 */
function ReplyText({ text }: { text: string }) {
  return (
    <div className="space-y-1.5 break-words">
      <ReactMarkdown
        components={markdownComponents}
        disallowedElements={disallowedMarkdown}
        unwrapDisallowed
      >
        {text}
      </ReactMarkdown>
    </div>
  );
}

// One reply of Rai: the text, then what it looked up, its sources and how it ended.
function AssistantMessage({ message, onRetry }: { message: ChatMessage; onRetry?: () => void }) {
  const isStreaming = message.status === "streaming";
  const runningTool = message.tools.findLast((tool) => tool.state === "running");
  const hasFailed = canRetry(message);
  const sources = citedSources(message);
  // A reply may open with blank lines, after a lookup.
  const text = numberMarkers(message.text, sources).trim();

  return (
    // Hidden from screen readers while it is written, so the log announces it once, finished.
    <div className="flex items-start gap-2" aria-hidden={isStreaming || undefined}>
      <RaiMascot size={24} className="text-accent-500 mt-1.5 shrink-0" />
      <div className="bg-surface-700/60 text-surface-100 max-w-[85%] rounded-lg px-3 py-1.5 text-[12px] leading-relaxed">
        {text !== "" && <ReplyText text={text} />}
        {isStreaming && (text === "" || runningTool !== undefined) && (
          <p className={typingClassName}>
            {runningTool === undefined ? "Rai is typing…" : `${runningTool.label}…`}
          </p>
        )}
        {!isStreaming && message.tools.length > 0 && (
          <details className="text-surface-300 mt-1 text-[11px]">
            <summary className="hover:text-surface-100 focus-visible:text-surface-50 cursor-pointer outline-none focus-visible:underline">
              {message.tools.length === 1 ? "1 lookup" : `${message.tools.length} lookups`}
            </summary>
            <ul className="mt-0.5 space-y-0.5 pl-3">
              {message.tools.map((tool, index) => (
                // Only ever appended to, so the position is a stable key.
                <li key={index}>
                  {tool.label}
                  {tool.state === "failed" && " (failed)"}
                </li>
              ))}
            </ul>
          </details>
        )}
        {sources.length > 0 && (
          <div className="border-surface-600/60 mt-1.5 border-t pt-1.5 text-[11px]">
            <p className="text-surface-300 font-semibold tracking-wide uppercase">Sources</p>
            <ol className="mt-0.5 space-y-0.5">
              {sources.map((source) => (
                <li key={source.index} className="flex gap-1.5">
                  <span className="text-surface-300 shrink-0">[{source.index}]</span>
                  <CitationLink url={source.url}>
                    {citationLabel(source.title, source.heading_path)}
                  </CitationLink>
                </li>
              ))}
            </ol>
          </div>
        )}
        {!isStreaming && message.proposals.length > 0 && (
          <div className="mt-1.5 space-y-1.5">
            {message.proposals.map((uuid) => (
              <ProposalCard key={uuid} uuid={uuid} />
            ))}
          </div>
        )}
        {message.note !== null &&
          (hasFailed ? (
            <p className="mt-1 flex items-start gap-1.5" role="alert">
              <LuCircleAlert size={12} className="text-danger-500 mt-1 shrink-0" aria-hidden />
              {message.note}
            </p>
          ) : (
            <p className="text-surface-300 mt-1 text-[11px]">{message.note}</p>
          ))}
        {hasFailed && onRetry !== undefined && (
          <button
            type="button"
            onClick={onRetry}
            className="border-surface-600 text-surface-200 hover:bg-surface-700 focus-visible:bg-surface-700 mt-1.5 rounded border px-2 py-0.5 text-[11px] font-medium outline-none"
          >
            Retry
          </button>
        )}
      </div>
    </div>
  );
}

interface AiChatPanelProps {
  availability: ChatAvailability;
  /** Undefined until it has loaded, and when it could not be read. */
  status: ChatStatus | undefined;
  chat: ChatState;
  draft: string;
  /** The run the conversation is about; fixed once the conversation has started. */
  run: ChatRun | null;
  onDraftChange: (draft: string) => void;
  /** Called with the trimmed text, only when it can be sent. */
  onSend: (text: string) => void;
  onStop: () => void;
  onRetry: () => void;
  onRemoveRun: () => void;
  /** Empties the conversation, on screen and in the tab's storage. */
  onClear: () => void;
}

/** The chat as it looks for a given state; `AiChatView` gives it the state and does the work. */
export function AiChatPanel({
  availability,
  status,
  chat,
  draft,
  run,
  onDraftChange,
  onSend,
  onStop,
  onRetry,
  onRemoveRun,
  onClear,
}: AiChatPanelProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const { messages, isStreaming } = chat;

  useEffect(() => {
    scrollRef.current?.scrollTo({
      top: scrollRef.current.scrollHeight,
      // Smooth scrolling can't keep up with a reply that grows many times a second.
      behavior: isStreaming || prefersReducedMotion() ? "auto" : "smooth",
    });
  }, [messages, isStreaming, availability]);

  const text = draft.trim();
  const left = status === undefined ? null : questionsLeft(status);
  const isOutOfQuestions = availability === "ready" && left === 0;
  // One request carries the whole history, so a message can be no longer than that either.
  const charLimit =
    status === undefined ? 0 : Math.min(status.max_message_chars, status.max_history_chars);
  const maxChars = charLimit > 0 ? charLimit : null;
  const isTooLong = maxChars !== null && text.length > maxChars;
  const showsCounter = maxChars !== null && text.length >= maxChars * COUNTER_FROM;
  const canSend = availability === "ready" && !isOutOfQuestions && text !== "" && !isTooLong;
  const hasStarted = messages.length > 0;
  const sendTitle =
    availability === "disabled"
      ? "The AI assistant isn't available in this deployment"
      : isOutOfQuestions
        ? "No questions left today"
        : isTooLong
          ? "The message is too long"
          : "Send message";

  const send = () => {
    if (canSend && !isStreaming) onSend(text);
  };

  return (
    <div className="flex h-full flex-col">
      <div
        ref={scrollRef}
        role="log"
        aria-live="polite"
        aria-label="Conversation with Rai"
        className="flex-1 space-y-3 overflow-y-auto p-3"
      >
        {availability === "loading" ? (
          <div className="flex items-start gap-2">
            <RaiMascot size={24} className="text-accent-500 mt-1.5 shrink-0" />
            <div className="bg-surface-700/60 rounded-lg px-3 py-1.5 text-[12px]">
              <span className={typingClassName}>Rai is typing…</span>
            </div>
          </div>
        ) : (
          <div className="flex items-start gap-2">
            {/* Rai waves hello on the greeting, then settles. */}
            <RaiAnimated motion="wave" size={24} className="text-accent-500 mt-1.5 shrink-0" />
            <div className="bg-surface-700/60 text-surface-100 max-w-[85%] rounded-lg px-3 py-1.5 text-[12px] leading-relaxed">
              <p className="whitespace-pre-line">
                <TypewriterText
                  key={availability}
                  text={availability === "ready" ? GREETING : DISABLED_GREETING}
                />
              </p>
              {availability === "ready" && (
                <p className="mt-1.5">
                  You can also ask questions or start a discussion,{" "}
                  <a
                    href={COMMUNITY_URL}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-accent-200 hover:text-surface-50 underline underline-offset-2"
                  >
                    on our Discourse community
                  </a>
                  .
                </p>
              )}
              <p className="mt-1.5">
                <a
                  href={`${DOCUMENTATION_URL}roadmap/ai/`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-accent-200 hover:text-surface-50 underline underline-offset-2"
                >
                  Read what we plan for AI in Manta
                </a>
              </p>
              {availability === "ready" && status !== undefined && status.model !== null && (
                <p className="text-surface-300 mt-1.5 text-[11px]">Running on {status.model}.</p>
              )}
            </div>
          </div>
        )}
        {messages.map((message, index) =>
          message.role === "user" ? (
            <div key={message.id} className="flex flex-row-reverse items-start gap-2">
              <div className="bg-accent-600 max-w-[85%] rounded-lg px-3 py-1.5 text-[12px] leading-relaxed break-words whitespace-pre-wrap text-white">
                {message.text}
              </div>
            </div>
          ) : (
            <AssistantMessage
              // A finished reply is a new element, which is what makes the log announce it.
              key={message.status === "streaming" ? `${message.id}:streaming` : message.id}
              message={message}
              onRetry={
                index === messages.length - 1 && availability === "ready" && !isOutOfQuestions
                  ? onRetry
                  : undefined
              }
            />
          ),
        )}
      </div>

      <div className="border-surface-600/60 shrink-0 border-t p-2">
        {run !== null && (
          <div className="mb-1.5 flex">
            <span className="border-surface-600 bg-surface-700/60 text-surface-200 inline-flex max-w-full items-center gap-1 rounded border py-0.5 pr-1 pl-1.5 text-[11px]">
              <LuWorkflow size={11} className="shrink-0" aria-hidden />
              <span className="truncate" title={run.name}>
                Run: {run.name}
              </span>
              {!hasStarted && (
                <button
                  type="button"
                  aria-label={`Context: run ${run.name}, remove`}
                  title="Ask without this run"
                  onClick={onRemoveRun}
                  className="text-surface-300 hover:bg-surface-700 hover:text-surface-50 focus-visible:bg-surface-700 focus-visible:text-surface-50 shrink-0 rounded p-0.5 outline-none"
                >
                  <LuX size={11} />
                </button>
              )}
            </span>
          </div>
        )}
        {isOutOfQuestions && status !== undefined && (
          <p
            className="text-surface-100 mb-1.5 flex items-start gap-1.5 px-1 text-[11px]"
            role="status"
          >
            <LuCircleAlert size={12} className="text-warn-500 mt-0.5 shrink-0" aria-hidden />
            <span>
              You have used all of today&apos;s questions ({status.messages_used_today} of{" "}
              {status.daily_message_limit}). Try again tomorrow.
            </span>
          </p>
        )}
        <div className="border-surface-600 bg-surface-900/60 flex items-end gap-1.5 rounded-md border p-1.5">
          <textarea
            aria-label="Message to Rai"
            value={draft}
            onChange={(e) => onDraftChange(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                send();
              }
            }}
            placeholder="Ask Rai…"
            rows={1}
            disabled={availability === "disabled" || isOutOfQuestions}
            aria-invalid={isTooLong || undefined}
            className="text-surface-100 placeholder:text-surface-400 max-h-24 flex-1 resize-none bg-transparent px-1.5 py-1 text-[12px] outline-none disabled:cursor-not-allowed"
          />
          {/* One button for both, so the keyboard focus stays put when Send turns into Stop. */}
          <button
            type="button"
            onClick={isStreaming ? onStop : send}
            disabled={!isStreaming && !canSend}
            aria-label={isStreaming ? "Stop answering" : "Send message"}
            title={isStreaming ? "Stop answering" : sendTitle}
            className="text-surface-300 hover:bg-surface-700 hover:text-surface-50 focus-visible:bg-surface-700 focus-visible:text-surface-50 flex h-6 w-6 shrink-0 items-center justify-center rounded outline-none disabled:pointer-events-none disabled:opacity-40"
          >
            {isStreaming ? <LuSquare size={12} /> : <LuSend size={13} />}
          </button>
        </div>
        {showsCounter && (
          <p className="text-surface-200 mt-1 px-1 text-right text-[10px]" aria-live="polite">
            {isTooLong
              ? `Too long by ${text.length - maxChars} characters (the limit is ${maxChars}).`
              : `${text.length} of ${maxChars} characters`}
          </p>
        )}
        <div className="text-surface-300 mt-1.5 px-1 text-[10px]">
          <p>
            Rai is AI and can make mistakes. This chat is kept only in this browser tab, for up to 2
            hours. See our{" "}
            <a
              href="/privacy"
              target="_blank"
              rel="noopener noreferrer"
              className="hover:text-surface-100 underline"
            >
              privacy policy
            </a>
            .
          </p>
          <div className="mt-0.5 flex items-center justify-between gap-x-3">
            <span>
              {availability === "ready" &&
                status !== undefined &&
                left !== null &&
                `${left} of ${status.daily_message_limit} questions left today`}
            </span>
            {hasStarted && (
              <button
                type="button"
                onClick={onClear}
                className="text-surface-200 hover:bg-surface-700 hover:text-surface-50 focus-visible:bg-surface-700 focus-visible:text-surface-50 -mr-1 shrink-0 rounded px-1 outline-none"
              >
                Clear chat
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

const ChatContext = createContext<ReturnType<typeof createChatSession> | null>(null);

export function ChatProvider({ userId, children }: { userId: string; children: ReactNode }) {
  const [session] = useState(() => createChatSession(userId));
  const savedAt = useStore(session.store, (state) => state.savedAt);

  useEffect(() => session.cancel, [session]);
  useEffect(() => {
    if (savedAt === null) return;
    const timer = setTimeout(
      () => session.reset(),
      Math.max(0, savedAt + chatRetentionMs - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [session, savedAt]);

  return <ChatContext.Provider value={session}>{children}</ChatContext.Provider>;
}

export function AiChatView({ run, question }: { run?: ChatRun; question?: string }) {
  const { status, hasFailed, refresh } = useChatStatus();
  const session = useContext(ChatContext);
  if (!session) throw new Error("AiChatView requires a ChatProvider");
  const { chat, run: runContext } = useStore(session.store);
  const [draft, setDraft] = useState(question ?? "");
  const pendingQuestion = useRef(question);

  useEffect(() => {
    if (run === undefined && question === undefined) return;
    session.reset(run);
    return () => {
      if (session.store.getState().chat.messages.length === 0) session.reset();
    };
  }, [session, run, question]);

  useEffect(
    () =>
      scheduleRunQuestion(pendingQuestion, draft, status, hasFailed, (text, ready) => {
        if (session.send(text, ready, refresh)) setDraft("");
      }),
    [session, status, hasFailed, refresh, draft],
  );

  const availability: ChatAvailability =
    status === undefined
      ? hasFailed
        ? "disabled"
        : "loading"
      : status.enabled
        ? "ready"
        : "disabled";

  return (
    <AiChatPanel
      availability={availability}
      status={status}
      chat={chat}
      draft={draft}
      run={runContext}
      onDraftChange={(value) => {
        pendingQuestion.current = undefined;
        setDraft(value);
      }}
      onSend={(text) => {
        if (status !== undefined && session.send(text, status, refresh)) setDraft("");
      }}
      onStop={session.stop}
      onRetry={() => {
        if (status !== undefined) void session.retry(status, refresh);
      }}
      onRemoveRun={() => {
        pendingQuestion.current = undefined;
        session.reset();
      }}
      onClear={() => session.reset()}
    />
  );
}
