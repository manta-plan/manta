// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import type { ReactNode } from "react";
import { useMemo, useState } from "react";
import type { IconType } from "react-icons";
import {
  LuArrowRight,
  LuChevronDown,
  LuChevronRight,
  LuCircleCheck,
  LuGitCommitVertical,
  LuLayoutDashboard,
  LuLibrary,
  LuPlay,
} from "react-icons/lu";
import { Link, useLocation, useParams } from "wouter";
import { LIBRARY_FOLDERS } from "../lib/element-library";
import { BUILT_IN_DASHBOARDS } from "../data/dashboards";
import { projectAnalyseHref } from "../../project/lib/project-route";
import { selectableScenarios } from "../../project/lib/record-scenarios";
import type { Revision } from "../../project/lib/record-server/types";
import { scenarioRuns, type ScenarioRun } from "../lib/run-source";
import { useLoadResultCatalogue } from "../lib/use-result-data";
import { useBackendRuns } from "../lib/use-runs";
import { usePlaybookName } from "../../runs/playbook-name";
import { formatRunStartedAt, formatRunSubmittedAt, shortRunId } from "../../runs/utils";
import { startAnalyseWorkspaceTour } from "../lib/analyse-tours";
import { useProjectStore } from "../../project/store/project-store";
import { OverviewSectionHeader, OverviewTourButton } from "./workspace-overview-parts";
import { LinesSkeleton } from "../../../components/element-states";

// The Analyse tab's home: dashboards and the element library, with a way into
// each; the results there are to chart; and the user's own dashboards.

const FIRST_DASHBOARD = BUILT_IN_DASHBOARDS[0];

const plural = (count: number, one: string, many: string) =>
  `${count.toLocaleString()} ${count === 1 ? one : many}`;

const actionClassName =
  "flex h-7 items-center gap-1.5 rounded border border-surface-600 bg-surface-800 px-2 text-[12px] font-medium text-surface-200 outline-none hover:border-surface-500 hover:bg-surface-700 hover:text-surface-50 focus-visible:border-accent-500";

function Step({
  icon: Icon,
  iconClassName,
  title,
  description,
  count,
  children,
}: {
  icon: IconType;
  iconClassName: string;
  title: string;
  description: string;
  count: string;
  children: ReactNode;
}) {
  return (
    <div className="flex min-h-44 flex-col px-5 py-4">
      <div className="text-surface-100 flex items-center gap-2 text-[12px] font-medium">
        <Icon size={15} className={iconClassName} />
        {title}
      </div>
      <p className="text-surface-400 mt-2 text-[12px] leading-5">{description}</p>
      <div className="text-surface-200 mt-3 text-[11px] font-medium">{count}</div>
      <div className="mt-auto flex flex-wrap gap-1.5 pt-3">{children}</div>
    </div>
  );
}

const Arrow = () => (
  <div className="text-surface-500 hidden items-center justify-center px-3 lg:flex">
    <LuArrowRight size={15} />
  </div>
);

function HowAnalyseWorks() {
  const { projectId } = useParams<{ projectId: string }>();
  const [, navigate] = useLocation();
  const dashboards = useProjectStore((s) => s.dashboards);
  const createDashboard = useProjectStore((s) => s.createDashboard);
  return (
    <section className="border-surface-700 border-b">
      <OverviewSectionHeader title="How Analyse works">
        <div className="flex items-center gap-1">
          <OverviewTourButton onClick={() => startAnalyseWorkspaceTour()} />
        </div>
      </OverviewSectionHeader>
      <div className="divide-surface-700 grid divide-y lg:grid-cols-[1fr_auto_1fr] lg:divide-x lg:divide-y-0">
        <Step
          icon={LuLayoutDashboard}
          iconClassName="text-accent-400"
          title="Dashboards"
          description="Pages of tabs of elements that chart a run, or two runs side by side. Each dashboard, tab and element picks its own runs."
          count={`${BUILT_IN_DASHBOARDS.length} pre-built · ${dashboards.length} yours`}
        >
          <Link
            href={projectAnalyseHref(projectId, FIRST_DASHBOARD.id)}
            className={actionClassName}
          >
            Open {FIRST_DASHBOARD.name}
          </Link>
          <button
            type="button"
            onClick={() => navigate(projectAnalyseHref(projectId, createDashboard().id))}
            className={actionClassName}
          >
            New dashboard
          </button>
        </Step>
        <Arrow />
        <Step
          icon={LuLibrary}
          iconClassName="text-ok-500"
          title="Element library"
          description="Ready-made charts and tables to add to the open tab, plus the ones you saved to My elements. Build your own from a query."
          count={plural(
            LIBRARY_FOLDERS.reduce((sum, folder) => sum + folder.entries.length, 0),
            "ready-made chart",
            "ready-made charts",
          )}
        >
          <span className="text-surface-400 text-[11px]">Find it in the Elements panel.</span>
        </Step>
      </div>
    </section>
  );
}

const Chevron = ({ isOpen }: { isOpen: boolean }) => (
  <span className="text-surface-400 flex w-3 shrink-0 justify-center">
    {isOpen ? <LuChevronDown size={12} /> : <LuChevronRight size={12} />}
  </span>
);

const rowButtonClassName =
  "hover:bg-surface-800 flex h-6 w-full cursor-pointer items-center gap-1.5 rounded px-1 text-left text-[12px] outline-none focus-visible:bg-surface-800";

/**
 * One run of a scenario: when it was submitted, its playbook and id, and under it, once
 * opened, a line per result block. A result whose label names no run is a line of its own.
 */
