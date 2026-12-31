// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { ConfirmDialog } from "../../../components/confirm-dialog";
import { RaiButton } from "../../../components/dialog-support-actions";
import { DocumentationLink } from "../../../components/documentation-link";
import { useEffect, useState, type ReactNode } from "react";
import { Link, useLocation } from "wouter";
import { LuLogOut, LuMoon, LuSun } from "react-icons/lu";
import { FaFly } from "react-icons/fa";
import { useAppStore } from "../store";
import { logout, requestLogout } from "../../auth/api";
import { useSessionUser } from "../../auth/session";
import { MantaLogo } from "./manta-logo";
import { FeedbackButton } from "./feedback-dialog";
import { GradientWashBackground } from "./gradient-wash-background";
import { NewProjectDrawer } from "./new-project-drawer";
import { RenameProjectDrawer } from "./rename-project-drawer";
import { useHomeRoutes } from "../routes";
import { useProjects } from "../lib/home-data";
import { startHomeTour } from "../lib/tours";
import { ProposalsButton } from "../../proposals/components/proposals-button";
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
  const [logoutDialogOpen, setLogoutDialogOpen] = useState(false);
  const tourUserId = useTourUserId();
  const projects = useProjects();
  const routes = useHomeRoutes();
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
          <ProposalsButton />
          <DocumentationLink />
          <button
            onClick={() => startHomeTour()}
            data-tour="home-tour"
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
          <FeedbackButton tourId="home-feedback" />
          <span aria-hidden="true" className="bg-surface-600 mx-1 h-5 w-px" />
          <RaiButton modal={false} tourId="home-rai" />
          <button
            onClick={() => void requestLogout(() => setLogoutDialogOpen(true))}
            className="text-surface-300 hover:bg-surface-700 hover:text-surface-50 flex h-7 items-center gap-1.5 rounded px-2 text-[12px] font-medium"
          >
            <LuLogOut size={14} />
            Log out
          </button>
        </div>
      </header>
      <ConfirmDialog
        open={logoutDialogOpen}
        onOpenChange={setLogoutDialogOpen}
        title="Log out of your guest account?"
        description="You’ll lose access to your projects and runs. Choosing “Continue as guest” again creates a new account."
        confirmLabel="Log out"
        cancelLabel="Stay signed in"
        onConfirm={() => void logout()}
      />

      <div className="flex flex-1 overflow-hidden">
        <aside className="border-surface-600 bg-surface-800 flex w-56 shrink-0 flex-col border-r">
          <nav data-tour="home-nav" className="flex flex-col gap-0.5 p-2">
            {routes.map((item) => {
              const isActive = location === item.path;
              const Icon = item.icon;
              return (
                <Link
                  key={item.id}
                  href={item.path}
                  data-tour={`home-nav-${item.id}`}
                  className={`flex items-center gap-2 rounded px-2.5 py-1.5 text-[13px] font-medium ${
                    isActive
                      ? "bg-navigation-fill/15 text-navigation"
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
            <div className="bg-navigation-fill flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[12px] font-semibold text-white">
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
        <main data-tour="home-main" className="relative flex-1 overflow-x-hidden overflow-y-auto">
          <GradientWashBackground />
          <div className="relative h-full">{children}</div>
          <NewProjectDrawer />
          <RenameProjectDrawer />
        </main>
      </div>
    </div>
  );
}
