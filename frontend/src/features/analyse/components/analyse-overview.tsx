// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import type { ReactNode } from "react";
import { useMemo } from "react";
import type { IconType } from "react-icons";
import { LuArrowRight, LuLayoutDashboard, LuLibrary } from "react-icons/lu";
import { Link, useLocation, useParams } from "wouter";
import { LIBRARY_FOLDERS } from "../lib/element-library";
import { BUILT_IN_DASHBOARDS } from "../data/dashboards";
import { projectAnalyseHref } from "../../project/lib/project-route";
import { recordResults } from "../../project/lib/record-results";
import { useLoadResultCatalogue } from "../lib/use-result-data";
import { fieldLabel, fieldValues } from "../../level/snapshots";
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
          <OverviewTourButton onClick={startAnalyseWorkspaceTour} />
        </div>
      </OverviewSectionHeader>
      <div className="divide-surface-700 grid divide-y lg:grid-cols-[1fr_auto_1fr] lg:divide-x lg:divide-y-0">
        <Step
          icon={LuLayoutDashboard}
          iconClassName="text-accent-400"
          title="Dashboards"
          description="Pages of tabs of elements that chart a run, or two runs side by side. Each dashboard, tab and element picks its own runs."
          count={`${BUILT_IN_DASHBOARDS.length} built-in · ${dashboards.length} yours`}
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

function ResultsInRecord() {
  const info = useProjectStore((s) => s.record?.info ?? null);
  const results = useMemo(() => (info ? recordResults(info) : []), [info]);
  const catalogue = useLoadResultCatalogue();
  const snapshots = catalogue.status === "ready" ? catalogue.catalogue.snapshots : null;
  return (
    <section className="border-surface-700 border-b">
      <OverviewSectionHeader title="Results in this record">
        {snapshots?.fields.map((field) => (
          <span key={field} className="text-surface-400 text-[11px]">
            {fieldLabel(field)}s {fieldValues(snapshots, field).join(" · ")}
          </span>
        ))}
      </OverviewSectionHeader>
      {results.length === 0 ? (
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
          {results.map((result) => (
            <li key={result.id} className="flex items-center gap-3 px-5 py-2">
              <span className="text-surface-100 min-w-0 flex-1 truncate font-mono text-[12px]">
                {result.label}
              </span>
              <span className="text-surface-400 w-40 shrink-0 truncate text-[12px]">
                {result.scenarioLabel ? `from ${result.scenarioLabel}` : ""}
              </span>
            </li>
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