function RunResults({
  group,
  run,
  isOpen,
  onToggle,
}: ScenarioRun & { isOpen: boolean; onToggle: () => void }) {
  const playbookNameOf = usePlaybookName();
  return (
    <li>
      {group.run && (
        <button
          type="button"
          onClick={onToggle}
          aria-expanded={isOpen}
          title={run ? `Submitted ${formatRunSubmittedAt(run.created_at)}` : undefined}
          className={`${rowButtonClassName} text-surface-300`}
        >
          <Chevron isOpen={isOpen} />
          <LuPlay size={11} className="text-surface-400 shrink-0" />
          <span className="shrink-0 tabular-nums">
            {run ? formatRunStartedAt(run.created_at) : group.run}
          </span>
          <span className="text-surface-500 min-w-0 truncate text-[11px]">
            {run ? `${playbookNameOf(run.playbook)} · ${shortRunId(run.uuid)}` : group.description}
          </span>
        </button>
      )}
      {(isOpen || !group.run) && (
        <ul className={group.run ? "pl-9" : "pl-5"}>
          {group.results.map(({ revision, label }) => (
            <li
              key={revision.name}
              className="text-surface-200 flex h-6 items-center gap-1.5 text-[12px]"
            >
              <LuCircleCheck size={12} className="text-ok-500 shrink-0" />
              <span className="truncate">{label}</span>
            </li>
          ))}
        </ul>
      )}
    </li>
  );
}

/** A scenario and its runs, as the Inspect panel lists them: the scenario open, each run closed. */
function ScenarioResults({ scenario, runs }: { scenario: Revision; runs: ScenarioRun[] }) {
  const [isOpen, setIsOpen] = useState(true);
  const [openRuns, setOpenRuns] = useState<Set<string>>(new Set());
  const toggleRun = (key: string) =>
    setOpenRuns((current) => {
      const next = new Set(current);
      if (!next.delete(key)) next.add(key);
      return next;
    });
  return (
    <li className="px-4 py-2">
      <button
        type="button"
        onClick={() => setIsOpen((current) => !current)}
        aria-expanded={isOpen}
        className={`${rowButtonClassName} text-surface-100 font-medium`}
      >
        <Chevron isOpen={isOpen} />
        <LuGitCommitVertical size={13} className="text-accent-400 shrink-0" />
        <span className="truncate">{scenario.label}</span>
      </button>
      {isOpen && (
        <ul className="pl-4">
          {runs.map((item) => (
            <RunResults
              key={item.group.key}
              {...item}
              isOpen={openRuns.has(item.group.key)}
              onToggle={() => toggleRun(item.group.key)}
            />
          ))}
        </ul>
      )}
    </li>
  );
}

function ResultsInRecord() {
  const info = useProjectStore((s) => s.record?.info ?? null);
  const runs = useBackendRuns();
  const scenarios = useMemo(() => {
    if (!info) return [];
    return selectableScenarios(info)
      .map((scenario) => ({ scenario, runs: scenarioRuns(info, scenario.name, runs ?? []) }))
      .filter((item) => item.runs.length > 0);
  }, [info, runs]);
  const catalogue = useLoadResultCatalogue();
  const periods = catalogue.status === "ready" ? catalogue.catalogue.periods : [];
  return (
    <section className="border-surface-700 border-b">
      <OverviewSectionHeader title="Results in this record">
        {periods.length > 0 && (
          <span className="text-surface-400 text-[11px]">
            Investment periods {periods.join(" · ")}
          </span>
        )}
      </OverviewSectionHeader>
      {scenarios.length === 0 ? (
        info ? (
          <div className="text-surface-400 px-5 py-4 text-[12px] leading-5">
            This record holds no solved results yet. Run a scenario on the Run tab to get one.
          </div>
        ) : (
          <div className="px-5 py-3">
            <LinesSkeleton lines={4} label="Opening the record" />
          </div>
        )
      ) : (
        <ul className="divide-surface-700/70 divide-y">
          {scenarios.map((item) => (
            <ScenarioResults key={item.scenario.name} {...item} />
          ))}
        </ul>
      )}
    </section>
  );
}

function Yours() {
  const { projectId } = useParams<{ projectId: string }>();
  const dashboards = useProjectStore((s) => s.dashboards);
  if (dashboards.length === 0) return null;
  return (
    <section className="border-surface-700 border-b">
      <OverviewSectionHeader title="Yours" />
      <ul className="px-3 py-3">
        {dashboards.map((dashboard) => (
          <li key={dashboard.id}>
            <Link
              href={projectAnalyseHref(projectId, dashboard.id)}
              className="text-surface-200 hover:bg-surface-800 hover:text-surface-50 flex items-center gap-2 rounded px-2 py-1.5 text-[12px] outline-none"
            >
              <LuLayoutDashboard size={14} className="text-surface-400 shrink-0" />
              <span className="min-w-0 flex-1 truncate">{dashboard.name}</span>
              <span className="text-surface-500 shrink-0 text-[11px]">
                {plural(dashboard.tabs.length, "tab", "tabs")} ·{" "}
                {plural(
                  dashboard.tabs.reduce((sum, tab) => sum + tab.items.length, 0),
                  "element",
                  "elements",
                )}
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function AnalyseOverview() {
  return (
    <div data-tour="analyse-home" className="bg-surface-900 flex h-full flex-col overflow-y-auto">
      <header className="border-surface-700 flex h-14 shrink-0 items-center gap-2 border-b px-5">
        <LuLayoutDashboard size={16} className="text-surface-400" />
        <div>
          <h1 className="text-surface-50 text-[14px] font-semibold">Analyse</h1>
          <p className="text-surface-400 mt-0.5 text-[11px]">
            Lay out charts of the project's solved runs as dashboards.
          </p>
        </div>
      </header>
      <HowAnalyseWorks />
      <ResultsInRecord />
      <Yours />
    </div>
  );
}
