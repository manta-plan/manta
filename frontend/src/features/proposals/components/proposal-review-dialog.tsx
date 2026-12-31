// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { Button } from "@base-ui/react/button";
import { Dialog } from "@base-ui/react/dialog";
import { useRef, useState, type MouseEvent } from "react";
import { LuCircleAlert, LuCircleCheck, LuInfo, LuX } from "react-icons/lu";
import { Link, useLocation } from "wouter";
import { LinesSkeleton } from "../../../components/element-states";
import { projectAnalyseHref, projectRunHref } from "../../project/lib/project-route";
import { showNewDashboard } from "../show-result";
import { changeTitle, proposerText, shownDate, visibleText } from "../text";
import type { Proposal, ProposalStatus } from "../types";
import { useProposal, useProposalAnswer } from "../use-proposals";
import { ChangeDetails, Fact } from "./change-details";

const buttonClassName =
  "h-8 rounded px-3 text-[12px] font-medium outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-400 data-disabled:opacity-50";

const outcomeIcons: Record<Exclude<ProposalStatus, "pending">, typeof LuInfo> = {
  applying: LuInfo,
  accepted: LuCircleCheck,
  rejected: LuInfo,
  failed: LuCircleAlert,
  expired: LuCircleAlert,
};

function outcomeText({ status, change, error, expires_at }: Proposal): string {
  switch (status) {
    case "pending":
      return "";
    case "applying":
      return "Manta is making this change. If this message stays, look in the project before you ask for the change again.";
    case "accepted":
      if (change === null) return "You accepted this change.";
      return change.kind === "start_run"
        ? "You accepted this change. Manta started the run."
        : "You accepted this change. Manta created the dashboard.";
    case "rejected":
      return "You rejected this change. Nothing has changed.";
    case "failed":
      return `Manta couldn't make this change${error ? `: ${visibleText(error)}` : "."}`;
    case "expired":
      return `This proposal expired on ${shownDate(expires_at)}. Nothing has changed. To get it again, ask the assistant.`;
  }
}

/** Opens the run or dashboard that an accepted proposal made. */
function ResultLink({ proposal, onFollow }: { proposal: Proposal; onFollow: () => void }) {
  const [, setLocation] = useLocation();
  const { status, change, project_uuid, result_uuid } = proposal;
  if (status !== "accepted" || change === null || result_uuid === null) return null;

  const isRun = change.kind === "start_run";
  const href = isRun
    ? projectRunHref(project_uuid, result_uuid)
    : projectAnalyseHref(project_uuid, result_uuid);

  /** An open project has to list the dashboard first, or its address leads to the overview. */
  const follow = async (event: MouseEvent) => {
    if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey || event.button !== 0)
      return;
    event.preventDefault();
    if (!isRun) await showNewDashboard(project_uuid, result_uuid);
    onFollow();
    setLocation(href);
  };

  return (
    <Link
      href={href}
      onClick={(event) => void follow(event)}
      className="text-accent-200 hover:text-surface-50 focus-visible:outline-accent-400 rounded font-medium underline underline-offset-2 outline-none focus-visible:outline-2"
    >
      {isRun ? "Open the run" : "Open the dashboard"}
    </Link>
  );
}

function focusOnMount(element: HTMLElement | null) {
  element?.focus();
}

/**
 * What became of the proposal. It takes the focus when it replaces the buttons, one of which may
 * have had it.
 */
function Outcome({
  proposal,
  takesFocus,
  onFollow,
}: {
  proposal: Proposal;
  takesFocus: boolean;
  onFollow: () => void;
}) {
  if (proposal.status === "pending") return null;
  const Icon = outcomeIcons[proposal.status];

  return (
    <div
      ref={takesFocus ? focusOnMount : undefined}
      tabIndex={-1}
      role="status"
      className="text-surface-100 flex min-w-0 flex-1 items-start gap-2 text-[12px] leading-5 outline-none"
    >
      <Icon size={14} className="mt-[3px] shrink-0" aria-hidden />
      <div className="max-h-40 min-w-0 overflow-y-auto">
        <p className="wrap-anywhere whitespace-pre-wrap">{outcomeText(proposal)}</p>
        <ResultLink proposal={proposal} onFollow={onFollow} />
      </div>
    </div>
  );
}

function AnswerButtons({ proposal }: { proposal: Proposal }) {
  const { sending, error, answer } = useProposalAnswer(proposal.uuid);
  const isSending = sending !== null;

  return (
    <div className="flex min-w-0 flex-1 flex-col gap-2">
      {error !== null && (
        <p
          role="alert"
          className="border-danger-400/50 bg-danger-400/10 text-surface-100 rounded border px-3 py-2 text-[12px] wrap-anywhere whitespace-pre-wrap"
        >
          {visibleText(error)}
        </p>
      )}
      <div className="flex justify-end gap-2">
        <Button
          disabled={isSending}
          focusableWhenDisabled
          onClick={() => void answer("reject")}
          className={`${buttonClassName} border-surface-600 text-surface-100 hover:bg-surface-700 border`}
        >
          {sending === "reject" ? "Rejecting…" : "Reject"}
        </Button>
        {proposal.change !== null && (
          <Button
            disabled={isSending}
            focusableWhenDisabled
            onClick={(event) => {
              // The second click of a double click on "Review" lands here when the button is under it.
              if (event.detail > 1) return;
              void answer("accept");
            }}
            className={`${buttonClassName} bg-accent-600 hover:bg-accent-700 text-white`}
          >
            {sending === "accept" ? "Accepting…" : "Accept"}
          </Button>
        )}
      </div>
    </div>
  );
}

