// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { Tooltip } from "@base-ui/react/tooltip";
import { useLocation, useParams } from "wouter";
import {
  LuChevronDown,
  LuChevronRight,
  LuLayoutDashboard,
  LuLibrary,
  LuPlus,
} from "react-icons/lu";
import { SidebarPanel } from "../../project/components/sidebar-panel";
import { projectAnalyseHref } from "../../project/lib/project-route";
import { useProjectStore } from "../../project/store/project-store";
import { BUILT_IN_DASHBOARDS } from "../data/dashboards";
import { DashboardsPanel } from "./dashboards-panel";
import { useWidgetsTarget } from "../lib/use-widgets-target";
import { WidgetsPanel } from "./widgets-panel";

// Dashboards at 42% of the height, Widgets below.
const DEFAULT_TOP_SHARE = 42;
const MINIMUM_WIDGETS_HEIGHT = 160;
const MINIMUM_TOP_HEIGHT = 96;
const SEPARATOR_HEIGHT = 4;
const COLLAPSED_HEIGHT = 30;

const tooltipPopupClassName =
  "border-surface-600 bg-surface-950 text-surface-100 rounded border px-2 py-1 text-[11px] shadow-lg";

function HeaderButton({
  label,
  tourId,
  isPressed,
  onClick,
  children,
}: {
  label: string;
  tourId?: string;
  isPressed?: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <Tooltip.Root>
      <Tooltip.Trigger
        render={
          <button
            type="button"
            aria-label={label}
            aria-pressed={isPressed}
            data-tour={tourId}
            onClick={onClick}
            onPointerDown={(event) => event.stopPropagation()}
            className={`focus-visible:ring-accent-500 rounded outline-none focus-visible:ring-1 ${isPressed ? "text-accent-400" : "text-surface-400 hover:text-surface-100"}`}
          />
        }
      >
        {children}
      </Tooltip.Trigger>
      <Tooltip.Portal>
        <Tooltip.Positioner sideOffset={8}>
          <Tooltip.Popup className={tooltipPopupClassName}>{label}</Tooltip.Popup>
        </Tooltip.Positioner>
      </Tooltip.Portal>
    </Tooltip.Root>
  );
}

const separatorClassName =
  "before:bg-surface-600 hover:before:bg-accent-500 focus-visible:before:bg-accent-500 relative h-1 shrink-0 cursor-row-resize touch-none outline-none before:absolute before:top-0 before:right-0 before:left-0 before:h-px before:transition-colors";

/** A divider that resizes the panel above it, from a drag or the arrow keys. */
function useDivider(
  containerRef: React.RefObject<HTMLElement | null>,
  /** The least the panel above may be, and the least left below. */
  minimumAbove: number,
  minimumBelow: number,
  share: number,
) {
  const [height, setHeight] = useState<number | null>(null);
  const update = (next: number) => {
    const total = containerRef.current?.clientHeight ?? 0;
    setHeight(Math.max(minimumAbove, Math.min(next, total - minimumBelow)));
  };
  const fromPointer = (event: PointerEvent<HTMLDivElement>) => {
    const top = containerRef.current?.getBoundingClientRect().top;
    if (top !== undefined) update(event.clientY - top);
  };
  return {
    height,
    handlers: {
      onPointerDown: (event: PointerEvent<HTMLDivElement>) => {
        event.currentTarget.setPointerCapture(event.pointerId);
        fromPointer(event);
      },
      onPointerMove: (event: PointerEvent<HTMLDivElement>) => {
        if (event.currentTarget.hasPointerCapture(event.pointerId)) fromPointer(event);
      },
    },
    onKeyDown: (event: KeyboardEvent<HTMLDivElement>) => {
      if (!["ArrowUp", "ArrowDown", "Home", "End"].includes(event.key)) return;
      event.preventDefault();
      const total = containerRef.current?.clientHeight ?? 0;
      const current = height ?? total * share;
      if (event.key === "Home") update(minimumAbove);
      else if (event.key === "End") update(total - minimumBelow);
      else update(current + (event.key === "ArrowUp" ? -24 : 24));
    },
  };
}

