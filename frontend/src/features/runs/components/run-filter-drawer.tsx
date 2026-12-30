// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { useState } from "react";
import { ColumnFilterPopover, ValuesFilter } from "../../level/table/column-menu";
import { LuListFilter, LuX } from "react-icons/lu";
import { useProjectStore } from "../../project/store/project-store";
import { formatRunStatus, statusOptions } from "../status";
import { draftStatus } from "../status-groups";
import { useRunsStore } from "../store/runs-store";

const filterOptions = [...statusOptions, { label: "Draft", value: draftStatus }];

function StatusOptions({ selected }: { selected: string[] }) {
  const [values, setValues] = useState<string[] | null>(selected.length ? selected : null);
  const apply = useRunsStore((s) => s.setSelectedStatuses);
  const totals = useRunsStore((s) => s.runSummary.statuses);
  const draftCount = useRunsStore(
    (s) => s.drafts.filter((draft) => draft.projectId === s.projectId).length,
  );
  const counts: [string, number][] = filterOptions.map(({ value }) => [
    value,
    value === draftStatus ? draftCount : (totals[value] ?? 0),
  ]);
  return (
    <>
      <div className="text-surface-400 text-[10px] font-medium uppercase">
        Status · project totals
      </div>
      <ValuesFilter
        column={{ header: "Status", label: formatRunStatus }}
        counts={counts}
        filter={values ? { kind: "values", values } : undefined}
        onChange={(filter) => {
          setValues(filter?.kind === "values" ? filter.values : null);
        }}
      />
      <div className="flex items-center justify-between gap-2">
        <button
          type="button"
          className="text-accent-300 hover:underline"
          onClick={() => {
            setValues(null);
            void apply([]);
          }}
        >
          Clear filter
        </button>
        <button
          type="button"
          disabled={values?.length === 0}
          className="bg-accent-600 hover:bg-accent-500 rounded px-3 py-1 text-white disabled:opacity-40"
          onClick={() => void apply(values ?? [])}
        >
          Apply
        </button>
      </div>
    </>
  );
}

export function RunStatusFilter() {
  const statuses = useRunsStore((s) => s.selectedStatuses);
  return (
    <ColumnFilterPopover header="Status" label="Filter runs by status" active={statuses.length > 0}>
      <StatusOptions key={JSON.stringify(statuses)} selected={statuses} />
    </ColumnFilterPopover>
  );
}

export function RunFilterDrawer() {
  const isOpen = useProjectStore((s) => s.isRunFilterDrawerOpen);
  const closeRunFilterDrawer = useProjectStore((s) => s.closeRunFilterDrawer);
  const statuses = useRunsStore((s) => s.selectedStatuses);

  return (
    <aside
      aria-hidden={!isOpen}
      aria-label="Run filters"
      className={`border-surface-600/60 bg-surface-800/70 absolute top-0 left-0 z-20 flex h-full w-72 flex-col border-r backdrop-blur-xl transition-transform duration-200 ease-out ${
        isOpen ? "pointer-events-auto translate-x-0" : "pointer-events-none -translate-x-full"
      }`}
      inert={!isOpen}
    >
      <div className="border-surface-600/60 flex h-8 shrink-0 items-center justify-between border-b px-3">
        <div className="text-surface-200 flex items-center gap-1.5 text-[11px] font-semibold tracking-wide uppercase">
          <LuListFilter size={12} aria-hidden="true" />
          Run Filters
        </div>
        <button
          aria-label="Close run filters"
          className="text-surface-400 hover:text-surface-100 outline-none"
          onClick={closeRunFilterDrawer}
          type="button"
        >
          <LuX size={14} aria-hidden="true" />
        </button>
      </div>
      <div className="text-surface-100 flex flex-col gap-2 overflow-auto p-3 text-[12px]">
        {isOpen && <StatusOptions key={JSON.stringify(statuses)} selected={statuses} />}
      </div>
    </aside>
  );
}