/** A proposal with all it would change, and the only place where the user answers to it. */
function ProposalReview({ proposal, onFollow }: { proposal: Proposal; onFollow: () => void }) {
  const [openedPending] = useState(proposal.status === "pending");

  return (
    <>
      <div
        role="group"
        aria-label="The proposed change"
        tabIndex={0}
        className="focus-visible:outline-accent-400 min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4 text-[12px] leading-5 outline-none focus-visible:outline-2 focus-visible:-outline-offset-2"
      >
        <dl className="space-y-1">
          <Fact name="Proposed by">{proposerText(proposal)}</Fact>
          <Fact name="Project">{visibleText(proposal.project_name)}</Fact>
          <Fact name="Proposed on">{shownDate(proposal.created_at)}</Fact>
          <Fact name={proposal.status === "expired" ? "Expired on" : "Expires on"}>
            {shownDate(proposal.expires_at)}
          </Fact>
        </dl>
        <div className="border-surface-600 space-y-4 border-t pt-4">
          {proposal.change === null ? (
            <p className="text-surface-100">
              Manta can&apos;t show all of this change, so you can&apos;t accept it. Reload the page
              and look again, or reject the change.
            </p>
          ) : (
            <ChangeDetails change={proposal.change} />
          )}
        </div>
      </div>
      <div className="border-surface-600 flex shrink-0 border-t px-5 py-3">
        {proposal.status === "pending" ? (
          <AnswerButtons proposal={proposal} />
        ) : (
          <Outcome proposal={proposal} takesFocus={openedPending} onFollow={onFollow} />
        )}
      </div>
    </>
  );
}

function ReviewContent({
  uuid,
  known,
  titleRef,
  onFollow,
}: {
  uuid: string;
  known: Proposal;
  titleRef: React.RefObject<HTMLHeadingElement | null>;
  onFollow: () => void;
}) {
  const { proposal, isLoading } = useProposal(uuid, known);

  return (
    <>
      <div className="border-surface-600 flex shrink-0 items-start justify-between gap-3 border-b px-5 py-3">
        <div className="max-h-32 min-w-0 overflow-y-auto">
          <Dialog.Title
            ref={titleRef}
            tabIndex={-1}
            className="text-surface-50 text-[14px] font-semibold wrap-anywhere whitespace-pre-wrap outline-none"
          >
            {proposal ? changeTitle(proposal.change) : "Proposed change"}
          </Dialog.Title>
          <Dialog.Description className="text-surface-300 mt-1 text-[12px]">
            {proposal?.status === "pending"
              ? "An AI wrote this proposal. Read all of it: nothing changes until you accept."
              : "An AI wrote this proposal."}
          </Dialog.Description>
        </div>
        <Dialog.Close
          aria-label="Close"
          className="text-surface-300 hover:bg-surface-700 hover:text-surface-50 focus-visible:outline-accent-400 shrink-0 rounded p-1 outline-none focus-visible:outline-2"
        >
          <LuX size={14} />
        </Dialog.Close>
      </div>
      {proposal ? (
        <ProposalReview proposal={proposal} onFollow={onFollow} />
      ) : (
        <div className="px-5 py-4 text-[12px]">
          {isLoading ? (
            <LinesSkeleton label="Loading the proposal" />
          ) : (
            <p className="text-surface-100">This proposal is no longer available.</p>
          )}
        </div>
      )}
    </>
  );
}

/**
 * The review of one proposal in a dialog. Opening it only reads: the focus goes to the title, so
 * no key press answers by default.
 */
export function ProposalReviewDialog({
  proposal,
  isOpen,
  onOpenChange,
  onFollow,
}: {
  proposal: Proposal;
  isOpen: boolean;
  onOpenChange: (isOpen: boolean) => void;
  /** Called when the user goes to what the change made. */
  onFollow?: () => void;
}) {
  const titleRef = useRef<HTMLHeadingElement>(null);

  return (
    <Dialog.Root open={isOpen} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Backdrop forceRender className="fixed inset-0 z-[80] bg-black/50" />
        <Dialog.Popup
          initialFocus={titleRef}
          className="border-surface-600 bg-surface-800 fixed top-1/2 left-1/2 z-[80] flex max-h-[calc(100dvh-32px)] w-[600px] max-w-[calc(100vw-32px)] -translate-x-1/2 -translate-y-1/2 flex-col rounded-lg border shadow-2xl shadow-black/50 outline-none"
        >
          <ReviewContent
            uuid={proposal.uuid}
            known={proposal}
            titleRef={titleRef}
            onFollow={() => {
              onOpenChange(false);
              onFollow?.();
            }}
          />
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
