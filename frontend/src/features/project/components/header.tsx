// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import {
  COMMUNITY_URL,
  DOCUMENTATION_URL,
  DocumentationLink,
} from "../../../components/documentation-link";
import { useEffect, useRef, useState } from "react";
import { Link, useLocation, useParams } from "wouter";
import { Menubar } from "@base-ui/react/menubar";
import { Tabs } from "@base-ui/react/tabs";
import { Toolbar } from "@base-ui/react/toolbar";
import { LuChevronRight, LuShare2, LuSun, LuMoon, LuMessageSquareText } from "react-icons/lu";
import { FaFly } from "react-icons/fa";
import { MenuDropdown, type MenuAction } from "./menu-dropdown";
import { ToolbarIconButton } from "./toolbar-icon-button";
import { LevelToolbarActions } from "../../level/scenarios/change-button";
import { FeedbackDialog } from "../../home/components/feedback-dialog";
import { AboutDialog } from "./about-dialog";
import { KeyboardShortcutsDialog } from "./keyboard-shortcuts-dialog";
import { useAppStore } from "../../home/store";
import { useProjectStore } from "../store/project-store";
import { PROJECT_SHARING_ENABLED } from "../store/slices/drawer-slice";
import {
  getActiveProjectTab,
  projectTabSwitchHref,
  rememberBuildPage,
  type ProjectTab,
} from "../lib/project-route";
import { InspectResultToolbar } from "../../analyse/components/inspect-result-toolbar";
import { rememberAnalyseLocation } from "../lib/last-analyse-location";
import { startProjectTabTour } from "../lib/project-tab-tours";
import { useWorkspaceView } from "../lib/use-workspace-view";
import { MantaLogo } from "../../home/components/manta-logo";
import { RaiIcon } from "./rai-mascot";

const TABS: { id: ProjectTab; label: string }[] = [
  { id: "build", label: "Build" },
  { id: "run", label: "Run" },
  { id: "inspect", label: "Inspect" },
  { id: "analyse", label: "Analyse" },
];

