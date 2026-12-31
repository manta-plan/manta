// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { Dialog } from "@base-ui/react/dialog";
import { Toolbar } from "@base-ui/react/toolbar";
import { useRef, useState } from "react";
import { LuBellRing, LuX } from "react-icons/lu";
import { pendingText } from "../text";
import type { Proposal } from "../types";
import { useProposals } from "../use-proposals";
import { ProposalSummary } from "./proposal-card";

/** In the header while a proposal waits for the user's answer: opens the list of proposals. */
export function ProposalsButton({ inToolbar = false }: { inToolbar?: boolean }) {
  const proposals = useProposals();
  return proposals && <PendingProposals proposals={proposals} inToolbar={inToolbar} />;
}

function PendingProposals({ proposals, inToolbar }: { proposals: Proposal[]; inToolbar: boolean }) {
  const [isOpen, setIsOpen] = useState(false);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const placeRef = useRef<HTMLSpanElement>(null);
  const pendingCount = proposals.filter((proposal) => proposal.status === "pending").length;
  const label = pendingText(pendingCount);
  const Button = inToolbar ? Toolbar.Button : "button";

  return (
    // Takes the focus when the last answer has removed the button that opened the list.
    <span ref={placeRef} tabIndex={-1} className="flex outline-none">
      {pendingCount > 0 && (
        <Button
          type="button"
          aria-label={label}
          aria-haspopup="dialog"
          title={label}
          onClick={() => setIsOpen(true)}
          className="bg-accent-600 hover:bg-accent-700 focus-visible:outline-accent-400 flex h-7 items-center gap-1.5 rounded px-2 text-[12px] font-medium text-white tabular-nums outline-none focus-visible:outline-2 focus-visible:outline-offset-2"
        >
          <LuBellRing size={14} aria-hidden />
          {pendingCount}
        </Button>
      )}
      <Dialog.Root open={isOpen} onOpenChange={setIsOpen}>
        <Dialog.Portal>
          <Dialog.Backdrop className="fixed inset-0 z-40 bg-black/50" />
          <Dialog.Popup
            initialFocus={titleRef}
            finalFocus={() => (pendingCount > 0 ? true : placeRef.current)}
            className="border-surface-600 bg-surface-800 fixed top-1/2 left-1/2 z-40 flex max-h-[calc(100dvh-32px)] w-[520px] max-w-[calc(100vw-32px)] -translate-x-1/2 -translate-y-1/2 flex-col rounded-lg border shadow-2xl shadow-black/50 outline-none"
          >
            <div className="border-surface-600 flex shrink-0 items-start justify-between gap-3 border-b px-5 py-3">
              <div>
                <Dialog.Title
                  ref={titleRef}
                  tabIndex={-1}
                  className="text-surface-50 text-[14px] font-semibold outline-none"
                >
                  Proposed changes
                </Dialog.Title>
                <Dialog.Description className="text-surface-300 mt-1 text-[12px]">
                  AI assistants propose these changes. Nothing changes until you accept.
                </Dialog.Description>
              </div>
              <Dialog.Close
                aria-label="Close"
                className="text-surface-300 hover:bg-surface-700 hover:text-surface-50 focus-visible:outline-accent-400 rounded p-1 outline-none focus-visible:outline-2"
              >
                <LuX size={14} />
              </Dialog.Close>
            </div>
            <ul className="min-h-0 flex-1 space-y-2 overflow-y-auto px-5 py-4">
              {proposals.map((proposal) => (
                <li key={proposal.uuid}>
                  <ProposalSummary proposal={proposal} onFollow={() => setIsOpen(false)} />
                </li>
              ))}
            </ul>
          </Dialog.Popup>
        </Dialog.Portal>
      </Dialog.Root>
    </span>
  );
}