// The Analyse tab: Dashboards (pages of tabs of widgets) and the Widgets that
// go into them. The tables the widgets chart are in the table registry, opened
// from the custom widget's SQL editor.
export function AnalyseSidebar() {
  const { projectId } = useParams<{ projectId: string }>();
  const [, navigate] = useLocation();
  const sidebarRef = useRef<HTMLElement>(null);
  const [isDashboardsOpen, setDashboardsOpen] = useState(true);
  const isWidgetsOpen = useProjectStore((s) => s.isWidgetsPanelOpen);
  const setWidgetsOpen = useProjectStore((s) => s.setWidgetsPanelOpen);
  const frozenCount = useProjectStore((s) => s.dashboards.filter((item) => item.frozen).length);
  const liveCount =
    useProjectStore((s) => s.dashboards.length) - frozenCount + BUILT_IN_DASHBOARDS.length;
  const createDashboard = useProjectStore((s) => s.createDashboard);
  const { tabLabel } = useWidgetsTarget();
  const primary = useDivider(
    sidebarRef,
    MINIMUM_TOP_HEIGHT,
    MINIMUM_WIDGETS_HEIGHT + SEPARATOR_HEIGHT,
    DEFAULT_TOP_SHARE / 100,
  );
  const isSplit = isDashboardsOpen && isWidgetsOpen;

  const toggle = (isOpen: boolean, onToggle: (isOpen: boolean) => void, name: string) => (
    <HeaderButton
      label={isOpen ? `Collapse ${name}` : `Expand ${name}`}
      onClick={() => onToggle(!isOpen)}
    >
      {isOpen ? <LuChevronDown size={13} /> : <LuChevronRight size={13} />}
    </HeaderButton>
  );

  const newDashboard = () => {
    const dashboard = createDashboard();
    navigate(projectAnalyseHref(projectId, dashboard.id));
  };

  return (
    <aside
      ref={sidebarRef}
      className="border-surface-600 bg-surface-800 flex h-full w-72 shrink-0 flex-col border-r"
    >
      <div
        data-tour="dashboards-panel"
        className={`overflow-hidden ${isSplit || !isDashboardsOpen ? "shrink-0" : "min-h-0 flex-1"}`}
        style={
          isSplit
            ? {
                height: `clamp(${MINIMUM_TOP_HEIGHT}px, ${primary.height === null ? `${DEFAULT_TOP_SHARE}%` : `${primary.height}px`}, calc(100% - ${MINIMUM_WIDGETS_HEIGHT + SEPARATOR_HEIGHT}px))`,
              }
            : isDashboardsOpen
              ? undefined
              : { height: COLLAPSED_HEIGHT }
        }
      >
        <SidebarPanel
          icon={LuLayoutDashboard}
          label="Dashboards"
          qualifier={isDashboardsOpen ? undefined : `${liveCount} live, ${frozenCount} frozen`}
          action={
            <div className="flex items-center gap-2">
              <HeaderButton
                label="New dashboard"
                tourId="new-dashboard-action"
                onClick={newDashboard}
              >
                <LuPlus size={13} />
              </HeaderButton>
              {toggle(isDashboardsOpen, setDashboardsOpen, "Dashboards")}
            </div>
          }
          onHeaderPointerDown={isSplit ? primary.handlers.onPointerDown : undefined}
          onHeaderPointerMove={isSplit ? primary.handlers.onPointerMove : undefined}
        >
          {isDashboardsOpen && <DashboardsPanel />}
        </SidebarPanel>
      </div>
      {isSplit && (
        <div
          role="separator"
          aria-label="Resize sidebar panels"
          aria-orientation="horizontal"
          tabIndex={0}
          {...primary.handlers}
          onKeyDown={primary.onKeyDown}
          className={separatorClassName}
        />
      )}
      <div
        data-tour="widgets-panel"
        className={`overflow-hidden ${isWidgetsOpen ? "min-h-0 flex-1" : "shrink-0"}`}
        style={isWidgetsOpen ? undefined : { height: COLLAPSED_HEIGHT }}
      >
        <SidebarPanel
          icon={LuLibrary}
          label="Widgets"
          qualifier={tabLabel === null ? "open a dashboard" : `add to ${tabLabel}`}
          action={toggle(isWidgetsOpen, setWidgetsOpen, "Widgets")}
        >
          {isWidgetsOpen && <WidgetsPanel />}
        </SidebarPanel>
      </div>
    </aside>
  );
}
