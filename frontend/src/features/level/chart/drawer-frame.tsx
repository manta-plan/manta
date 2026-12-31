// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { Popover } from "@base-ui/react/popover";
import { usePeriods } from "../periods";
import { CustomRange } from "../time-window-button";
import { HOUR_MS } from "../seasons";
import { Segmented } from "../../../components/segmented";
import { FullscreenButton } from "../fullscreen/fullscreen-button";
import { useInFullscreen } from "../fullscreen/fullscreen-context";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { LuChartLine, LuChevronDown, LuMousePointerClick } from "react-icons/lu";
import { useLevelPage } from "../level-page-context";
import { NO_PERIOD, baseScope } from "../level-sql";
import { useLevelData } from "../use-level-data";
import { useLevelStore, type ChartDrawerMode } from "../level-store";
import { loadAxis } from "./chart-sql";
import { ChartSpaceContext, bodySpace } from "./use-chart-height";

// The chart drawer's frame: "Chart", the Statistics | Attributes switch, the
// mode's selectors, the period and window it reads, its actions and the
// full screen button, then the chart and a hint. The bar and the hint stay;
// the chart between them scrolls, and fits its space.

const STATISTICS_OFF =
  "Statistics are available for groups of entities. Go up a level to see them.";

export function DrawerFrame({
  mode,
  statisticsOn,
  controls,
  actions,
  fill = false,
  children,
}: {
  mode: ChartDrawerMode;
  statisticsOn: boolean;
  controls: ReactNode;
  actions?: ReactNode;
  /** The body is a column, so a child that grows (the series table) takes the height the others leave and the body itself doesn't scroll. */
  fill?: boolean;
  children: ReactNode;
}) {
  const inDialog = useInFullscreen();
  const open = useLevelStore((s) => s.isChartOpen) || inDialog;
  const setOpen = useLevelStore((s) => s.setChartOpen);
  const body = useRef<HTMLDivElement>(null);
  const [space, setSpace] = useState<number | null>(null);
  useEffect(() => {
    const element = body.current;
    if (!element) return;
    const observer = new ResizeObserver(() =>
      setSpace(bodySpace(element.clientHeight, getComputedStyle(element).overflowY)),
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, [open]);
  const title = (
    <>
      <LuChartLine size={13} aria-hidden="true" />
      Chart
    </>
  );
  return (
    <div className={`flex h-full min-h-0 min-w-0 flex-col ${open ? "pb-2" : ""}`}>
      <div
        data-tour={inDialog ? undefined : "chart-controls"}
        className={`border-surface-700 bg-surface-800 flex shrink-0 flex-wrap items-center gap-2 border-b px-3 ${open ? "min-h-11 py-1.5" : "py-1"}`}
      >
        {inDialog && (
          <span className="text-surface-100 flex items-center gap-1.5 text-[12px] font-medium">
            {title}
          </span>
        )}
        {open && (
          <>
            <ModeSwitch mode={mode} statisticsOn={statisticsOn} />
            {controls}
            <span className="flex-1" />
            <PeriodNote />
            {actions}
          </>
        )}
        <div className="ml-auto flex items-center gap-2">
          {open && <FullscreenButton block="chart" />}
          {!inDialog && (
            <button
              type="button"
              aria-pressed={open}
              title={open ? "Hide chart" : "Show chart"}
              onClick={() => setOpen(!open)}
              className={`focus-visible:border-accent-500 flex h-7 shrink-0 items-center gap-1.5 rounded border px-2 text-[12px] outline-none ${
                open
                  ? "border-accent-500 bg-accent-600/15 text-accent-200"
                  : "border-surface-600 text-surface-300 hover:border-surface-500 hover:text-surface-100"
              }`}
            >
              {title}
            </button>
          )}
        </div>
      </div>
      {open && (
        <>
          <div
            ref={body}
            className={`min-h-0 flex-1 overflow-y-auto max-[860px]:overflow-visible ${fill ? "flex flex-col" : ""}`}
          >
            <ChartSpaceContext.Provider value={space}>{children}</ChartSpaceContext.Provider>
          </div>
          <div className="text-surface-500 flex shrink-0 items-center gap-1.5 px-3 pt-1 text-[11px]">
            <LuMousePointerClick size={12} className="shrink-0" />
            Or click time series cells in the table to pick individual series, of one or more
            attributes, then choose Table above to read their values side by side.
          </div>
        </>
      )}
    </div>
  );
}

function ModeSwitch({ mode, statisticsOn }: { mode: ChartDrawerMode; statisticsOn: boolean }) {
  const setMode = useLevelStore((s) => s.setChartMode);
  const { level } = useLevelPage();
  const statisticsTitle = !statisticsOn
    ? STATISTICS_OFF
    : level.kind === "all-entities"
      ? "Standard charts for the whole scenario"
      : "Standard charts for the entities in the table above";
  return (
    <Segmented
      ariaLabel="Chart type"
      value={mode}
      onChange={setMode}
      options={[
        {
          value: "statistics",
          label: "Statistics",
          title: statisticsTitle,
          disabled: !statisticsOn,
        },
        {
          value: "attributes",
          label: "Attributes",
          title: "Time-varying attributes of the entities in the table above",
        },
      ]}
    />
  );
}

/** "Period 2030 · Winter, hourly": what every chart reads. */
function PeriodNote() {
  const { scope } = useLevelPage();
  const [editing, setEditing] = useState(false);
  const timeWindow = useLevelStore((s) => s.timeWindow);
  const setTimeWindow = useLevelStore((s) => s.setTimeWindow);
  const axis = useLevelData("level-chart-axis", scope && baseScope(scope), [], loadAxis);
  if (!scope) return null;
  const hourly = axis.status === "ready" && axis.data.weights.every((weight) => weight === 1);
  const resolution =
    axis.status !== "ready"
      ? ""
      : hourly
        ? ", hourly"
        : `, ${axis.data.times.length.toLocaleString()} snapshots`;
  return (
    <span className="text-surface-400 text-[11px]">
      {scope.period === NO_PERIOD ? "" : `Period ${scope.period} · `}
      <Popover.Root open={editing} onOpenChange={setEditing}>
        <Popover.Trigger
          className="text-accent-300 hover:bg-surface-700 focus-visible:ring-accent-500 inline-flex items-center gap-1 rounded px-1 py-1 font-medium outline-none focus-visible:ring-1"
          title="Edit time window"
        >
          {timeWindow?.label ?? "Full span"} <LuChevronDown size={12} />
        </Popover.Trigger>
        <Popover.Portal>
          <Popover.Positioner
            className="z-50"
            side="top"
            align="end"
            sideOffset={6}
            collisionPadding={8}
          >
            <Popover.Popup
              aria-label="Edit time window"
              className="border-surface-600 bg-surface-800 text-surface-100 max-h-[var(--available-height)] w-72 overflow-auto rounded-md border p-2 text-[12px] shadow-2xl outline-none"
            >
              <div className="flex items-center justify-between px-2 py-1">
                <span className="font-medium">Time window (UTC)</span>
                <button
                  type="button"
                  className="text-accent-300 disabled:text-surface-500 hover:underline"
                  disabled={!timeWindow}
                  onClick={() => {
                    setTimeWindow(null);
                    setEditing(false);
                  }}
                >
                  Full span
                </button>
              </div>
              <ChartRange close={() => setEditing(false)} />
              <p className="text-surface-400 px-2 pt-2 text-[11px]">
                Applies to all time series. The end time is excluded.
              </p>
            </Popover.Popup>
          </Popover.Positioner>
        </Popover.Portal>
      </Popover.Root>
      {resolution}
    </span>
  );
}

function ChartRange({ close }: { close: () => void }) {
  const { span, error } = usePeriods();
  const timeWindow = useLevelStore((s) => s.timeWindow);
  const setTimeWindow = useLevelStore((s) => s.setTimeWindow);
  if (error) return <p role="alert">{error}</p>;
  if (!span) return <p>Loading time window…</p>;
  return (
    <CustomRange
      key={JSON.stringify([span, timeWindow])}
      spanStart={Date.parse(span.start)}
      spanEnd={Date.parse(span.end) + HOUR_MS}
      current={timeWindow}
      onApply={(window) => {
        setTimeWindow(window);
        close();
      }}
    />
  );
}