export function Header() {
  const [location, setLocation] = useLocation();
  const { projectId, detailId } = useParams<{ projectId: string; detailId?: string }>();
  const activeTab = getActiveProjectTab(location);
  const isDataPage = /\/analyse\/(computed|raw):/.test(location);
  const project = useAppStore((s) => s.projects.find((p) => p.id === projectId));
  const viewState = useProjectStore((s) => s.viewState);
  const setViewState = useProjectStore((s) => s.setViewState);
  const theme = useAppStore((s) => s.theme);
  const toggleTheme = useAppStore((s) => s.toggleTheme);
  const utilityDrawerFlow = useProjectStore((s) => s.utilityDrawerFlow);
  const toggleUtilityDrawer = useProjectStore((s) => s.toggleUtilityDrawer);

  const zoomBy = (delta: number) =>
    setViewState({ ...viewState, zoom: Math.max(0, viewState.zoom + delta) });

  const [isFullscreen, setIsFullscreen] = useState(false);
  const [isShortcutsDialogOpen, setIsShortcutsDialogOpen] = useState(false);
  const [isAboutDialogOpen, setIsAboutDialogOpen] = useState(false);
  const [isFeedbackDialogOpen, setIsFeedbackDialogOpen] = useState(false);
  const openWelcomeDialog = useProjectStore((s) => s.openWelcomeDialog);

  useEffect(() => {
    const onFullscreenChange = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener("fullscreenchange", onFullscreenChange);
    return () => document.removeEventListener("fullscreenchange", onFullscreenChange);
  }, []);

  const toggleFullscreen = () => {
    if (document.fullscreenElement) document.exitFullscreen();
    else document.documentElement.requestFullscreen();
  };

  const viewMenuItems: MenuAction[] = [
    { label: theme === "dark" ? "Light Theme" : "Dark Theme", onSelect: toggleTheme },
    {
      label: isFullscreen ? "Exit Fullscreen" : "Enter Fullscreen",
      shortcut: "F11",
      onSelect: toggleFullscreen,
    },
  ];

  useEffect(() => {
    if (activeTab === "build") rememberBuildPage(projectId, detailId);
  }, [activeTab, detailId, projectId]);

  // Remember the open dashboard or data page so the Analyse tab comes back to it.
  useEffect(() => {
    if (activeTab === "analyse") rememberAnalyseLocation(projectId, location);
  }, [activeTab, location, projectId]);

  const goToTab = (tab: ProjectTab) =>
    setLocation(projectTabSwitchHref(projectId, activeTab, tab, detailId));

  // Plain-key shortcuts, listed in KeyboardShortcutsDialog. They stay out of
  // the way of typing, browser chords and any open dialog.
  const { isMapShown } = useWorkspaceView();
  const shortcutHandler = useRef<(event: KeyboardEvent) => void>(() => {});
  shortcutHandler.current = (event) => {
    if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return;
    const target = event.target as HTMLElement | null;
    if (target?.closest('input, textarea, select, [contenteditable="true"]')) return;
    if (document.querySelector('[role="dialog"]')) return;
    const tab = TABS[Number(event.key) - 1];
    if (tab) goToTab(tab.id);
    else if (event.key === "?") setIsShortcutsDialogOpen(true);
    else if (isMapShown && (event.key === "+" || event.key === "=")) zoomBy(1);
    else if (isMapShown && (event.key === "-" || event.key === "_")) zoomBy(-1);
    else return;
    event.preventDefault();
  };
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => shortcutHandler.current(event);
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const menus = [
    { label: "View", items: viewMenuItems },
    {
      label: "Help",
      items: [
        {
          label: "Documentation",
          onSelect: () => window.open(DOCUMENTATION_URL, "_blank", "noopener,noreferrer"),
        },
        { label: "Welcome…", onSelect: openWelcomeDialog },
        {
          label: "Keyboard Shortcuts",
          shortcut: "?",
          onSelect: () => setIsShortcutsDialogOpen(true),
          separatorAfter: true,
        },
        { label: "Send Feedback…", onSelect: () => setIsFeedbackDialogOpen(true) },
        {
          label: "Community Forum",
          onSelect: () => window.open(COMMUNITY_URL, "_blank", "noopener,noreferrer"),
        },
        { label: "About", onSelect: () => setIsAboutDialogOpen(true) },
        {
          label: "Privacy Policy",
          onSelect: () => window.open("/privacy", "_blank", "noopener,noreferrer"),
        },
      ],
    },
  ];

  return (
    <>
      <header className="border-surface-600 bg-surface-800 relative flex h-11 shrink-0 items-center gap-4 border-b px-2">
        {/* Brand + Menubar */}
        <div className="flex shrink-0 items-center gap-3">
          <div className="flex items-center gap-1">
            <Link
              href="/"
              className="hover:bg-surface-700 focus-visible:bg-surface-700 flex h-7 items-center rounded px-2 outline-none"
              title="Manta – back to home"
              aria-label="Manta – back to home"
            >
              <MantaLogo wordmark={false} markHeight={18} />
            </Link>
            <Link
              href="/"
              className="text-surface-200 hover:bg-surface-700 hover:text-surface-50 focus-visible:bg-surface-700 rounded px-1.5 py-1 text-[13px] outline-none"
            >
              Projects
            </Link>
            {project && (
              <>
                <span aria-hidden className="text-surface-500">
                  /
                </span>
                <span
                  className="text-surface-50 max-w-[100px] truncate px-1 text-[13px] font-medium xl:max-w-[140px]"
                  title={project.name}
                >
                  {project.name}
                </span>
              </>
            )}
          </div>
          <div aria-hidden className="bg-surface-600 h-5 w-px" />
          <Menubar className="flex items-center gap-0.5">
            {menus.map((menu) => (
              <MenuDropdown key={menu.label} label={menu.label} items={menu.items} />
            ))}
          </Menubar>
        </div>

        {/* Center tab control — from xl, absolutely positioned so it's centered on the
          full header width regardless of how wide the brand/menubar and
          toolbar regions are, rather than centered within the leftover
          flex space between two unequal-width siblings. Narrower, it stays
          in the flow, as centered it would cover the View and Help menus. */}
        <div className="flex h-full items-center xl:absolute xl:top-0 xl:left-1/2 xl:-translate-x-1/2">
          <Tabs.Root value={activeTab} className="relative">
            <Tabs.List
              data-tour="stage-tabs"
              className="bg-surface-900 relative isolate flex items-center gap-1 rounded-md p-1"
            >
              {TABS.map((tab, index) => (
                <div key={tab.id} className="relative z-10 flex items-center">
                  <Tabs.Tab
                    data-tour={`${tab.id}-tab`}
                    value={tab.id}
                    onClick={() => goToTab(tab.id)}
                    // aria-selected text is fixed white, not the theme-following
                    // text-surface-50 — the indicator behind it is a constant
                    // brand blue in both themes, so the text color must be too.
                    className="text-surface-300 rounded px-3 py-1 text-[12px] font-medium transition-colors outline-none aria-selected:text-white xl:px-4"
                  >
                    {tab.label}
                  </Tabs.Tab>
                  {index < TABS.length - 1 && (
                    <LuChevronRight
                      aria-hidden
                      size={12}
                      className="text-surface-600 mr-0.5 -ml-1"
                    />
                  )}
                </div>
              ))}
              <Tabs.Indicator className="bg-accent-600 absolute top-1 bottom-1 left-[var(--active-tab-left)] z-0 w-[var(--active-tab-width)] rounded transition-all duration-200" />
            </Tabs.List>
          </Tabs.Root>
        </div>

        {/* Right toolbar */}
        <Toolbar.Root className="ml-auto flex shrink-0 items-center gap-1 pr-1">
          {/* The open level's actions (Build) come first, then the project-wide ones. */}
          {activeTab === "analyse" && isDataPage && <InspectResultToolbar />}

          <LevelToolbarActions />

          <div data-tour="project-help" className="flex items-center gap-1">
            <Toolbar.Group className="flex items-center gap-0.5">
              <DocumentationLink inToolbar />
              <ToolbarIconButton
                icon={FaFly}
                label="Start tour"
                onClick={() => startProjectTabTour(activeTab)}
              />
              <ToolbarIconButton
                icon={theme === "dark" ? LuMoon : LuSun}
                label={theme === "dark" ? "Switch to Light Theme" : "Switch to Dark Theme"}
                onClick={toggleTheme}
              />
              <ToolbarIconButton
                icon={LuMessageSquareText}
                label="Send Feedback"
                onClick={() => setIsFeedbackDialogOpen(true)}
              />
            </Toolbar.Group>

            <Toolbar.Separator className="bg-surface-600 mx-1 h-5 w-px" />

            {/* Right drawer (utility layer) controllers */}
            <Toolbar.Group className="flex items-center gap-0.5">
              {PROJECT_SHARING_ENABLED && (
                <ToolbarIconButton
                  icon={LuShare2}
                  label="Share"
                  active={utilityDrawerFlow === "share"}
                  onClick={() => toggleUtilityDrawer("share")}
                />
              )}
              <ToolbarIconButton
                icon={RaiIcon}
                label="Ask Rai, the AI assistant"
                active={utilityDrawerFlow === "ai-chat"}
                onClick={() => toggleUtilityDrawer("ai-chat")}
              />
            </Toolbar.Group>
          </div>
        </Toolbar.Root>
      </header>
      <FeedbackDialog open={isFeedbackDialogOpen} onOpenChange={setIsFeedbackDialogOpen} />
      <KeyboardShortcutsDialog
        open={isShortcutsDialogOpen}
        onOpenChange={setIsShortcutsDialogOpen}
      />
      <AboutDialog open={isAboutDialogOpen} onOpenChange={setIsAboutDialogOpen} />
    </>
  );
}
