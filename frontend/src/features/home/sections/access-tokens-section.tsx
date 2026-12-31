// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { useRef, useState, type SubmitEvent } from "react";
import { LuCopy, LuRotateCw } from "react-icons/lu";
import { ConfirmDialog } from "../../../components/confirm-dialog";
import { SkeletonRows } from "../../../components/element-states";
import { showToast } from "../../../utils/toasts";
import { createPersonalToken, revokePersonalToken } from "../api";
import type { CreatedPersonalToken, PersonalToken } from "../api";
import { HomeCard, HomeSectionFrame } from "../components/home-primitives";
import { SectionHeader } from "../components/section-header";
import { useMcpChangesEnabled, usePersonalTokens } from "../lib/home-data";

const MAX_TOKEN_NAME_LENGTH = 100;
/** Follows the lifetime the backend gives a token. */
const TOKEN_LIFETIME_NOTE = "A token lasts 7 days, then it stops working.";

const secondaryButton =
  "border-surface-600 bg-surface-800 text-surface-200 hover:bg-surface-700 focus-visible:border-accent-500 flex h-8 shrink-0 items-center gap-1.5 rounded border px-3 text-[12px] font-medium outline-none";

function shownDate(timestamp: string) {
  return new Date(timestamp).toLocaleString();
}

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

/** A value to copy, named `what` in the button's label and the toasts. */
function CopyableValue({ value, what }: { value: string; what: string }) {
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      showToast({ title: `Copied ${what}` });
    } catch {
      showToast({ title: `Couldn't copy ${what}`, description: "Select the text and copy it." });
    }
  };

  return (
    <div className="mt-2 flex items-center gap-2">
      <code className="border-surface-600 bg-surface-900 text-surface-50 min-w-0 flex-1 rounded border px-2 py-1.5 font-mono text-[12px] break-all select-all">
        {value}
      </code>
      <button
        type="button"
        aria-label={`Copy ${what}`}
        onClick={() => void copy()}
        className={secondaryButton}
      >
        <LuCopy size={13} />
        Copy
      </button>
    </div>
  );
}

function focusOnMount(element: HTMLElement | null) {
  element?.focus();
}

/** The one showing of a new token. It takes the focus, so a screen reader announces it. */
function NewToken({ created }: { created: CreatedPersonalToken }) {
  return (
    <section
      ref={focusOnMount}
      tabIndex={-1}
      aria-labelledby="new-token-title"
      aria-describedby="new-token-note"
      className="border-accent-500 bg-surface-800 mb-4 rounded-lg border p-4 outline-none"
    >
      <h2 id="new-token-title" className="text-surface-50 text-[13px] font-medium wrap-anywhere">
        Your new token “{created.name}”
      </h2>
      <p id="new-token-note" className="text-surface-300 mt-1 text-[12px] leading-5">
        Copy it now: it won't be shown again. It expires on {shownDate(created.expires_at)}.
      </p>
      <CopyableValue value={created.token} what="the token" />
    </section>
  );
}

