// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { useState } from "react";
import { changeTitle, proposerText, statusLabels, visibleText } from "../text";
import type { Proposal } from "../types";
import { useProposal } from "../use-proposals";
import { ProposalReviewDialog } from "./proposal-review-dialog";

/** What a proposal is about in short, with a button that opens its review. */
export function ProposalSummary({
  proposal,
  onFollow,
}: {
  proposal: Proposal;
  onFollow?: () => void;
}) {
  const [isReviewing, setIsReviewing] = useState(false);
  const isPending = proposal.status === "pending";
  const title = changeTitle(proposal.change);

  return (
    <div className="border-surface-600 bg-surface-900/60 rounded-md border px-3 py-2 text-[12px]">
      <p className="text-surface-50 font-medium wrap-anywhere whitespace-pre-wrap">{title}</p>
      <p className="text-surface-300 mt-0.5 text-[11px] leading-4 wrap-anywhere whitespace-pre-wrap">
        Proposed by {proposerText(proposal)} for the project {visibleText(proposal.project_name)}
      </p>
      <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2">
        <span className="text-surface-100 text-[11px]">{statusLabels[proposal.status]}</span>
        <button
          type="button"
          aria-label={`${isPending ? "Review" : "View"}: ${title}`}
          onClick={() => setIsReviewing(true)}
          className="border-surface-600 text-surface-100 hover:bg-surface-700 focus-visible:outline-accent-400 h-7 rounded border px-2.5 text-[11px] font-medium outline-none focus-visible:outline-2"
        >
          {isPending ? "Review" : "View"}
        </button>
      </div>
      <ProposalReviewDialog
        proposal={proposal}
        isOpen={isReviewing}
        onOpenChange={setIsReviewing}
        onFollow={onFollow}
      />
    </div>
  );
}

/** A proposal in the chat, in its state of now. One that is gone or cannot be read is left out. */
export function ProposalCard({ uuid }: { uuid: string }) {
  const { proposal, isLoading } = useProposal(uuid);
  if (isLoading) return <p className="text-surface-300 text-[11px]">Loading the proposal…</p>;
  return proposal ? <ProposalSummary proposal={proposal} /> : null;
}
