// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import clsx from "clsx";
import type { IconType } from "react-icons";
import { LuX, LuShare2, LuCopy, LuMail, LuLink, LuGlobe, LuLock, LuDownload } from "react-icons/lu";
import { useProjectStore, type UtilityDrawerFlow } from "../store/project-store";
import { AiChatView } from "./ai-chat-view";
import { RaiAnimated } from "./rai-mascot";

// Rai idles once each time the drawer opens.
const RaiTitleIcon = () => <RaiAnimated motion="idle" size={18} />;

const UTILITY_META: Record<UtilityDrawerFlow, { title: string; icon: IconType }> = {
  "ai-chat": { title: "Rai · AI assistant", icon: RaiTitleIcon },
  share: { title: "Share", icon: LuShare2 },
};

function SharePanel() {
  return (
    <div className="flex flex-1 flex-col gap-4 overflow-y-auto p-3">
      <section className="flex flex-col gap-2">
        <div className="text-surface-400 text-[11px] font-semibold tracking-wide uppercase">
          Project Link
        </div>
        <div className="border-surface-600 bg-surface-900 flex items-center gap-2 rounded border px-2 py-1.5">
          <LuLink size={13} className="text-surface-400 shrink-0" />
          <span className="text-surface-200 min-w-0 flex-1 truncate text-[12px]">
            manta.app/projects/belgium-base-model
          </span>
          <button
            className="text-surface-400 hover:bg-surface-700 hover:text-surface-100 rounded p-1 outline-none"
            aria-label="Copy project link"
          >
            <LuCopy size={13} />
          </button>
        </div>
      </section>

      <section className="flex flex-col gap-2">
        <div className="text-surface-400 text-[11px] font-semibold tracking-wide uppercase">
          Access
        </div>
        <div className="grid grid-cols-2 gap-2">
          <button className="border-accent-500 bg-accent-600/15 flex h-16 flex-col items-start justify-between rounded border p-2 text-left outline-none">
            <LuLock size={14} className="text-accent-300" />
            <span className="text-surface-100 text-[12px] font-medium">Private</span>
          </button>
          <button className="border-surface-600 bg-surface-900 hover:border-surface-500 flex h-16 flex-col items-start justify-between rounded border p-2 text-left outline-none">
            <LuGlobe size={14} className="text-surface-400" />
            <span className="text-surface-200 text-[12px] font-medium">Workspace</span>
          </button>
        </div>
      </section>

      <section className="flex flex-col gap-2">
        <div className="text-surface-400 text-[11px] font-semibold tracking-wide uppercase">
          Invite
        </div>
        <div className="flex gap-2">
          <input
            type="email"
            placeholder="name@company.com"
            className="border-surface-600 bg-surface-900 text-surface-100 placeholder:text-surface-500 focus:border-accent-500 h-8 min-w-0 flex-1 rounded border px-2 text-[12px] outline-none"
          />
          <button className="bg-accent-600 hover:bg-accent-500 flex h-8 items-center gap-1.5 rounded px-2.5 text-[12px] font-medium text-white outline-none">
            <LuMail size={13} />
            Invite
          </button>
        </div>
      </section>

      <section className="flex flex-col gap-2">
        <div className="text-surface-400 text-[11px] font-semibold tracking-wide uppercase">
          Export
        </div>
        <button className="border-surface-600 bg-surface-900 text-surface-200 hover:border-surface-500 hover:text-surface-100 flex h-8 items-center justify-between rounded border px-2 text-[12px] outline-none">
          <span>Download share snapshot</span>
          <LuDownload size={13} />
        </button>
      </section>

      <p className="border-surface-600/70 bg-surface-900/70 text-surface-400 mt-auto rounded border p-2 text-[11px] leading-4">
        Sharing controls are dummy for now. The layout is ready for project links, workspace access,
        invites, and snapshot export.
      </p>
    </div>
  );
}

export function RightDrawer() {
  const utilityDrawerFlow = useProjectStore((s) => s.utilityDrawerFlow);
  const closeUtilityDrawer = useProjectStore((s) => s.closeUtilityDrawer);
  const aiChatRequest = useProjectStore((s) => s.aiChatRequest);

  const isUtilityOpen = utilityDrawerFlow !== null;
  const utilityMeta = utilityDrawerFlow ? UTILITY_META[utilityDrawerFlow] : null;
  const UtilityIcon = utilityMeta?.icon;

  return (
    <aside
      inert={!isUtilityOpen}
      aria-label={utilityMeta?.title}
      className={clsx(
        "border-surface-600/60 bg-surface-800/70 flex max-w-full shrink-0 flex-col backdrop-blur-xl",
        utilityDrawerFlow === "ai-chat"
          ? "h-2/5 w-full border-t @min-[46rem]:h-full @min-[46rem]:w-[clamp(18rem,33.333%,24rem)] @min-[46rem]:border-t-0 @min-[46rem]:border-l"
          : "absolute top-0 right-0 z-20 h-full w-96 border-l transition-transform duration-200 ease-out",
        !isUtilityOpen && "pointer-events-none translate-x-full",
      )}
    >
      <div className="border-surface-600/60 flex h-8 shrink-0 items-center justify-between border-b px-3">
        <div className="text-surface-200 flex items-center gap-1.5 text-[11px] font-semibold tracking-wide uppercase">
          {UtilityIcon && <UtilityIcon size={12} />}
          {utilityMeta?.title ?? ""}
        </div>
        <button
          onClick={closeUtilityDrawer}
          aria-label={utilityMeta ? `Close ${utilityMeta.title}` : undefined}
          className="text-surface-400 hover:text-surface-100 outline-none"
        >
          <LuX size={14} />
        </button>
      </div>
      <div className="flex flex-1 flex-col overflow-hidden">
        {utilityDrawerFlow === "ai-chat" ? (
          // Keyed by the request, so each "Why did this fail?" starts a new conversation.
          <AiChatView
            key={aiChatRequest?.id ?? "header"}
            run={aiChatRequest?.run}
            question={aiChatRequest?.question}
          />
        ) : utilityDrawerFlow === "share" ? (
          <SharePanel />
        ) : (
          <div className="text-surface-400 flex flex-1 items-center justify-center p-4 text-center text-[12px]">
            {utilityMeta && `${utilityMeta.title} will appear here.`}
          </div>
        )}
      </div>
    </aside>
  );
}