function CreateTokenForm({
  canOfferChanges,
  onCreated,
}: {
  canOfferChanges: boolean;
  onCreated: (created: CreatedPersonalToken) => void;
}) {
  const [name, setName] = useState("");
  const [canPropose, setCanPropose] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isCreating, setIsCreating] = useState(false);

  const create = async (event: SubmitEvent) => {
    event.preventDefault();
    if (isCreating) return;
    const trimmedName = name.trim();
    if (!trimmedName) {
      setError("Enter a name for the token.");
      return;
    }
    setError(null);
    setIsCreating(true);
    try {
      onCreated(await createPersonalToken(trimmedName, canOfferChanges && canPropose));
      setName("");
      setCanPropose(false);
    } catch (error) {
      setError(`Couldn't create the token: ${errorMessage(error)}`);
    } finally {
      setIsCreating(false);
    }
  };

  return (
    <form onSubmit={(event) => void create(event)} noValidate>
      <div className="flex items-end gap-2">
        <label className="flex min-w-0 flex-1 flex-col gap-1.5">
          <span className="text-surface-400 text-[11px] font-medium">Token name</span>
          <input
            value={name}
            maxLength={MAX_TOKEN_NAME_LENGTH}
            readOnly={isCreating}
            placeholder="Where you will use it, such as Laptop"
            aria-invalid={error ? true : undefined}
            aria-describedby={`create-token-lifetime${error ? " create-token-error" : ""}`}
            onChange={(event) => {
              setName(event.target.value);
              setError(null);
            }}
            className="border-surface-600 bg-surface-900 text-surface-50 placeholder:text-surface-500 focus:border-accent-500 h-8 rounded border px-2 text-[13px] outline-none"
          />
        </label>
        <button
          type="submit"
          disabled={isCreating}
          className="bg-accent-600 hover:bg-accent-500 focus-visible:ring-accent-300 h-8 shrink-0 rounded px-3 text-[12px] font-medium text-white outline-none focus-visible:ring-2 disabled:opacity-50"
        >
          {isCreating ? "Creating…" : "Create token"}
        </button>
      </div>
      {canOfferChanges && (
        <div className="mt-3 flex items-start gap-2">
          <input
            id="create-token-can-propose"
            type="checkbox"
            checked={canPropose}
            disabled={isCreating}
            aria-describedby="create-token-can-propose-note"
            onChange={(event) => setCanPropose(event.target.checked)}
            className="accent-accent-600 mt-0.5 shrink-0"
          />
          <div className="min-w-0 text-[12px]">
            <label htmlFor="create-token-can-propose" className="text-surface-100 font-medium">
              May propose changes
            </label>
            <p id="create-token-can-propose-note" className="text-surface-400 mt-0.5">
              An assistant with this token can propose a run or a dashboard. Nothing changes until
              you accept it in Manta.
            </p>
          </div>
        </div>
      )}
      <p id="create-token-lifetime" className="text-surface-400 mt-2 text-[12px]">
        {TOKEN_LIFETIME_NOTE}
      </p>
      {error && (
        <p
          id="create-token-error"
          role="alert"
          className="border-danger-400/50 bg-danger-400/10 text-surface-100 mt-3 rounded border px-3 py-2 text-[12px] wrap-anywhere"
        >
          {error}
        </p>
      )}
    </form>
  );
}

