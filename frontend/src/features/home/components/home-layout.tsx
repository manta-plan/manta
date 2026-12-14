// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { DocumentationLink } from "../../../components/documentation-link";
import { useEffect, type ReactNode } from "react";
import { Dialog } from "@base-ui/react/dialog";
import { Link, useLocation } from "wouter";
import { LuLogOut, LuMoon, LuSun, LuX } from "react-icons/lu";
import { FaFly } from "react-icons/fa";
import { useAppStore } from "../store";
import { logout } from "../../auth/api";
import { useSessionUser } from "../../auth/session";
import { AiChatView } from "../../project/components/ai-chat-view";
import { RaiAnimated, RaiIcon } from "../../project/components/rai-mascot";
import { MantaLogo } from "./manta-logo";
import { FeedbackButton } from "./feedback-dialog";
import { GradientWashBackground } from "./gradient-wash-background";
import { NewProjectDrawer } from "./new-project-drawer";
import { RenameProjectDrawer } from "./rename-project-drawer";
import { HOME_ROUTES } from "../routes";
import { useProjects } from "../lib/home-data";
import { startHomeTour } from "../lib/tours";
import { useBetaLimitsDue } from "../../beta/beta-limits-seen";
import { firstUnseenTour, markTourSeen, useTourUserId } from "../../tours/first-use";
import { enterTourPage, isTourRunning, leaveTourPage } from "../../tours/tour-runner";

function initials(name: string) {
  return name
    .split(/[\s._-]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0])
    .join("")
    .toUpperCase();
}

interface HomeLayoutProps {
  children: ReactNode;
}

export function HomeLayout({ children }: HomeLayoutProps) {
  const [location] = useLocation();
  const theme = useAppStore((s) => s.theme);
  const toggleTheme = useAppStore((s) => s.toggleTheme);
  // The router only renders this layout for signed-in users, and signing out
  // sends them back to the login page.
  const username = useSessionUser()?.username ?? "";
  const tourUserId = useTourUserId();
  const projects = useProjects();
  const homeReady = location === "/" && projects.status === "ready";
  const isBetaLimitsDue = useBetaLimitsDue();

  useEffect(() => {
    enterTourPage("home");
    return () => leaveTourPage("home");
  }, []);

  useEffect(() => {
    if (
      !homeReady ||
      !tourUserId ||
      isBetaLimitsDue ||
      isTourRunning() ||
      firstUnseenTour(tourUserId, ["home"]) === null
    )
      return;
    startHomeTour(() => markTourSeen(tourUserId, "home"));
  }, [tourUserId, homeReady, isBetaLimitsDue]);

  return (
    <div className="bg-surface-900 flex h-svh w-full flex-col">
      <header className="border-surface-600 bg-surface-800 flex h-11 shrink-0 items-center justify-between border-b px-4">
        <MantaLogo />
        <div className="flex items-center gap-1">
          <DocumentationLink />
          <button
            onClick={() => startHomeTour()}
            className="text-surface-300 hover:bg-surface-700 hover:text-surface-50 flex h-7 w-7 items-center justify-center rounded"
            aria-label="Start tour"
            title="Start tour"
          >
            <FaFly size={15} />
          </button>
          <button
            onClick={toggleTheme}
            className="text-surface-300 hover:bg-surface-700 hover:text-surface-50 flex h-7 w-7 items-center justify-center rounded"
            aria-label="Toggle theme"
          >
            {theme === "dark" ? <LuMoon size={15} /> : <LuSun size={15} />}
          </button>
          <FeedbackButton />
          <span aria-hidden="true" className="bg-surface-600 mx-1 h-5 w-px" />
          <Dialog.Root modal={false}>
            <Dialog.Trigger
              aria-label="Ask Rai"
              title="Ask Rai"
              className="group text-surface-300 hover:bg-surface-700 hover:text-surface-50 aria-expanded:bg-accent-600 flex h-7 w-7 items-center justify-center rounded aria-expanded:text-white"
            >
              <RaiIcon />
            </Dialog.Trigger>
            <Dialog.Portal>
              <Dialog.Popup className="border-surface-600 bg-surface-800 fixed top-11 right-0 bottom-0 z-30 flex w-96 max-w-full flex-col border-l shadow-xl">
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
          <button
            onClick={() => void logout()}
            className="text-surface-300 hover:bg-surface-700 hover:text-surface-50 flex h-7 items-center gap-1.5 rounded px-2 text-[12px] font-medium"
          >
            <LuLogOut size={14} />
            Log out
          </button>
        </div>
      </header>

      <div className="flex flex-1 overflow-hidden">
        <aside className="border-surface-600 bg-surface-800 flex w-56 shrink-0 flex-col border-r">
          <nav data-tour="home-nav" className="flex flex-col gap-0.5 p-2">
            {HOME_ROUTES.map((item) => {
              const isActive = location === item.path;
              const Icon = item.icon;
              return (
                <Link
                  key={item.id}
                  href={item.path}
                  data-tour={`home-nav-${item.id}`}
                  className={`flex items-center gap-2 rounded px-2.5 py-1.5 text-[13px] font-medium ${
                    isActive
                      ? "bg-accent-600/15 text-accent-400"
                      : "text-surface-300 hover:bg-surface-700 hover:text-surface-50"
                  }`}
                >
                  <Icon size={15} />
                  {item.label}
                </Link>
              );
            })}
          </nav>
          <Link
            href="/privacy"
            className="text-surface-400 hover:text-surface-100 mt-auto self-start px-4 pb-2 text-[11px]"
          >
            Privacy policy
          </Link>
          <div className="border-surface-600 flex items-center gap-2.5 border-t px-4 py-3">
            <div className="bg-accent-600 flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[12px] font-semibold text-white">
              {initials(username)}
            </div>
            <div className="min-w-0">
              <div className="text-surface-50 truncate text-[12px] font-medium" title={username}>
                {username}
              </div>
              <div className="text-surface-400 truncate text-[11px]">Signed in</div>
            </div>
          </div>
        </aside>

        {/* overflow-x-hidden matters here: NewProjectDrawer/RenameProjectDrawer
            below are always mounted, sitting off-screen
            via translate-x-full when closed — overflow-auto on both axes would
            let that off-screen geometry count toward this element's scrollable
            width, putting a horizontal scrollbar on every page. */}
        <main className="relative flex-1 overflow-x-hidden overflow-y-auto">
          <GradientWashBackground />
          <div className="relative h-full">{children}</div>
          <NewProjectDrawer />
          <RenameProjectDrawer />
        </main>
      </div>
    </div>
  );
}
