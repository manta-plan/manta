// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { LuDatabase, LuRotateCw } from "react-icons/lu";
import type { StoreSummary } from "../../project/lib/record-server/api";
import { SidebarSkeletonBlock } from "../../../components/element-states";
import { skeletonWidth } from "../../project/lib/skeleton";
import { HomeCard, HomeSectionFrame } from "../components/home-primitives";
import { StoreDescription } from "../components/store-description";
import { SectionHeader } from "../components/section-header";
import { useProjects, useProjectStores } from "../lib/home-data";
import type { HomeData } from "../lib/home-data";
import { descriptionText } from "../lib/description-links";

type ProjectStore = StoreSummary & { project: string };

function StoreRow({ store }: { store: ProjectStore }) {
  return (
    <tr className="border-surface-700 hover:bg-surface-800/60 border-b align-top last:border-0">
      <td
        className="px-4 py-2.5"
        title={store.description ? descriptionText(store.description) : undefined}
      >
        <span className="text-surface-50 flex items-center gap-2">
          <LuDatabase size={14} className="text-accent-400 shrink-0" />
          {store.label}
        </span>
        {store.label !== store.name && (
          <span className="text-surface-500 ml-6 block font-mono text-[11px]">{store.name}</span>
        )}
      </td>
      <td className="text-surface-300 px-4 py-2.5">{store.project}</td>
      <td className="text-surface-300 w-1/2 px-4 py-2.5 leading-5 wrap-break-word">
        {store.description ? <StoreDescription description={store.description} /> : "—"}
      </td>
    </tr>
  );
}

/** Rows in the stores' shape while they load: an icon and a name, a project, a description. */
function StoreSkeletonRows() {
  return (
    <>
      {[0, 1, 2].map((row) => (
        <tr key={row} aria-hidden className="border-surface-700 border-b last:border-0">
          <td className="px-4 py-2.5">
            <span className="flex h-[18px] items-center gap-2">
              <SidebarSkeletonBlock className="h-3.5 w-3.5 shrink-0" />
              <SidebarSkeletonBlock className="h-3" style={{ width: skeletonWidth(row) }} />
            </span>
          </td>
          <td className="px-4 py-2.5">
            <SidebarSkeletonBlock className="h-3" style={{ width: skeletonWidth(row + 3) }} />
          </td>
          <td className="px-4 py-2.5">
            <SidebarSkeletonBlock className="h-3" style={{ width: skeletonWidth(row + 5) }} />
          </td>
        </tr>
      ))}
    </>
  );
}

/** A row across the table for what stands in for the stores: a note, or a failure with a retry. */
function NoteRow({ note, error, onRetry }: { note: string; error?: string; onRetry?: () => void }) {
  return (
    <tr>
      <td colSpan={3} className="text-surface-400 px-4 py-8 text-center" title={error}>
        <span role={onRetry ? "alert" : undefined}>{note}</span>
        {onRetry && (
          <button
            type="button"
            onClick={onRetry}
            className="border-surface-600 bg-surface-800 text-surface-200 hover:bg-surface-700 focus-visible:border-accent-500 mx-auto mt-3 flex h-7 items-center gap-1.5 rounded border px-2 text-[12px] font-medium outline-none"
          >
            <LuRotateCw size={12} />
            Try again
          </button>
        )}
      </td>
    </tr>
  );
}

/** The stores of every project as table rows, each with its project's current name. */
function useStoreRows(): HomeData<ProjectStore[]> {
  const projects = useProjects();
  const stores = useProjectStores(projects.status === "ready" ? projects.data : undefined);
  if (projects.status !== "ready") return projects;
  if (stores.status !== "ready") return stores;
  const names = new Map(projects.data.map((project) => [project.uuid, project.name]));
  return {
    status: "ready",
    data: stores.data.flatMap(({ project, stores: found }) =>
      found.map((store) => ({ ...store, project: names.get(project) ?? project })),
    ),
  };
}

// The data stores of the user's projects: datarecord stores in each project's
// folder, which the backend fills with the example stores when it creates a
// project.
export function DataCatalogSection() {
  const rows = useStoreRows();

  return (
    <HomeSectionFrame>
      <SectionHeader title="Data Catalogue" description="The data stores of your projects." />

      <HomeCard className="overflow-hidden p-0">
        <table
          className="w-full text-left text-[12px]"
          aria-busy={rows.status === "loading"}
          aria-label={rows.status === "loading" ? "Loading data stores" : undefined}
        >
          <thead>
            <tr className="border-surface-700 bg-surface-800 text-surface-400 border-b text-[11px] tracking-wide uppercase">
              <th className="px-4 py-2 font-medium">Name</th>
              <th className="px-4 py-2 font-medium">Project</th>
              <th className="px-4 py-2 font-medium">Description</th>
            </tr>
          </thead>
          <tbody>
            {rows.status === "loading" ? (
              <StoreSkeletonRows />
            ) : rows.status === "error" ? (
              <NoteRow note="Can't read the data stores." error={rows.error} onRetry={rows.retry} />
            ) : rows.data.length === 0 ? (
              <NoteRow note="No data stores yet." />
            ) : (
              rows.data.map((store) => (
                <StoreRow key={`${store.project}/${store.name}`} store={store} />
              ))
            )}
          </tbody>
        </table>
      </HomeCard>
    </HomeSectionFrame>
  );
}
