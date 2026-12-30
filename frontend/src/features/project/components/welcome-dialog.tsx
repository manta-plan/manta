// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { DialogSupportActions } from "../../../components/dialog-support-actions";
import { Dialog } from "@base-ui/react/dialog";
import { useLocation, useParams } from "wouter";
import { FaFly } from "react-icons/fa";
import { LuBoxes, LuChartColumn, LuHistory, LuMessageSquareText, LuSearch } from "react-icons/lu";
import { COMMUNITY_URL } from "../../../components/documentation-link";
import type { IconType } from "react-icons";
import { useAppStore } from "../../home/store";
import { markTourSeen, useTourUserId } from "../../tours/first-use";
import { useProjectStore } from "../store/project-store";
import { projectTabHref } from "../lib/project-route";
import { startProjectTour } from "../lib/workspace-tours";

// Same order as the header tabs, so the overview maps onto what the user sees.
const WORKSPACES: { label: string; description: string; icon: IconType }[] = [
  {
    label: "Build",
    description:
      "Explore the model and create scenarios through the synchronized tree, table, map, and chart.",
    icon: LuBoxes,
  },
  {
    label: "Run",
    description: "Pick a playbook, run it on a scenario, and follow each block as it runs.",
    icon: LuHistory,
  },
  {
    label: "Inspect",
    description: "Dive into the results of runs through the same synchronized views as Build.",
    icon: LuSearch,
  },
  {
    label: "Analyse",
    description: "Compare runs in dashboards and explore their charts.",
    icon: LuChartColumn,
  },
];

// Gives the dialog's close transition and the tab switch a moment to settle
// before driver.js measures the tour targets.
const TOUR_START_DELAY_MS = 150;

export function WelcomeDialog() {
  const [, setLocation] = useLocation();
  const { projectId } = useParams<{ projectId: string }>();
  const userId = useTourUserId();
  const isOpen = useProjectStore((s) => s.isWelcomeDialogOpen);
  const closeWelcomeDialog = useProjectStore((s) => s.closeWelcomeDialog);
  const projectName = useAppStore(
    (s) => s.projects.find((project) => project.id === projectId)?.name,
  );

  // Every way out (Close, Start tour, Escape, backdrop) counts as seen for this user.
  const dismiss = () => {
    if (userId) markTourSeen(userId, "project");
    closeWelcomeDialog();
  };

  const startTour = () => {
    dismiss();
    setLocation(projectTabHref(projectId, "build"));
    window.setTimeout(
      () =>
        startProjectTour(() => {
          if (userId) markTourSeen(userId, "build");
        }),
      TOUR_START_DELAY_MS,
    );
  };

  return (
    <Dialog.Root open={isOpen} onOpenChange={(open) => !open && dismiss()}>
      <Dialog.Portal>
        <Dialog.Backdrop className="fixed inset-0 z-40 bg-black/50" />
        <Dialog.Popup className="border-surface-600 bg-surface-800 fixed top-1/2 left-1/2 z-40 max-h-[calc(100dvh-32px)] w-[560px] max-w-[calc(100vw-32px)] -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-lg border p-6 shadow-2xl shadow-black/50 outline-none">
          <Dialog.Title className="text-surface-50 text-[20px] leading-7 font-semibold">
            Welcome to {projectName ?? "your project"}
          </Dialog.Title>
          <Dialog.Description className="text-surface-300 mt-2 text-[14px] leading-6">
            A project has four workspaces, one per tab, and each has a short tour. If you ever lose
            it, the tour button{" "}
            <FaFly aria-hidden="true" size={15} className="text-surface-200 inline align-[-2px]" />{" "}
            in the header restarts it. Questions or ideas? Send them with the feedback button{" "}
            <LuMessageSquareText
              aria-hidden="true"
              size={15}
              className="text-surface-200 inline align-[-2px]"
            />
            , or start a discussion in our{" "}
            <a
              href={COMMUNITY_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="text-accent-200 hover:text-surface-50 underline underline-offset-2"
            >
              community forum
            </a>
            .
          </Dialog.Description>

          <ol className="mt-5 flex flex-col gap-4">
            {WORKSPACES.map(({ label, description, icon: Icon }, index) => (
              <li key={label} className="flex items-center gap-3">
                <span className="border-surface-600 bg-surface-900 text-accent-400 flex h-9 w-9 shrink-0 items-center justify-center rounded border">
                  <Icon size={18} />
                </span>
                <div className="min-w-0">
                  <div className="text-surface-50 text-[15px] font-semibold">
                    <span className="text-surface-300">{index + 1}.</span> {label}
                  </div>
                  <div className="text-surface-300 text-[14px] leading-5">{description}</div>
                </div>
              </li>
            ))}
          </ol>

          <div className="mt-6 flex items-center justify-end gap-3">
            <DialogSupportActions />
            <button
              type="button"
              onClick={dismiss}
              className="text-surface-300 hover:bg-surface-700 hover:text-surface-50 focus-visible:ring-accent-500 h-10 rounded px-4 text-[14px] font-medium outline-none focus-visible:ring-2"
            >
              Close
            </button>
            <button
              type="button"
              onClick={startTour}
              className="bg-accent-600 hover:bg-accent-700 focus-visible:ring-accent-400 focus-visible:ring-offset-surface-800 flex h-10 items-center gap-2 rounded px-5 text-[15px] font-semibold text-white outline-none focus-visible:ring-2 focus-visible:ring-offset-2"
            >
              <FaFly aria-hidden="true" size={15} />
              Start tour
            </button>
          </div>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
