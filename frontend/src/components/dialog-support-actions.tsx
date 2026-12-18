// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { Dialog } from "@base-ui/react/dialog";
import clsx from "clsx";
import { LuX } from "react-icons/lu";
import { AiChatView } from "../features/project/components/ai-chat-view";
import { RaiAnimated, RaiIcon } from "../features/project/components/rai-mascot";
import { FeedbackButton } from "../features/home/components/feedback-dialog";

export function RaiButton({ modal, tourId }: { modal: boolean; tourId?: string }) {
  return (
    <Dialog.Root modal={modal}>
      <Dialog.Trigger
        aria-label="Ask Rai"
        title="Ask Rai"
        data-tour={tourId}
        className="group text-surface-300 hover:bg-surface-700 hover:text-surface-50 aria-expanded:bg-accent-600 flex h-7 w-7 items-center justify-center rounded aria-expanded:text-white"
      >
        <RaiIcon />
      </Dialog.Trigger>
      <Dialog.Portal>
        {modal && <Dialog.Backdrop forceRender className="fixed inset-0 z-[60] bg-black/50" />}
        <Dialog.Popup
          className={clsx(
            "border-surface-600 bg-surface-800 fixed top-11 right-0 bottom-0 flex w-96 max-w-full flex-col border-l shadow-xl",
            modal ? "z-[70]" : "z-30",
          )}
        >
          <div className="border-surface-600 flex h-8 shrink-0 items-center justify-between border-b px-3">
            <Dialog.Title className="text-surface-200 flex items-center gap-1.5 text-[11px] font-semibold uppercase">
              <RaiAnimated motion="idle" size={18} />
              Rai
            </Dialog.Title>
            <Dialog.Close
              aria-label="Close Rai"
              className="text-surface-400 hover:text-surface-100 rounded p-1"
            >
              <LuX size={14} />
            </Dialog.Close>
          </div>
          <div className="min-h-0 flex-1">
            <AiChatView />
          </div>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

export function DialogSupportActions() {
  return (
    <div className="mr-auto flex shrink-0 items-center gap-1">
      <FeedbackButton />
      <RaiButton modal />
    </div>
  );
}