function TokenTable({
  tokens,
  onRevoke,
}: {
  tokens: PersonalToken[];
  onRevoke: (token: PersonalToken) => void;
}) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left text-[12px] whitespace-nowrap">
        <thead>
          <tr className="border-surface-700 text-surface-400 border-b text-[11px] tracking-wide uppercase">
            <th className="px-4 py-2 font-medium">Name</th>
            <th className="px-4 py-2 font-medium">Token</th>
            <th className="px-4 py-2 font-medium">Created</th>
            <th className="px-4 py-2 font-medium">Expires</th>
            <th className="px-4 py-2 font-medium">Last used</th>
            <th className="px-4 py-2">
              <span className="sr-only">Actions</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {tokens.map((token) => (
            <tr
              key={token.uuid}
              className="border-surface-700 text-surface-300 border-b last:border-0"
            >
              <td className="text-surface-50 min-w-40 px-4 py-2 wrap-anywhere whitespace-normal">
                {token.name}
                {token.can_propose && (
                  <span className="border-surface-600 text-surface-200 ml-2 inline-block rounded border px-1.5 text-[11px] whitespace-nowrap">
                    May propose changes
                  </span>
                )}
              </td>
              <td className="px-4 py-2 font-mono">…{token.token_end}</td>
              <td className="px-4 py-2">{shownDate(token.created_at)}</td>
              <td className="px-4 py-2">{shownDate(token.expires_at)}</td>
              <td className="px-4 py-2">
                {token.last_used_at === null ? "Never" : shownDate(token.last_used_at)}
              </td>
              <td className="px-4 py-2 text-right">
                <button
                  type="button"
                  aria-label={`Revoke ${token.name}`}
                  onClick={() => onRevoke(token)}
                  className="text-surface-200 hover:bg-surface-700 hover:text-surface-50 focus-visible:ring-accent-500 h-7 rounded px-2 font-medium outline-none focus-visible:ring-1"
                >
                  Revoke
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/**
 * The personal tokens that connect the user's own assistant to Manta. A new token is kept in
 * this component's state only, so it is gone once the user leaves the page.
 */
export function AccessTokensSection() {
  const { tokens, refresh, remove } = usePersonalTokens();
  const canOfferChanges = useMcpChangesEnabled();
  const [created, setCreated] = useState<CreatedPersonalToken | null>(null);
  const [tokenToRevoke, setTokenToRevoke] = useState<PersonalToken | null>(null);
  const [isRevoking, setIsRevoking] = useState(false);
  const listHeading = useRef<HTMLHeadingElement>(null);
  const hasConfirmed = useRef(false);

  const revoke = async () => {
    if (!tokenToRevoke) return;
    const { uuid } = tokenToRevoke;
    hasConfirmed.current = true;
    setIsRevoking(true);
    try {
      await revokePersonalToken(uuid);
      remove(uuid);
      setCreated((shown) => (shown?.uuid === uuid ? null : shown));
      showToast({ title: "Token revoked" });
    } catch (error) {
      showToast({ title: "Couldn't revoke the token", description: errorMessage(error) });
      refresh();
    } finally {
      setTokenToRevoke(null);
      setIsRevoking(false);
    }
  };

  const askToRevoke = (token: PersonalToken) => {
    hasConfirmed.current = false;
    setTokenToRevoke(token);
  };

  return (
    <HomeSectionFrame>
      <SectionHeader
        title="Access tokens"
        description="Connect your own AI assistant to Manta through the Model Context Protocol (MCP)."
      />

      <HomeCard className="mb-4">
        <h2 className="text-surface-50 text-[13px] font-medium">Connect an assistant</h2>
        <p className="text-surface-300 mt-1 text-[12px] leading-5">
          Add this address to your assistant as an MCP server, with a token from this page as the
          bearer token.
        </p>
        <CopyableValue value={`${window.location.origin}/v1/mcp`} what="the MCP address" />
        <p className="text-surface-300 mt-3 text-[12px] leading-5">
          An assistant with your token can read your runs, but it cannot change anything.{" "}
          {canOfferChanges &&
            "If the token allows it, the assistant can also propose a change, which only you can accept, in Manta. "}
          <strong className="text-surface-50 font-medium">
            It sends what it reads to its own AI provider.
          </strong>
        </p>
      </HomeCard>

      {created && <NewToken key={created.uuid} created={created} />}

      <HomeCard className="mb-4">
        <CreateTokenForm
          canOfferChanges={canOfferChanges}
          onCreated={(token) => {
            setCreated(token);
            refresh();
          }}
        />
      </HomeCard>

      <HomeCard className="p-0!">
        <h2
          ref={listHeading}
          tabIndex={-1}
          className="text-surface-50 focus-visible:ring-accent-500 mx-4 mt-4 mb-2 rounded text-[13px] font-medium outline-none focus-visible:ring-1"
        >
          Active tokens
        </h2>
        {tokens.status === "loading" ? (
          <div className="pb-4">
            <SkeletonRows count={3} indent={16} label="Loading tokens" />
          </div>
        ) : tokens.status === "error" ? (
          <div role="alert" className="flex flex-col items-start gap-2 px-4 pb-4 text-[12px]">
            <p className="text-surface-300">Couldn't load your tokens: {tokens.error}</p>
            <button type="button" onClick={tokens.retry} className={secondaryButton}>
              <LuRotateCw size={13} />
              Try again
            </button>
          </div>
        ) : tokens.data.length === 0 ? (
          <p className="text-surface-400 px-4 pb-4 text-[12px]">No active tokens.</p>
        ) : (
          <TokenTable tokens={tokens.data} onRevoke={askToRevoke} />
        )}
      </HomeCard>

      <ConfirmDialog
        open={tokenToRevoke !== null}
        onOpenChange={(open) => !open && !isRevoking && setTokenToRevoke(null)}
        title="Revoke token"
        description={
          tokenToRevoke
            ? `Revoke “${tokenToRevoke.name}”? An assistant that uses it can no longer read from Manta.`
            : ""
        }
        onConfirm={() => void revoke()}
        isConfirming={isRevoking}
        confirmLabel="Revoke"
        confirmingLabel="Revoking..."
        finalFocus={() => (hasConfirmed.current ? listHeading.current : true)}
      />
    </HomeSectionFrame>
  );
}
