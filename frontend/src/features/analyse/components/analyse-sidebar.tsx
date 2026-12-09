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
import { DashboardsPanel } from "./dashboards-panel";
import { useElementsTarget } from "../lib/use-elements-target";
import { ElementsPanel } from "./elements-panel";

// Dashboards at 42% of the height, Elements below.
const DEFAULT_TOP_SHARE = 42;
const MINIMUM_ELEMENTS_HEIGHT = 160;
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

// The Analyse tab: Dashboards (pages of tabs of elements) and the Elements that
// go into them. The tables the elements chart are in the table registry, opened
// from the custom element's SQL editor.
export function AnalyseSidebar() {
  const { projectId } = useParams<{ projectId: string }>();
  const [, navigate] = useLocation();
  const sidebarRef = useRef<HTMLElement>(null);
  const isElementsOpen = useProjectStore((s) => s.isElementsPanelOpen);
  const setElementsOpen = useProjectStore((s) => s.setElementsPanelOpen);
  const createDashboard = useProjectStore((s) => s.createDashboard);
  const { tabLabel } = useElementsTarget();
  const primary = useDivider(
    sidebarRef,
    MINIMUM_TOP_HEIGHT,
    MINIMUM_ELEMENTS_HEIGHT + SEPARATOR_HEIGHT,
    DEFAULT_TOP_SHARE / 100,
  );
  const isSplit = isElementsOpen;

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
        className={`min-h-0 overflow-hidden ${isSplit ? "shrink-0" : "flex-1"}`}
        style={
          isSplit
            ? {
                height: `clamp(${MINIMUM_TOP_HEIGHT}px, ${primary.height === null ? `${DEFAULT_TOP_SHARE}%` : `${primary.height}px`}, calc(100% - ${MINIMUM_ELEMENTS_HEIGHT + SEPARATOR_HEIGHT}px))`,
              }
            : undefined
        }
      >
        <SidebarPanel
          icon={LuLayoutDashboard}
          label="Dashboards"
          action={
            <HeaderButton
              label="New dashboard"
              tourId="new-dashboard-action"
              onClick={newDashboard}
            >
              <LuPlus size={13} />
            </HeaderButton>
          }
          onHeaderPointerDown={isSplit ? primary.handlers.onPointerDown : undefined}
          onHeaderPointerMove={isSplit ? primary.handlers.onPointerMove : undefined}
        >
          <DashboardsPanel />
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
        data-tour="elements-panel"
        className={`overflow-hidden ${isElementsOpen ? "min-h-0 flex-1" : "shrink-0"}`}
        style={isElementsOpen ? undefined : { height: COLLAPSED_HEIGHT }}
      >
        <SidebarPanel
          icon={LuLibrary}
          label="Elements"
          qualifier={tabLabel === null ? "open a dashboard" : `add to ${tabLabel}`}
          action={toggle(isElementsOpen, setElementsOpen, "Elements")}
        >
          {isElementsOpen && <ElementsPanel />}
        </SidebarPanel>
      </div>
    </aside>
  );
}
