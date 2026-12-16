// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { LuTriangleAlert } from "react-icons/lu";
import { useDeploymentNotice, type DeploymentNotice } from "./notice";

const messages: Record<
  DeploymentNotice,
  { title: string; description: string; refreshes: boolean }
> = {
  restarting: {
    title: "Manta is restarting",
    description:
      "It is being updated and is back in a few minutes. This page carries on when it is.",
    refreshes: false,
  },
  "new-version": {
    title: "A new version of Manta is available",
    description: "This page runs an older version, so some of it may not work. Refresh to update.",
    refreshes: true,
  },
  "instance-reset": {
    title: "Manta was reset",
    description:
      "Its data was deleted, so the projects and runs on this page are gone. Refresh the page, and sign in again if asked.",
    refreshes: true,
  },
};

/** Tells the user what a deployment did to the instance, and asks them to refresh. */
export function DeploymentBanner() {
  const notice = useDeploymentNotice();

  if (notice === null) {
    return null;
  }

  const { title, description, refreshes } = messages[notice];

  return (
    <div
      role="alert"
      className="border-surface-600 bg-surface-800 text-surface-100 fixed top-3 left-1/2 z-[70] flex w-[28rem] max-w-[calc(100vw-1.5rem)] -translate-x-1/2 items-start gap-3 rounded-md border px-3 py-2.5 shadow-2xl shadow-black/40"
    >
      <LuTriangleAlert size={14} className="text-warn-500 mt-0.5 shrink-0" aria-hidden />
      <div className="min-w-0 flex-1">
        <p className="text-surface-50 text-[12px] font-medium">{title}</p>
        <p className="text-surface-400 mt-0.5 text-[11px] leading-4">{description}</p>
      </div>
      {refreshes && (
        <button
          type="button"
          onClick={() => window.location.reload()}
          className="bg-accent-600 hover:bg-accent-500 focus-visible:ring-accent-300 h-6 shrink-0 rounded px-2 text-[11px] font-medium text-white outline-none focus-visible:ring-1"
        >
          Refresh
        </button>
      )}
    </div>
  );
}
